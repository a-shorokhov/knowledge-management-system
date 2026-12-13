# Backend API coverage against `docs/openapi.yaml` (v1.0.0)

Baseline: 259 tests, 0 failures, 0 errors, 0 skipped (see `/tmp/kms-backend-full.log`).
Matrix is produced from the existing http/service tests, not from assumptions.
Legend: **S** = success response, **A** = authentication/ownership (401/403/404),
**V** = request validation (422), **E** = business/transport/storage errors
(400/404/409/413/5xx typed envelopes). `ok` = covered, `part` = only one side of
the behaviour, `–` = not covered at all.

## Operation matrix (50 operations)

| # | Method & path | S | A | V | E | Covered by / remaining gap |
|---:|---|:-:|:-:|:-:|:-:|---|
| 1 | POST /auth/register | – | – | – | – | No test at all. Gap: 201 body, 400 USER_ALREADY_EXISTS/EMAIL_ALREADY_EXISTS, password/username 422, no-token behaviour |
| 2 | POST /auth/login | – | – | part | part | test_http_errors_cors: 401 INCORRECT_CREDENTIALS, 405. Gap: 200 Token + JWT claims, grant_type/scope 422, email-as-login rejection |
| 3 | GET /auth/me | part | ok | – | ok | 401 AUTHENTICATION_REQUIRED/INVALID_TOKEN tested; success only via dependency override, no real JWT round trip |
| 4 | GET /users | – | – | – | – | No test. Gap: map shape, ordering by id, email exposure, 401 |
| 5 | GET /users/{user_id} | – | – | – | ok | 404 USER_NOT_FOUND tested. Gap: 200 success, any-authenticated read semantics |
| 6 | PATCH /users/{user_id} | – | part | – | – | 403 ACCOUNT_ACCESS_DENIED tested. Gap: 200 email/password change, 400 EMAIL_ALREADY_EXISTS, null-ignored, 422, 404 |
| 7 | DELETE /users/{user_id} | – | ok | – | part | 403 foreign, 409 USER_HAS_CONTENT tested. Gap: 200 delete + "Пользователь удалён", 404 |
| 8 | POST /modules | ok | – | part | – | 201 + owner_id, 422 missing body. Gap: 422 extra fields/title bounds, 401, 409 |
| 9 | GET /modules | ok | ok | – | – | 200 map + id ordering, 401 |
| 10 | GET /modules/{module_id} | – | ok | – | ok | 404 missing/foreign only. Gap: 200 success |
| 11 | PATCH /modules/{module_id} | – | – | part | – | Service-level edit only, model-level null/extra rejection. Gap: HTTP 200, 404, 401 |
| 12 | DELETE /modules/{module_id} | ok | – | – | part | 200 + cascade + 503 cleanup tested. Gap: 404/401, 409 |
| 13 | POST /modules/{module_id}/launches | ok | – | ok | – | 201, 422 year/participant bounds. Gap: 404 module, 409, 401 |
| 14 | GET /modules/{module_id}/launches | – | – | – | – | No HTTP test. Gap: 200 map ordered by id, 404, 401 |
| 15 | GET /launches/{launch_id} | ok | ok | – | ok | 200 participant_count, 404 foreign |
| 16 | PATCH /launches/{launch_id} | ok | – | ok | part | 200 card fields, 422 dates/participant. Gap: 404/401 |
| 17 | DELETE /launches/{launch_id} | ok | – | – | part | 200 cascade, 503 FILE_CLEANUP_FAILED retry flow. Gap: 404/401 |
| 18 | POST /launches/{launch_id}/copy | ok | ok | – | part | 201 deep copy flow, 404 foreign/missing, 409 at service level. Gap: 409 FILE_UNAVAILABLE_FOR_COPY over HTTP |
| 19 | GET /launches/{launch_id}/previous-context | ok | ok | – | ok | test_previous_context: empty/explicit source, read-only, 404, 401, CORS |
| 20 | POST /launches/{launch_id}/sections | ok | – | – | – | 201 only. Gap: 404 launch, 422 bounds/extra, 409, 401 |
| 21 | GET /launches/{launch_id}/sections | ok | – | – | – | 200 map + ordering (copy/материалы flows). Gap: 404, empty map, 401 |
| 22 | GET /sections/{section_id} | – | ok | – | ok | 404 SECTION_NOT_FOUND. Gap: 200 success |
| 23 | PATCH /sections/{section_id} | – | – | part | – | Service-level edit + model validation. Gap: HTTP 200, 404, 401 |
| 24 | DELETE /sections/{section_id} | ok | – | – | – | 200 cascade. Gap: 404, 401, 503 prefix |
| 25 | POST /launches/{launch_id}/materials | ok | – | ok | part | 201 multipart, upload 400/413, disguised-PDF 400. Gap: transport 400, 404 launch/section, 503 upload codes over HTTP |
| 26 | GET /launches/{launch_id}/materials | ok | – | – | – | 200 map ordering. Gap: 404, empty map, 401 |
| 27 | GET /materials/{material_id} | ok | – | – | ok | 200 + 404 (missing id). Gap: foreign-material 404 ownership |
| 28 | PATCH /materials/{material_id} | part | – | part | – | 200 title (previous_context), model enums. Gap: 404 MATERIAL/SECTION, 409 MATERIAL_SECTION_HAS_NOTES over HTTP, 401, foreign id |
| 29 | DELETE /materials/{material_id} | ok | – | – | part | 200 + file cleanup, 404, 503 MATERIAL_DELETION_FAILED at service level; foreign id untested |
| 30 | POST /materials/{material_id}/copy | – | – | – | part | Service-level only (400 CROSS_MODULE/SAME_LAUNCH, 404, 409 pending). No HTTP test |
| 31 | PUT /materials/{material_id}/file | part | – | part | – | 200 replacement (launch_designs copy flow), 400 invalid content service-level. Gap: 404, 413, 503 over HTTP |
| 32 | GET /materials/{material_id}/download | ok | – | – | part | 200 URL; 404/409/503 at service level. Gap: 404 STORED_OBJECT_NOT_FOUND, 409 pending over this path |
| 33 | POST /launches/{launch_id}/notes | ok | part | ok | ok | 201, 422, 404 in-launch, 400 MATERIAL_SECTION_MISMATCH, cross-run 404 |
| 34 | GET /launches/{launch_id}/notes | ok | ok | – | – | 200 map, 404 foreign launch |
| 35 | GET /notes/{note_id} | ok | – | – | ok | 200 + 404 |
| 36 | PATCH /notes/{note_id} | ok | ok | ok | ok | 200/omission/null, 422, 404 foreign, 400 mismatch |
| 37 | DELETE /notes/{note_id} | – | ok | – | ok | 404 NOTE_NOT_FOUND for foreign note (test_notes_reflections) and service-level delete. Gap: HTTP 200 message, own-note delete, 401 |
| 38 | POST /stored-files/{file_id}/reindex | – | – | – | – | Service-level reindex only (test_rag). Gap: 202 body/status reset, 404, 409 FILE_DELETION_PENDING/INDEX_ALREADY_PROCESSING, 401 |
| 39 | GET /stored-files | – | – | – | – | No test. Gap: 200 own-files map ordered by id, exclusion of others' files, 401 |
| 40 | GET /stored-files/{file_id} | ok | part | – | ok | 200 no storage_key/bucket, 404 (missing id), deletion_pending flag. Gap: foreign-file 404 |
| 41 | DELETE /stored-files/{file_id} | ok | – | – | ok | 200 two-phase, 409 FILE_IN_USE, 404 after cleanup, 503 FILE_CLEANUP_FAILED |
| 42 | GET /stored-files/{file_id}/download | ok | – | – | part | 200, 409 FILE_DELETION_PENDING without storage call; 404/503 service-level |
| 43 | GET /launch-design/template | ok | – | – | – | 200 fixed schema + limits |
| 44 | GET /launches/{launch_id}/design | ok | ok | – | ok | 200 empty/created, 404 foreign/missing, 401, read-only |
| 45 | PUT /launches/{launch_id}/design | ok | ok | ok | ok | full replace, bounds/enums/unknown 422, 404, 401 |
| 46 | GET /launches/{launch_id}/reflection | ok | ok | – | ok | explicit-empty, 404, 401, read-only |
| 47 | PUT /launches/{launch_id}/reflection | ok | ok | ok | ok | full replace, unknown fields 422, 404, 401, rollback |
| 48 | POST /ai/ask | part | – | – | part | 200 insufficient-data only. Gap: 422 question/module bounds, 404 MODULE_NOT_FOUND, 401, 503 AI_NOT_CONFIGURED, 502 AI codes over HTTP |
| 49 | POST /launches/{launch_id}/ai-retrospectives | ok | ok | ok | part | 201 single/compare, 422, 404, 401, 504; 413/409/503 service-level |
| 50 | GET /launches/{launch_id}/ai-retrospectives | part | part | – | ok | 200 newest-first, 404; gap: limit/offset bounds 422, 401, pagination semantics |

