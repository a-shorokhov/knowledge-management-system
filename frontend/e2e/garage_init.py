#!/usr/bin/env python3
"""Idempotent bootstrap of the disposable E2E Garage node.

The pinned Garage image is built `FROM scratch` (it contains only `/garage`, no
shell and no curl), so a shell script cannot chain the Garage CLI subcommands
inside one container. This one-shot service therefore drives Garage's documented
admin HTTP API (`[admin]` on 3903) with the standard library only:

  1. wait until the admin API answers (bounded deadline; `/health` is 503 until
     the cluster layout exists, so it is not usable as the first gate),
  2. ensure the single-node cluster layout is assigned and applied,
  3. wait until `/health` reports the cluster as operational,
  4. ensure the bucket, the S3 access key with the fixed E2E credentials and its
     read/write/owner permissions.

Every step is an ensure-* operation, so a second `just e2e-up` on a running
(filled) volume is a no-op instead of an error. Credentials come from the
environment; the secret access key, the admin token and the RPC secret are never
printed.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ADMIN_URL = os.environ.get("GARAGE_ADMIN_URL", "http://garage:3903")
ADMIN_TOKEN = os.environ.get("GARAGE_ADMIN_TOKEN", "")
ACCESS_KEY = os.environ.get("S3_ACCESS_KEY", "")
SECRET_KEY = os.environ.get("S3_SECRET_KEY", "")
BUCKET = os.environ.get("S3_BUCKET", "")
DEADLINE_SECONDS = float(os.environ.get("GARAGE_INIT_TIMEOUT_SECONDS", "180"))

# Single-node layout written by garage-init: one zone and 1 GiB of role capacity
# (far more than the seeded text fixtures need, but the capacity must be explicit
# for Garage to place partitions).
ZONE = "dc1"
CAPACITY_BYTES = 1024 ** 3

POLL_SECONDS = 0.5
REQUEST_TIMEOUT_SECONDS = 10.0

PERMISSIONS = {"read": True, "write": True, "owner": True}


class InitError(Exception):
    """A bootstrap step could not be completed before its deadline."""


def _request(method, path, payload=None):
    """Return (status, parsed body) for one admin API call; never raises on 4xx/5xx."""
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        f"{ADMIN_URL}{path}",
        data=body,
        method=method,
        headers={
            "Authorization": f"Bearer {ADMIN_TOKEN}",
            "Content-Type": "application/json",
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            return response.status, _parse(response.read())
    except urllib.error.HTTPError as error:
        return error.code, _parse(error.read())


def _parse(raw):
    text = raw.decode("utf-8", "replace").strip()

    if not text:
        return None

    try:
        return json.loads(text)
    except ValueError:
        return text


def _call(method, path, payload=None):
    """Call the admin API and fail loudly (without echoing secrets) on HTTP errors."""
    try:
        status, parsed = _request(method, path, payload)
    except (urllib.error.URLError, OSError) as error:
        raise InitError(f"{method} {path} failed: {error}") from error

    if status != 200:
        if status in (401, 403):
            raise InitError(f"{method} {path} rejected the admin token (HTTP {status})")
        raise InitError(f"{method} {path} returned HTTP {status}: {parsed}")

    return parsed


def _describe_error(error):
    return f"{type(error).__name__}: {error}"


def wait_until(description, probe):
    """Poll `probe` until it returns true, bounded by DEADLINE_SECONDS."""
    deadline = time.monotonic() + DEADLINE_SECONDS
    last_error = None

    while time.monotonic() < deadline:
        try:
            if probe():
                print(f"garage-init: {description} ready", flush=True)

                return
        except (urllib.error.URLError, OSError) as error:
            last_error = _describe_error(error)

        time.sleep(POLL_SECONDS)

    suffix = f" (last error: {last_error})" if last_error else ""
    raise InitError(f"timed out after {DEADLINE_SECONDS:.0f}s waiting for {description}{suffix}")


def wait_for_admin_api():
    def probe():
        status, _ = _request("GET", "/v2/GetClusterStatus")

        return status == 200

    wait_until("Garage admin API", probe)


def ensure_layout():
    """Assign this node a storage role and apply that layout; no-op once applied."""
    layout = _call("GET", "/v2/GetClusterLayout")
    cluster = _call("GET", "/v2/GetClusterStatus")
    known_ids = {role["id"] for role in layout["roles"]} | {
        change["id"] for change in layout["stagedRoleChanges"]
    }

    unassigned = [node["id"] for node in cluster["nodes"] if node["id"] not in known_ids]

    if unassigned:
        print(f"garage-init: assigning storage role in zone {ZONE} to {len(unassigned)} node(s)", flush=True)
        _call(
            "POST",
            "/v2/UpdateClusterLayout",
            {
                "roles": [
                    {"id": node_id, "zone": ZONE, "capacity": CAPACITY_BYTES, "tags": ["e2e"]}
                    for node_id in unassigned
                ]
            },
        )
        layout = _call("GET", "/v2/GetClusterLayout")

    if layout["stagedRoleChanges"]:
        next_version = layout["version"] + 1
        print(f"garage-init: applying cluster layout version {next_version}", flush=True)
        _call("POST", "/v2/ApplyClusterLayout", {"version": next_version})

    applied = _call("GET", "/v2/GetClusterLayout")

    if applied["version"] < 1 or not applied["roles"]:
        raise InitError(f"cluster layout is not applied: {applied}")

    if not unassigned and not layout["stagedRoleChanges"]:
        print("garage-init: cluster layout already applied", flush=True)


def wait_for_cluster_health():
    def probe():
        status, _ = _request("GET", "/health")

        return status == 200

    wait_until("Garage cluster health", probe)


def ensure_bucket():
    """Return the bucket id, creating `$S3_BUCKET` only when it is missing."""
    def lookup():
        buckets = _call("GET", "/v2/ListBuckets")

        for bucket in buckets:
            if BUCKET in bucket["globalAliases"]:
                return bucket["id"]

        return None

    bucket_id = lookup()

    if bucket_id:
        print(f"garage-init: bucket {BUCKET} already exists", flush=True)

        return bucket_id

    status, created = _request("POST", "/v2/CreateBucket", {"globalAlias": BUCKET})

    if status != 200:
        # A concurrent or previous run can win the race; re-read instead of failing.
        bucket_id = lookup()

        if bucket_id:
            print(f"garage-init: bucket {BUCKET} already exists", flush=True)

            return bucket_id

        raise InitError(f"POST /v2/CreateBucket returned HTTP {status}: {created}")

    print(f"garage-init: created bucket {BUCKET}", flush=True)

    return created["id"]


def ensure_key():
    """Import the fixed E2E access/secret pair unless that access key already exists."""
    query = urllib.parse.urlencode({"id": ACCESS_KEY})
    status, info = _request("GET", f"/v2/GetKeyInfo?{query}")

    if status == 200:
        print(f"garage-init: access key {ACCESS_KEY} already exists", flush=True)

        return info

    if status != 404:
        raise InitError(f"GET /v2/GetKeyInfo returned HTTP {status}: {info}")

    status, imported = _request(
        "POST",
        "/v2/ImportKey",
        {"accessKeyId": ACCESS_KEY, "secretAccessKey": SECRET_KEY, "name": "kms-e2e"},
    )

    if status == 200:
        print(f"garage-init: imported access key {ACCESS_KEY}", flush=True)

        return imported

    # An earlier interrupted run may have created the key without permissions.
    status, info = _request("GET", f"/v2/GetKeyInfo?{query}")

    if status == 200:
        print(f"garage-init: access key {ACCESS_KEY} already exists", flush=True)

        return info

    raise InitError(f"could not import access key {ACCESS_KEY} (HTTP {status})")


def ensure_permissions(bucket_id):
    bucket = _call(
        "POST",
        "/v2/AllowBucketKey",
        {"bucketId": bucket_id, "accessKeyId": ACCESS_KEY, "permissions": PERMISSIONS},
    )
    granted = next(
        (entry for entry in bucket["keys"] if entry["accessKeyId"] == ACCESS_KEY),
        None,
    )

    if granted is None or not all(granted["permissions"].get(flag) for flag in PERMISSIONS):
        raise InitError(f"bucket {BUCKET} does not grant {sorted(PERMISSIONS)} to {ACCESS_KEY}")

    print(
        f"garage-init: bucket {BUCKET} grants read/write/owner to {ACCESS_KEY}",
        flush=True,
    )


def main():
    missing = [
        name
        for name, value in (
            ("GARAGE_ADMIN_TOKEN", ADMIN_TOKEN),
            ("S3_ACCESS_KEY", ACCESS_KEY),
            ("S3_SECRET_KEY", SECRET_KEY),
            ("S3_BUCKET", BUCKET),
        )
        if not value
    ]

    if missing:
        raise InitError(f"missing required environment variables: {', '.join(missing)}")

    started = time.monotonic()
    wait_for_admin_api()
    ensure_layout()
    wait_for_cluster_health()
    bucket_id = ensure_bucket()
    ensure_key()
    ensure_permissions(bucket_id)
    print(
        f"garage-init: ready after {time.monotonic() - started:.1f}s "
        f"(endpoint {ADMIN_URL}, bucket {BUCKET})",
        flush=True,
    )


if __name__ == "__main__":
    try:
        main()
    except InitError as error:
        print(f"garage-init: FAILED: {error}", file=sys.stderr, flush=True)
        sys.exit(1)
