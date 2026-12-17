"""Observation-only validation of JSON traffic against the canonical contract.

The canonical input is ``docs/openapi.yaml`` (strict OpenAPI 3.1.0 with 50
operations across 29 paths: its validator, unmarshaller and participant roles
are the V31 variants selected by ``openapi-core`` from the document version),
never the live FastAPI projection.  Validation is opt-in through the
``OPENAPI_CONTRACT_VALIDATION`` setting and disabled by default; when disabled
neither this module nor the YAML is imported or read.

When enabled, a bounded ASGI observer copies request/response body events
without consuming them, forwards every original event unchanged, and checks
documented parameters plus only the final serialized JSON payloads.  Findings
are diagnostics: the observer never rejects a request, changes a
status/header/body, mutates a payload, performs authentication, or hides
downstream exceptions.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urljoin

from openapi_core import Config, OpenAPI
from openapi_core.datatypes import RequestParameters
from openapi_core.security.providers import BaseProvider
from openapi_core.templating.paths.datatypes import PathOperationServer
from openapi_core.templating.paths.exceptions import PathError
from openapi_core.templating.responses.exceptions import ResponseFinderError
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from werkzeug.datastructures import Headers, ImmutableMultiDict

logger = logging.getLogger(__name__)

#: Canonical contract packaged next to ``app/`` in the image and checkout.
CONTRACT_PATH = Path(__file__).resolve().parents[2] / 'docs' / 'openapi.yaml'

#: Larger bodies are forwarded untouched but not validated; keeping a full copy
#: would duplicate multi-megabyte payloads in memory for every JSON request.
MAX_OBSERVED_BODY_BYTES = 1024 * 1024

#: Stored-file multipart upload and presigned-download operations are skipped
#: in both directions: the upload request body is not JSON, and download
#: responses are excluded by contract policy even though they serialize JSON.
EXCLUDED_OPERATION_IDS = frozenset({
    'create_stored_file',
    'download_material',
    'download_stored_file',
})

JSON_MEDIA_TYPE = 'application/json'

#: Methods whose operations never carry a body here: their documented
#: path/query/header parameters are observed without touching receive.
BODYLESS_METHODS = frozenset({'get', 'delete'})

#: Path Item keys that are HTTP operations rather than path-level metadata
#: (``parameters``, ``summary``, ``description``, ``servers``, extensions).
HTTP_METHODS = frozenset({
    'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace',
})


class ContractUnavailableError(RuntimeError):
    """Enabled validation could not load a usable canonical contract."""


class _NoAuthenticationProvider(BaseProvider):
    """Accepts every security scheme without checking credentials.

    Authentication stays with the FastAPI dependencies.  Returning a value
    (instead of raising) means the observer never reports security findings and
    never makes an authentication decision.
    """

    def __call__(self, parameters: RequestParameters) -> bool:
        return True


class _NoAuthenticationProviderFactory:
    def create(self, scheme: Any) -> _NoAuthenticationProvider:
        return _NoAuthenticationProvider(scheme)


def _is_json_media_type(content_type: str) -> bool:
    return content_type.split(';', 1)[0].strip().lower() == JSON_MEDIA_TYPE


def _canonical_server_url(contract: OpenAPI) -> str:
    """Read the absolute server URL the contract was written for."""
    try:
        servers = contract.spec.read_value().get('servers') or []
        url = servers[0]['url']
    except (AttributeError, KeyError, IndexError, TypeError):
        return ''
    if not isinstance(url, str) or not url.startswith(('http://', 'https://')):
        return ''
    return url.rstrip('/')


def _count_operations(spec: Mapping[str, Any]) -> int:
    """Count documented HTTP operations, not path items or their metadata."""
    return sum(
        1
        for path_item in (spec.get('paths') or {}).values()
        if isinstance(path_item, Mapping)
        for key in path_item
        if str(key).lower() in HTTP_METHODS
    )


def load_contract(path: Path = CONTRACT_PATH) -> tuple[OpenAPI, str]:
    """Parse and validate the canonical spec once; fail loudly if unusable."""
    try:
        contract = OpenAPI.from_file_path(str(path), Config(
            security_provider_factory=_NoAuthenticationProviderFactory(),
        ))
        server_url = _canonical_server_url(contract)
    except Exception as exc:
        logger.error(
            'openapi-contract-validation initialization failed: %s',
            type(exc).__name__,
        )
        raise ContractUnavailableError(
            f'cannot load canonical OpenAPI contract {path.name}',
        ) from exc
    if not server_url:
        raise ContractUnavailableError(
            f'canonical OpenAPI contract {path.name} has no absolute server URL',
        )
    spec = contract.spec.read_value()
    logger.info(
        'openapi-contract-validation enabled: spec=%s version=%s operations=%s',
        path.name,
        contract.version,
        _count_operations(spec),
    )
    return contract, server_url


class _BodyCapture:
    """Bounded copy of ASGI body events; the events themselves are untouched."""

    def __init__(self) -> None:
        self.chunks: list[bytes] = []
        self.size = 0
        self.started = False
        self.complete = False
        self.truncated = False

    def add(self, chunk: bytes, more_body: bool) -> None:
        self.started = True
        if chunk and not self.truncated:
            self.size += len(chunk)
            if self.size > MAX_OBSERVED_BODY_BYTES:
                self.truncated = True
                self.chunks.clear()
            else:
                self.chunks.append(chunk)
        if not more_body:
            self.complete = True

    @property
    def observable(self) -> bool:
        return self.started and self.complete and not self.truncated

    def data(self) -> bytes:
        return b''.join(self.chunks)


class _ResponseCapture:
    """Status/headers from ``http.response.start`` plus a bounded body copy."""

    def __init__(self) -> None:
        self.status_code = 0
        self.headers = Headers()
        self.expecting_json = False
        self.body = _BodyCapture()

    def start(self, message: Message) -> None:
        self.status_code = int(message['status'])
        self.headers = _headers_from_asgi(message.get('headers') or [])
        self.expecting_json = _is_json_media_type(
            self.headers.get('content-type', ''),
        )


def _headers_from_asgi(raw_headers: Any) -> Headers:
    return Headers([
        (key.decode('latin1'), value.decode('latin1'))
        for key, value in raw_headers
    ])


class _ContractRequest:
    """Minimal ``openapi_core.protocols.Request`` adapter over an ASGI scope."""

    def __init__(self, scope: Scope, server_url: str) -> None:
        headers = _headers_from_asgi(scope.get('headers') or [])
        query_string = scope.get('query_string') or b''
        self.method = str(scope.get('method', '')).lower()
        self.host_url = server_url
        self.path = str(scope.get('path', ''))
        self.content_type = headers.get('content-type', '').lower()
        # No ``path_pattern``: let the path finder extract template variables.
        self.parameters = RequestParameters(
            query=ImmutableMultiDict(parse_qsl(
                query_string.decode('latin1'), keep_blank_values=True)),
            header=headers,
            cookie=ImmutableMultiDict(),
        )
        self.body: bytes | None = b''


class _ContractResponse:
    """Minimal ``openapi_core.protocols.Response`` adapter."""

    def __init__(self, status_code: int, headers: Headers, data: bytes) -> None:
        self.status_code = status_code
        self.headers = headers
        self.content_type = headers.get('content-type', '').lower()
        self.data = data


class ContractValidationMiddleware:
    """Transparent ASGI observer; installed only when validation is enabled."""

    def __init__(self, app: ASGIApp, *, contract: OpenAPI, server_url: str) -> None:
        self.app = app
        self._contract = contract
        self._server_url = server_url
        self._path_finder = contract.request_validator.path_finder

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # Non-HTTP scopes and CORS preflights are not part of the contract.
        if scope.get('type') != 'http' or str(scope.get('method', '')).upper() == 'OPTIONS':
            await self.app(scope, receive, send)
            return

        request = _ContractRequest(scope, self._server_url)
        operation_id = self._operation_id(request)
        if operation_id is None or operation_id in EXCLUDED_OPERATION_IDS:
            await self.app(scope, receive, send)
            return

        bodyless = request.method in BODYLESS_METHODS
        request_capture = (
            _BodyCapture()
            if not bodyless and _is_json_media_type(request.content_type)
            else None
        )
        response = _ResponseCapture()
        checked_request = False

        async def observed_receive() -> Message:
            nonlocal checked_request
            message = await receive()
            if (
                request_capture is not None
                and not checked_request
                and message.get('type') == 'http.request'
            ):
                request_capture.add(
                    message.get('body', b''), message.get('more_body', False),
                )
                if request_capture.observable:
                    checked_request = True
                    self._observe_request(
                        request, request_capture.data(), operation_id,
                    )
            return message

        if bodyless:
            # No body to wait for: parameter findings are already observable.
            self._observe_request(request, None, operation_id)

        async def observed_send(message: Message) -> None:
            message_type = message.get('type')
            if message_type == 'http.response.start':
                response.start(message)
            elif message_type == 'http.response.body' and response.expecting_json:
                response.body.add(
                    message.get('body', b''), message.get('more_body', False),
                )
            # Forward the original event unchanged and before inspecting a copy,
            # so streaming/chunked output is neither delayed nor re-buffered.
            await send(message)
            if (
                message_type == 'http.response.body'
                and response.expecting_json
                and response.body.observable
            ):
                self._observe_response(request, response, operation_id)

        await self.app(
            scope,
            observed_receive if request_capture is not None else receive,
            observed_send,
        )

    def _operation_id(self, request: _ContractRequest) -> str | None:
        try:
            path_operation: PathOperationServer = self._path_finder.find(
                request.method, urljoin(request.host_url, request.path),
            )
            return (path_operation.operation / 'operationId').read_str()
        except PathError:
            # Undocumented route (docs/redoc/openapi.json, health checks, ...).
            return None
        except Exception as exc:
            logger.warning(
                'openapi-contract-validation resolution failure category=%s',
                type(exc).__name__,
            )
            return None

    def _observe_request(
        self,
        request: _ContractRequest,
        body: bytes | None,
        operation_id: str,
    ) -> None:
        request.body = body
        try:
            for error in self._contract.iter_request_errors(request):
                if isinstance(error, PathError):
                    continue
                logger.warning(
                    'openapi-contract-validation request mismatch operation=%s category=%s',
                    operation_id, type(error).__name__,
                )
        except Exception as exc:
            # openapi-core can surface a deserialization error (for example
            # UnicodeDecodeError for non-UTF-8 JSON) instead of a validation
            # error; report the category and keep the downstream outcome.
            self._log_internal('request', operation_id, exc)

    def _observe_response(
        self,
        request: _ContractRequest,
        response: _ResponseCapture,
        operation_id: str,
    ) -> None:
        observed = _ContractResponse(
            response.status_code, response.headers, response.body.data(),
        )
        try:
            for error in self._contract.iter_response_errors(request, observed):
                if isinstance(error, (PathError, ResponseFinderError)):
                    # Undocumented status: skip rather than classify as drift.
                    continue
                logger.warning(
                    'openapi-contract-validation response mismatch operation=%s status=%s category=%s',
                    operation_id, response.status_code, type(error).__name__,
                )
        except Exception as exc:
            self._log_internal('response', operation_id, exc, response.status_code)

    def _log_internal(
        self,
        direction: str,
        operation_id: str,
        error: Exception,
        status_code: int | None = None,
    ) -> None:
        if status_code is None:
            logger.warning(
                'openapi-contract-validation %s validation failure operation=%s category=%s',
                direction, operation_id, type(error).__name__,
            )
        else:
            logger.warning(
                'openapi-contract-validation %s validation failure operation=%s status=%s category=%s',
                direction, operation_id, status_code, type(error).__name__,
            )


def install_contract_validation(
    app: Any, contract_path: Path = CONTRACT_PATH,
) -> None:
    """Load the canonical contract and attach the observer to a FastAPI app."""
    contract, server_url = load_contract(contract_path)
    app.add_middleware(
        ContractValidationMiddleware, contract=contract, server_url=server_url,
    )