## Zone gap list (priority order)

1. **users/auth** (ops 1–7): register is completely untested; successful login +
   JWT claims never exercised through the real `get_current_user`; `/users`
   list/get/patch/delete success paths, 400 EMAIL_ALREADY_EXISTS, 404 and 422
   are missing. This is the largest hole: no HTTP test proves a real bearer
   token works end-to-end.
2. **stored-files** (ops 38–42): `GET /stored-files` and
   `POST /stored-files/{id}/reindex` have no HTTP coverage; ownership isolation
   for get/download is only implied.
3. **sections** (ops 20–24): GET/PATCH by id success, launch-scoped 404s,
   validation bounds and ordering over HTTP are missing.
4. **notes** (op 37): DELETE /notes/{id} has no HTTP test.
5. **materials** (ops 25–32): POST /materials/{id}/copy is untested over HTTP;
   PATCH 404/409, PUT file 404/413/503, POST 404 launch/section are missing.
6. **modules/launches** (ops 8–17): GET module by id success, PATCH module,
   GET module launches, and 404 on launch PATCH/DELETE are missing.
7. **ai** (op 48): `/ai/ask` only has one 200 case; validation, 404 scope,
   auth and AI 5xx mapping are unchecked at the HTTP layer.
8. **ai-retrospectives** (op 50): limit/offset validation and GET auth missing.
9. **launch-design / reflection**: narrow gaps only (template auth, 503 on
   design/reflection save at HTTP level).

Cross-cutting rules that need HTTP tests regardless of zone: per-collection
ordering (id vs position), `extra="forbid"` 422 per model, ignored extra fields
for `CreateUserRequest`/`UpdateUserRequest`/`AskRequest`, ownership treated as
404, and both typed `error` and framework `detail` 422 envelopes.

## Focused test commands

New zone tests live in `tests/test_api_<zone>.py` and are discovered by pattern
`test_*.py`. Run from `/src` in the container (test files import `test_erd`
directly, so discover from `tests/`):

```bash
source /tmp/kms-backend-test-env.sh
run python -m unittest discover -s tests -p 'test_api_users_auth.py' -v
run python -m unittest discover -s tests -p 'test_api_*.py' -v   # all new zone files
run python /tmp/kms-run-full.py                                  # CI-equivalent, zero skips
```

Docker environment: PostgreSQL `pgvector/pgvector:0.8.7-pg18-bookworm` as
`kms-test-db` on `kms-test-net`, image `kms-api-test`, repo mounted read-only at
`/src`, `PYTHONPATH=/src/app`. The helper exports DB_* plus
KMS_TEST_DATABASE_URL/SECRET_KEY/S3_* variables. Full log:
`/tmp/kms-backend-full.log`.
