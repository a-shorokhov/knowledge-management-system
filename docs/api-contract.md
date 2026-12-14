# KMS API contract

Контракт API системы управления знаниями преподавателя. Документ описывает
поведение backend-а, а не только его текущую реализацию: пути, права доступа,
схемы, ограничения, коды ошибок, порядок выдачи и побочные эффекты.

## 1. Назначение и источники истины

- **Канонический машинный контракт:** [`docs/openapi.yaml`](openapi.yaml),
  OpenAPI **3.1.0**. Он содержит точные схемы запросов и ответов, `$ref`-ссылки,
  security scheme и объявления ошибок. Используется стандартный для 3.1 диалект
  на основе JSON Schema 2020-12, без отдельного `jsonSchemaDialect`: необязательные
  поля описаны как `type: [string, 'null']`/`oneOf` с `type: 'null'`, а не через
  `nullable: true`. Это вход кодогенерации и строгой валидации.
- **Человекочитаемое описание:** этот файл. Он фиксирует смысл полей, правила
  доступа, порядок выдачи, клиентские обязанности и известные ограничения.
- **Живая проекция:** `/docs`, `/redoc`, `/openapi.json`. FastAPI генерирует её
  из кода; проекция тоже **3.1.0**, но она не является ни входом кодогенерации,
  ни входом строгой валидации. Сравнивайте YAML и `openapi.json` по набору
  `(method, path)` и по поведению, а не по байтам: схемы компонентов FastAPI
  строит из Pydantic, поэтому они отличаются от канонических.
- Реализация: FastAPI + Pydantic v2, SQLAlchemy 2, PostgreSQL 18 + pgvector,
  S3-совместимое хранилище, Yandex AI Studio. Версия контракта — **`2.0.0`**
  (мажорное изменение: удалены два чтения каталога пользователей).
- Текущая поверхность: **48 операций в 28 path items**, 11 тегов, две публичные
  операции (`POST /auth/register`, `POST /auth/login`), 46 защищённых и 70
  документированных бизнес-кодов.

## 2. Базовые соглашения

- **Base URL:** `http://127.0.0.1:8000` для локального Docker Compose;
  фактический порт задаётся `API_PORT`. В контейнере API слушает `8000`.
- **Транспорт:** HTTP/1.1, JSON UTF-8 для обычных запросов и ответов.
  Загрузка файлов — `multipart/form-data`, вход — `application/x-www-form-urlencoded`.
- **Идентификаторы:** целые числа. Пути с `{id}` не накладывают ограничение
  положительности, кроме AI-эндпоинтов, где используется `Path(gt=0)`;
  несуществующий или чужой объект обычно даёт `404`.
- **Время:** `date-time` — ISO 8601 с часовым поясом (БД хранит `timestamptz`);
  `date` — `YYYY-MM-DD`.
- **Null и отсутствие поля:** это разные вещи. В `PATCH` отсутствующее поле
  не меняется, `null` может очищать поле там, где это разрешено. В `PUT` форма
  заменяется целиком, отсутствующие поля удаляются/становятся `null`.
- **Неизвестные поля:** модели с `extra="forbid"` возвращают `422` на лишнее
  поле. Исключения: `CreateUserRequest`, `UpdateUserRequest`, `AskRequest` —
  лишние поля игнорируются. Полный список строгих моделей — в `openapi.yaml`
  (`additionalProperties: false`).
- **Коллекции:** эндпоинты списков возвращают JSON-объект, ключи — строковые
  id, значения — объекты. Пагинации нет ни у одной коллекции, кроме истории
  ИИ-ретроспектив (`limit`/`offset`).
- **Сортировка:** модули, запуски, заметки и файлы — по возрастанию `id`;
  разделы и материалы — по возрастанию `position`, затем `id`; ИИ-ретроспективы
  — по убыванию `created_at`, затем `id`.
- **Права:** содержимое модуля принадлежит владельцу модуля и проверяется через
  `modules.owner_id`; чужой модуль/запуск/раздел/материал/заметка неотличимы от
  отсутствующих и дают `404`. Физические файлы проверяются по `uploaded_by_id`;
  изменение/удаление чужого аккаунта даёт `403`. Свой профиль читается только
  через `GET /auth/me`.
- **Пользователи:** каталога пользователей нет. `GET /users` и
  `GET /users/{user_id}` удалены; профиль читается только через `GET /auth/me`
  и только для владельца токена. `PATCH`/`DELETE /users/{user_id}` остаются
  self-service операциями владельца.

## 3. Аутентификация

### 3.1 Регистрация

`POST /auth/register` — JSON `CreateUserRequest`.

- `username`: 4–32 символа, уникален.
- `email`: валидный email, уникален; в БД до 320 символов.
- `password`: минимум 8 символов, хотя бы одна цифра, одна буква и одна
  заглавная буква. Максимальная длина не ограничена.
- Успех: `201` и `UserResponse` (`id`, `username`, `email`). Токен не выдаётся.
- Ошибки: `400 USER_ALREADY_EXISTS` (поле `username`),
  `400 EMAIL_ALREADY_EXISTS` (поле `email`), `422` — валидация.

### 3.2 Вход

`POST /auth/login` — `application/x-www-form-urlencoded`, OAuth2 password flow.

- Обязательны `username` и `password`. **Поиск идёт только по `username`**;
  email как логин не поддерживается, несмотря на подпись в макете.
- Необязательные поля формы: `grant_type` — nullable, по умолчанию `null`;
  если передан, должен совпадать с `^password$`, иначе `422`; `scope` — по
  умолчанию пустая строка; `client_id`/`client_secret` — nullable, по
  умолчанию `null`. FastAPI не требует `grant_type`.
- Успех: `200` и `Token`:
  - `access_token` — JWT;
  - `token_type` — `bearer`.
- Claims JWT: `exp`, `username`, `user_id`. Алгоритм `HS256`, срок жизни
  `TOKEN_LIFETIME_MINUTES` (по умолчанию 30, в `.env.example` — 15).
  `iat`, `sub`, `aud` не выставляются.
- Ошибка: `401 INCORRECT_CREDENTIALS` с `WWW-Authenticate: Bearer`; `422` —
  отсутствующие поля формы или неверный `grant_type`.

### 3.3 Авторизация запросов

- Заголовок `Authorization: Bearer <access_token>`.
- `get_current_user` требует claims `exp`, `username`, `user_id`, проверяет
  подпись, срок и существование пользователя; `user_id` должен совпадать.
- Нет токена → `401 AUTHENTICATION_REQUIRED`.
- Неверный/просроченный токен или исчезнувший пользователь → `401 INVALID_TOKEN`.
- Оба ответа содержат `WWW-Authenticate: Bearer`.
- Изменение/удаление чужого аккаунта → `403 ACCOUNT_ACCESS_DENIED`.

### 3.4 Профиль: чтение и изменение

- Единственное чтение профиля — `GET /auth/me`: он возвращает `id`, `username`,
  `email` владельца токена. Каталога пользователей нет и алиасов для него тоже.
- `GET /users` не обслуживается: роутер отвечает `404 {"detail":"Not Found"}`
  без конверта `error` — для анонимного и bearer-вызова одинаково.
- `GET /users/{user_id}` отвечает `405 {"detail":"Method Not Allowed"}`:
  на этом шаблоне объявлены только `PATCH` и `DELETE`, поэтому `Allow` содержит
  write-методы, но не `GET`. Это ответ маршрутизатора, а не `404 USER_NOT_FOUND`.
- `PATCH`/`DELETE /users/{user_id}` доступны только владельцу; чужой `id` → `403`.
  Типизированный `404 USER_NOT_FOUND` остаётся возможным только как гонка: своя
  строка исчезла между проверкой токена и чтением сервисом.

### 3.5 Сессия на клиенте

- Токен хранится в памяти вкладки и в `sessionStorage` этой вкладки; не в
  `localStorage` и не в cookie. Перезагрузка страницы восстанавливает сессию
  только после успешного `GET /auth/me` с сохранённым токеном.
- Компромисс: `sessionStorage` читается любым скриптом страницы, поэтому XSS
  равносилен утечке токена. Взамен не нужны CSRF-защита и cookie-политики.
- Эндпоинта обновления токена нет: `refresh`/`refresh_token` не поддерживаются.
  Срок жизни задаётся `TOKEN_LIFETIME_MINUTES` (по умолчанию 30; `.env.example`
  показывает 15 для примера). По истечении токена защищённые запросы получают
  `401`, клиент очищает сессию и кэш данных и предлагает войти снова либо
  вернуться на исходный экран после входа.
- `401` от публичного `POST /auth/login` — это ошибка формы входа, а не признак
  истёкшей сессии: сессию в этом случае не восстанавливают.
- Выход из системы локальный: JWT не отзывается сервером и остаётся валидным до
  `exp`; при необходимости его нужно считать скомпрометированным и не хранить.

## 4. Контракт ошибок

### 4.1 Формы ошибок

Бизнес-ошибки (`AppException` и `AIError`):

```json
{
  "error": {
    "ErrorCode": "LAUNCH_NOT_FOUND",
    "ErrorMessage": "Запуск не найден",
    "ErrorField": null,
    "ErrorContext": null
  }
}
```

Все четыре поля присутствуют всегда. `ErrorField` и `ErrorContext` равны
`null`, если не заданы; `ErrorContext` может содержать `file_ids` или `file_id`.

Ошибки валидации FastAPI:

```json
{
  "detail": [
    {
      "type": "string_too_short",
      "loc": ["body", "title"],
      "msg": "String should have at least 1 character",
      "ctx": {"min_length": 1},
      "url": "https://errors.pydantic.dev/..."
    }
  ]
}
```

`input` удаляется из элемента ошибки, если в `loc` есть `password` или `loc`
равен `("body",)`. Это сделано, чтобы не эхоить пароль и тело целиком.

HTTP-статус `422` может означать **оба** конверта: типизированную бизнес-ошибку
(`INVALID_LAUNCH_DATES`, `RETROSPECTIVE_SAME_LAUNCH`,
`RETROSPECTIVE_DIFFERENT_MODULE`) или ошибку валидации. Клиент обязан различать
их по наличию ключей `error`/`detail`.

Отдельно транспортные ошибки парсинга тела — например, multipart без boundary
или не-UTF-8 байт в JSON-строке — возникают до бизнес-валидации и возвращаются
framework `HTTPException`: `400 {"detail": "<строка>"}`. Это ни `error`, ни
массив `detail[]`; для `400` клиент должен принимать `detail` как строку. Для
каждой операции с телом (`requestBody`) в контракте объявлен `transport 400`;
для multipart-загрузок он входит в общий `400`. Синтаксически неверный JSON
(`JSONDecodeError`) — это `422` validation, а не `400`.

Непредусмотренные исключения (например, недоступность БД вне обработчиков) не
входят в контракт и могут вернуть стандартный `500` без гарантированного тела.

### 4.2 Коды бизнес-ошибок

| Код | HTTP | Когда возникает |
|---|---:|---|
| `USER_ALREADY_EXISTS` | 400 | Регистрация с занятым `username`. |
| `EMAIL_ALREADY_EXISTS` | 400 | Регистрация или PATCH профиля с занятым `email`. |
| `MATERIAL_SECTION_MISMATCH` | 400 | У заметки `material_id` не принадлежит указанному `section_id`. |
| `UNSUPPORTED_FILE_TYPE` | 400 | MIME файла не входит в разрешённый список. |
| `INVALID_FILENAME` | 400 | Пустое имя, `.`/`..`, управляющие символы или имя длиннее 255. |
| `FILE_EXTENSION_MISMATCH` | 400 | Расширение не соответствует MIME (после приведения `jpeg` → `jpg`). |
| `EMPTY_FILE` | 400 | Файл нулевого размера. |
| `INVALID_FILE_CONTENT` | 400 | Сигнатура или структура файла не соответствует формату. |
| `FILENAME_TOO_LONG` | 400 | UTF-8 длина S3-ключа больше 1024 байт (практически недостижимо после лимита имени). |
| `CROSS_MODULE_COPY` | 400 | Копирование материала в запуск другого модуля. |
| `SAME_LAUNCH_COPY` | 400 | Копирование материала в тот же запуск. |
| `INCORRECT_CREDENTIALS` | 401 | Неверный `username` или пароль. |
| `INVALID_TOKEN` | 401 | Неверная подпись, истёкший `exp`, отсутствующий/несовпавший пользователь. |
| `AUTHENTICATION_REQUIRED` | 401 | Заголовок `Authorization` отсутствует. |
| `ACCOUNT_ACCESS_DENIED` | 403 | Попытка изменить/удалить чужой аккаунт. |
| `USER_NOT_FOUND` | 404 | Своя строка исчезла между проверкой токена и чтением сервисом при `PATCH`/`DELETE /users/{user_id}` (гонка после auth). |
| `MODULE_NOT_FOUND` | 404 | Модуль не существует или принадлежит другому пользователю. |
| `LAUNCH_NOT_FOUND` | 404 | Запуск не существует или недоступен владельцу. |
| `SECTION_NOT_FOUND` | 404 | Раздел не существует или недоступен. |
| `SECTION_NOT_FOUND_IN_LAUNCH` | 404 | Раздел не принадлежит указанному запуску. |
| `SECTION_NOT_FOUND_IN_TARGET_LAUNCH` | 404 | Раздел не принадлежит целевому запуску при копировании материала. |
| `MATERIAL_NOT_FOUND` | 404 | Материал не существует или недоступен. |
| `MATERIAL_NOT_FOUND_IN_LAUNCH` | 404 | Материал не принадлежит указанному запуску. |
| `NOTE_NOT_FOUND` | 404 | Заметка не существует или недоступна. |
| `FILE_NOT_FOUND` | 404 | Запись `stored_files` не существует или не принадлежит пользователю. |
| `STORED_OBJECT_NOT_FOUND` | 404 | Объект отсутствует в S3 (HEAD вернул 404). |
| `USER_HAS_CONTENT` | 409 | Удаление пользователя с модулями/файлами (FK RESTRICT). |
| `RELATED_DATA_CHANGED` | 409 | `IntegrityError` при создании/изменении: конфликт связей или параллельное изменение. |
| `MATERIAL_SECTION_HAS_NOTES` | 409 | Материал переносят в другой раздел, а его заметки привязаны к прежнему. |
| `FILE_UNAVAILABLE_FOR_COPY` | 409 | Файл помечен `deletion_pending` или уже недоступен. |
| `FILE_DELETION_PENDING` | 409 | Скачивание/reindex файла, ожидающего удаления. |
| `FILE_IN_USE` | 409 | Удаление физического файла, на который ссылаются материалы. |
| `FILE_DELETION_CONFLICT` | 409 | Файл стал используемым между фазами удаления. |
| `RETROSPECTIVE_CONTEXT_CHANGED` | 409 | Запуск/доступ изменились во время генерации отчёта. |
| `INDEX_ALREADY_PROCESSING` | 409 | Повторный reindex файла, который уже обрабатывается. |
| `FILE_TOO_LARGE` | 413 | Файл больше 5 МиБ (по `size` или фактическому чтению). |
| `RETROSPECTIVE_CONTEXT_LIMIT` | 413 | Больше 200 заметок/материалов на запуск или JSON-контекст больше 45 000/60 000 символов. |
| `INVALID_LAUNCH_DATES` | 422 | После PATCH `ends_on < starts_on` с учётом существующих дат. |
| `RETROSPECTIVE_SAME_LAUNCH` | 422 | `compared_to_launch_id` равен анализируемому запуску. |
| `RETROSPECTIVE_DIFFERENT_MODULE` | 422 | Сравниваемый запуск относится к другому модулю. |
| `AI_AUTH_FAILED` | 502 | Провайдер ИИ вернул 401/403. |
| `AI_UPSTREAM_ERROR` | 502 | Провайдер вернул иной не-200 (кроме 429). |
| `AI_INVALID_RESPONSE` | 502 | Некорректный JSON/формат ответа провайдера. |
| `AI_INVALID_EMBEDDING` | 502 | Вектор не 256 чисел, содержит NaN/∞ или полностью нулевой. |
| `AI_OUTPUT_LIMIT` | 502 | `finish_reason=length`; ответ не сохранён. |
| `AI_CONTENT_FILTER` | 502 | `finish_reason=content_filter` или `refusal`. |
| `AI_UNFINISHED_RESPONSE` | 502 | Иной `finish_reason`, кроме `stop`. |
| `AI_EMPTY_RESPONSE` | 502 | Пустой текст ответа. |
| `AI_INVALID_CITATIONS` | 502 | RAG-ответ ссылается на источник вне переданного Top-5. |
| `RETROSPECTIVE_INVALID_REPORT` | 502 | Нет четырёх заголовков в нужном порядке, нет цитат или цитаты вне источников. |
| `CONTENT_DELETION_FAILED` | 503 | SQLAlchemy-сбой при удалении модуля/запуска/раздела. |
| `FILE_UPLOAD_FAILED` | 503 | S3 `put_object` не удался; задание очистки сохранено. |
| `FILE_JOURNAL_UNAVAILABLE` | 503 | Не удалось создать запись в журнале очистки. |
| `MATERIAL_SAVE_FAILED` | 503 | Материал не сохранён в БД после загрузки в S3; выполняется компенсация. |
| `MATERIAL_FILE_REPLACEMENT_FAILED` | 503 | Не удалось переключить материал на новый файл в БД. |
| `MATERIAL_DELETION_FAILED` | 503 | SQLAlchemy-сбой удаления материала. |
| `FILE_STORAGE_NOT_CONFIGURED` | 503 | Bucket файла не совпадает с текущим `S3_BUCKET`. |
| `DOWNLOAD_URL_FAILED` | 503 | Ошибка S3 HEAD/presign. |
| `UNUSED_FILE_DELETION_FAILED` | 503 | Внутренняя ошибка проверки неиспользуемого файла; при удалении родителя оборачивается в `FILE_CLEANUP_FAILED`. |
| `FILE_DELETION_START_FAILED` | 503 | Не удалось сохранить `deletion_pending`. |
| `STORAGE_DELETION_PENDING` | 503 | S3 `delete_object` не удался; запись остаётся `deletion_pending`. |
| `FILE_RECORD_DELETION_PENDING` | 503 | S3 удалён, но запись БД удалить не удалось; повторный DELETE завершает. |
| `FILE_CLEANUP_FAILED` | 503 | После удаления родителя не удалось очистить файлы; `ErrorContext.file_ids` и путь повторного DELETE в сообщении. |
| `REPLACED_FILE_CLEANUP_FAILED` | 503 | Файл заменён, старый не удалён; `ErrorContext.file_id`. |
| `DELETED_MATERIAL_CLEANUP_FAILED` | 503 | Материал удалён, файл не удалён; `ErrorContext.file_id`. |
| `AI_NOT_CONFIGURED` | 503 | `AI_ENABLED=false`, пустой ключ или `YANDEX_AI_FOLDER_ID`. |
| `AI_UNAVAILABLE` | 503 | Сетевая ошибка до провайдера. |
| `AI_RATE_LIMIT` | 503 | Провайдер вернул 429 после ретраев. |
| `RETROSPECTIVE_SAVE_FAILED` | 503 | Отчёт сгенерирован, но не сохранён в БД. |
| `AI_TIMEOUT` | 504 | Таймаут запроса к провайдеру (`AI_REQUEST_TIMEOUT_SECONDS`, максимум 120). |

### 4.3 Префиксы сообщений при частичном удалении

При удалении модуля, запуска или раздела ресурс уже удалён, но очистка файлов
могла не завершиться. Тогда `503 FILE_CLEANUP_FAILED` содержит префикс:

- `Модуль и его содержимое удалены. `
- `Запуск и его содержимое удалены. `
- `Раздел и его содержимое удалены. `

В `ErrorMessage` также перечислены пути `DELETE /stored-files/{id}` для
повторной очистки. Для замены файла и удаления материала используются отдельные
коды `REPLACED_FILE_CLEANUP_FAILED` и `DELETED_MATERIAL_CLEANUP_FAILED`.
Если сбой загрузки произошёл до появления строки `stored_files` (ID ещё нет),
`DELETE /stored-files/{id}` неприменим: используйте durable-журнал и CLI из
раздела 6.3.

## 5. Индекс эндпоинтов

Все защищённые эндпоинты требуют `Authorization: Bearer`. Колонка «Доступ»
уточняет владельца. «Ошибки» перечисляет коды сверх общей пары
`AUTHENTICATION_REQUIRED`/`INVALID_TOKEN` и валидационного `422`; полные
статусы — в `openapi.yaml`. Для операций с телом дополнительно возможен
`transport 400 {"detail": "<строка>"}` при ошибке парсинга тела; для
multipart-загрузок он указан прямо в колонке.

### 5.1 Пользователи

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /auth/register` | публичный | `201 UserResponse` | `400 USER_ALREADY_EXISTS`, `400 EMAIL_ALREADY_EXISTS`; токен не выдаётся; transport 400 |
| `POST /auth/login` | публичный | `200 Token` | `401 INCORRECT_CREDENTIALS`; только `username`; transport 400 |
| `GET /auth/me` | bearer | `200 UserResponse` | `—`; единственное чтение профиля (только свой) |
| `PATCH /users/{user_id}` | только свой | `200 UserResponse` | `403 ACCOUNT_ACCESS_DENIED`, `404 USER_NOT_FOUND`, `400 EMAIL_ALREADY_EXISTS`; null игнорируется, пустые email/password не проходят валидацию; transport 400 |
| `DELETE /users/{user_id}` | только свой | `200 DeleteMessageResponse` | `403 ACCOUNT_ACCESS_DENIED`, `404 USER_NOT_FOUND`, `409 USER_HAS_CONTENT`. |

Для `PATCH/DELETE /users/{user_id}`: `403` — чужой id; `404 USER_NOT_FOUND` —
своя строка исчезла между проверкой токена и чтением сервисом (гонка);
`401` — пользователь уже отсутствует на этапе auth.

Каталога пользователей больше нет: `GET /users` не обслуживается (`404`), а
`GET /users/{user_id}` отвечает `405`, потому что путь занят только `PATCH` и
`DELETE`. Оба ответа — маршрутизатора (`detail` строкой), а не бизнес-конверт;
клиент не должен искать в них `ErrorCode`. Свой профиль читается через
`GET /auth/me`.

### 5.2 Модули

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /modules` | bearer | `201 ModuleResponse` | `409 RELATED_DATA_CHANGED`; `description` обязателен, может быть пустым; transport 400 |
| `GET /modules` | bearer | `200 ModuleMap` | Только модули текущего пользователя, по `id`. |
| `GET /modules/{module_id}` | владелец | `200 ModuleResponse` | `404 MODULE_NOT_FOUND`. |
| `PATCH /modules/{module_id}` | владелец | `200 ModuleResponse` | `404 MODULE_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `DELETE /modules/{module_id}` | владелец | `200 DeleteMessageResponse` | `404 MODULE_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED/FILE_CLEANUP_FAILED`; каскадно удаляет содержимое. |

### 5.3 Запуски

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /modules/{module_id}/launches` | владелец | `201 LaunchResponse` | `404 MODULE_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; создаётся пустая форма v1; transport 400 |
| `GET /modules/{module_id}/launches` | владелец | `200 LaunchMap` | `404 MODULE_NOT_FOUND`; по `id`. |
| `GET /launches/{launch_id}` | владелец | `200 LaunchResponse` | `404 LAUNCH_NOT_FOUND`. |
| `PATCH /launches/{launch_id}` | владелец | `200 LaunchResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `422 INVALID_LAUNCH_DATES`; transport 400 |
| `DELETE /launches/{launch_id}` | владелец | `200 DeleteMessageResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED/FILE_CLEANUP_FAILED`; каскадно удаляет содержимое. |
| `POST /launches/{launch_id}/copy` | владелец | `201 LaunchResponse` | `404 LAUNCH_NOT_FOUND`, `409 FILE_UNAVAILABLE_FOR_COPY/RELATED_DATA_CHANGED`; копирует все разделы, форму и материалы, кроме `feedback`; transport 400 |
| `GET /launches/{launch_id}/previous-context` | владелец | `200 PreviousLaunchContextResponse` | `404 LAUNCH_NOT_FOUND`; читает `copied_from_launch_id`, не ищет «последний». |

### 5.4 Разделы

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/sections` | владелец | `201 SectionResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `GET /launches/{launch_id}/sections` | владелец | `200 SectionMap` | `404 LAUNCH_NOT_FOUND`; по `position`, затем `id`. |
| `GET /sections/{section_id}` | владелец | `200 SectionResponse` | `404 SECTION_NOT_FOUND`. |
| `PATCH /sections/{section_id}` | владелец | `200 SectionResponse` | `404 SECTION_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `DELETE /sections/{section_id}` | владелец | `200 DeleteMessageResponse` | `404 SECTION_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED/FILE_CLEANUP_FAILED`; удаляет материалы и заметки раздела. |

### 5.5 Материалы

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/materials` | владелец | `201 MaterialResponse` | `400` upload-коды **или** transport `400 {"detail": "<строка>"}` при ошибке парсинга multipart, `404 LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH`, `413 FILE_TOO_LARGE`, `503 FILE_UPLOAD_FAILED/FILE_JOURNAL_UNAVAILABLE/MATERIAL_SAVE_FAILED`; multipart, индексация только при `AI_ENABLED=true`. |
| `GET /launches/{launch_id}/materials` | владелец | `200 MaterialMap` | `404 LAUNCH_NOT_FOUND`; по `position`, затем `id`. |
| `GET /materials/{material_id}` | владелец | `200 MaterialResponse` | `404 MATERIAL_NOT_FOUND`. |
| `PATCH /materials/{material_id}` | владелец | `200 MaterialResponse` | `404 MATERIAL_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH`, `409 MATERIAL_SECTION_HAS_NOTES/RELATED_DATA_CHANGED`; transport 400 |
| `POST /materials/{material_id}/copy` | владелец | `201 MaterialResponse` | `400 CROSS_MODULE_COPY/SAME_LAUNCH_COPY`, `404 MATERIAL_NOT_FOUND/LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_TARGET_LAUNCH`, `409 FILE_UNAVAILABLE_FOR_COPY/RELATED_DATA_CHANGED`; файл переиспользуется; transport 400 |
| `PUT /materials/{material_id}/file` | владелец | `200 MaterialResponse` | upload-коды `400/413` **или** transport `400 {"detail": "<строка>"}` при ошибке парсинга multipart, `404 MATERIAL_NOT_FOUND`, `503 FILE_UPLOAD_FAILED/FILE_JOURNAL_UNAVAILABLE/MATERIAL_FILE_REPLACEMENT_FAILED/REPLACED_FILE_CLEANUP_FAILED`; multipart с одним `file`, индексация только при `AI_ENABLED=true`. |
| `GET /materials/{material_id}/download` | владелец | `200 DownloadResponse` | `404 MATERIAL_NOT_FOUND/FILE_NOT_FOUND/STORED_OBJECT_NOT_FOUND`, `409 FILE_DELETION_PENDING`, `503 FILE_STORAGE_NOT_CONFIGURED/DOWNLOAD_URL_FAILED`; presigned URL на 3600 с. |
| `DELETE /materials/{material_id}` | владелец | `200 DeleteMessageResponse` | `404 MATERIAL_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 MATERIAL_DELETION_FAILED/DELETED_MATERIAL_CLEANUP_FAILED`; файл удаляется, если не используется. |

### 5.6 Заметки

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/notes` | владелец | `201 NoteResponse` | `400 MATERIAL_SECTION_MISMATCH`, `404 LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/MATERIAL_NOT_FOUND_IN_LAUNCH`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `GET /launches/{launch_id}/notes` | владелец | `200 NoteMap` | `404 LAUNCH_NOT_FOUND`; по `id`. |
| `GET /notes/{note_id}` | владелец | `200 NoteResponse` | `404 NOTE_NOT_FOUND`. |
| `PATCH /notes/{note_id}` | владелец | `200 NoteResponse` | `400 MATERIAL_SECTION_MISMATCH`, `404 NOTE_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/MATERIAL_NOT_FOUND_IN_LAUNCH`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `DELETE /notes/{note_id}` | владелец | `200 DeleteMessageResponse` | `404 NOTE_NOT_FOUND`. |

### 5.7 Физические файлы

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /stored-files/{file_id}/reindex` | загрузивший | `202 StoredFileResponse` | `404 FILE_NOT_FOUND`, `409 FILE_DELETION_PENDING/INDEX_ALREADY_PROCESSING`; **только сбрасывает в `pending`**. Worker обработает файл только при `AI_ENABLED=true` и наличии material reference; иначе `pending` останется навсегда. |
| `GET /stored-files` | bearer | `200 StoredFileMap` | Только файлы текущего пользователя, по `id`. |
| `GET /stored-files/{file_id}` | загрузивший | `200 StoredFileResponse` | `404 FILE_NOT_FOUND`. |
| `GET /stored-files/{file_id}/download` | загрузивший | `200 DownloadResponse` | `404 FILE_NOT_FOUND/STORED_OBJECT_NOT_FOUND`, `409 FILE_DELETION_PENDING`, `503 FILE_STORAGE_NOT_CONFIGURED/DOWNLOAD_URL_FAILED`; URL на 3600 с. |
| `DELETE /stored-files/{file_id}` | загрузивший | `200 DeleteMessageResponse` | `404 FILE_NOT_FOUND`, `409 FILE_IN_USE/FILE_DELETION_CONFLICT`, `503 FILE_DELETION_START_FAILED/STORAGE_DELETION_PENDING/FILE_RECORD_DELETION_PENDING/FILE_STORAGE_NOT_CONFIGURED`; двухфазное удаление. |

### 5.8 Форма запуска

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `GET /launch-design/template` | bearer | `200 LaunchDesignTemplateResponse` | `data_schema` — JSON Schema модели формы. |
| `GET /launches/{launch_id}/design` | владелец | `200 LaunchDesignResponse` | `404 LAUNCH_NOT_FOUND`; отсутствующая запись → `data={}`, timestamps `null`. |
| `PUT /launches/{launch_id}/design` | владелец | `200 LaunchDesignResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; полная замена, `template_version=1`; transport 400 |

### 5.9 Ручная рефлексия

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `GET /launches/{launch_id}/reflection` | владелец | `200 LaunchReflectionResponse` | `404 LAUNCH_NOT_FOUND`; отсутствующая запись → все поля `null`. |
| `PUT /launches/{launch_id}/reflection` | владелец | `200 LaunchReflectionResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; полная замена, отсутствующие поля → `null`; transport 400 |

### 5.10 ИИ

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /ai/ask` | владелец модуля | `200 AskResponse` | `404 MODULE_NOT_FOUND`, `502/503/504` AI-коды; `question` — нормализованный ввод 1–2000 без пробелов по краям (wire strip), Top-5, цитаты только `S1..S5`; transport 400 |
| `POST /launches/{launch_id}/ai-retrospectives` | владелец | `201 RetrospectiveResponse` | `404 LAUNCH_NOT_FOUND`, `409 RETROSPECTIVE_CONTEXT_CHANGED`, `413 RETROSPECTIVE_CONTEXT_LIMIT`, `422 RETROSPECTIVE_SAME_LAUNCH/DIFFERENT_MODULE`, `502/503/504` AI-коды; тело необязательно (нет тела, `{}` или явный `null`); transport 400 |
| `GET /launches/{launch_id}/ai-retrospectives` | владелец | `200 RetrospectiveResponse[]` | `404 LAUNCH_NOT_FOUND`; `limit` 1–100 (по умолчанию 20), `offset >= 0`, новые сверху. |

## 6. Сквозные правила

### 6.1 Форма запуска (JSONB, версия 1)

- Документ хранится в `launch_designs.data`; структура:
  `passport`, `educational_concept`, `project`.
- Все поля-черновики необязательны; **отсутствующее поле не сохраняется**.
  Явный `null` для обычных полей не принимается; исключение — `project.partner`.
- Неизвестные поля запрещены на всех уровнях; типы строгие (`strict=True`):
  число не принимается как строка, `1` не принимается как `true` и т.п.
- `PUT` полностью заменяет документ. `data={}` очищает форму. Частичное
  заполнение допустимо; это не `PATCH`.
- `template_version` поддерживает только `1`; проверка строгая.
- `GET` отсутствующей записи не создаёт её: возвращает `data={}` и `null`
  в `created_at`/`updated_at`.

Поля:

- `passport`: `category`, `module_type` (`project|non_project|mixed`),
  `annotation`, `target_audience`, `duration_weeks` (>0),
  `duration_academic_hours` (>0), `delivery_format` (`offline|online|mixed`),
  `language`, `planned_capacity` (>=0). Все ограничены `2147483647` там, где
  указано целое.
- `educational_concept`: `relevance`, `goal`, `learning_outcomes` (массив строк
  в авторском порядке), `prerequisites`, `success_criteria`.
- `project`: `task`, `context`, `partner` (nullable), `expected_output`,
  `work_format` (`individual|team|mixed`), `stages` (массив объектов
  `position`, `student_activity`, `intermediate_result`; порядок сохраняется).

### 6.2 Ручная рефлексия

- Четыре текстовых поля: `what_went_well`, `recurring_problems`,
  `materials_to_update`, `decisions_to_keep`.
- `PUT` — полная замена: переданные поля сохраняются, отсутствующие становятся
  `null`. `{}` очищает всё.
- Отсутствующая запись читается как объект с `null` во всех полях и
  `created_at`/`updated_at = null`.

### 6.3 Файлы, S3 и индексация

**Загрузка.** `multipart/form-data`, поля: `title` (1–255), `description`,
`file`, `section_id`, `kind`, `position`. Для замены файла — только `file`.

Разрешённые MIME и расширения:

| MIME | Расширение |
|---|---|
| `image/png` | `png` |
| `image/jpeg` | `jpg` |
| `text/plain` | `txt` |
| `text/csv` | `csv` |
| `application/pdf` | `pdf` |
| `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | `docx` |
| `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` | `xlsx` |
| `application/vnd.openxmlformats-officedocument.presentationml.presentation` | `pptx` |

`Content-Type` задаётся для **части `file`**, а не для всего
`multipart/form-data`. Значение должно точно совпадать с одним из MIME в
таблице (без дополнительных параметров); иначе `400 UNSUPPORTED_FILE_TYPE`.
В OpenAPI это выражено через `encoding.file.contentType`.

Ограничения и проверки:

- Размер — до **5 МиБ** (5 242 880 байт); проверяется и заявленный `size`, и
  фактически прочитанные данные.
- Имя файла: последний сегмент после `/` и `\`, не пустое, не `.`/`..`,
  до 255 символов, без управляющих символов.
- Расширение приводится к нижнему регистру; `jpeg` считается `jpg`; должно
  совпадать с MIME.
- Проверяется сигнатура: PNG/JPEG/PDF; для DOCX/XLSX/PPTX — ZIP-пакет,
  content-types, relationships, отсутствие DTD, лимиты 2000 записей и 50 МиБ
  распакованного объёма, служебный XML до 256 КиБ; TXT/CSV декодируются.
- S3-ключ: `materials/{uuid4_hex}/{filename}`. Файл и запись `stored_files`
  создаются в одной логической операции; при сбое БД запускается компенсация.
- `stored_files` может использоваться несколькими материалами (копии
  ссылаются на один `stored_file_id`), физическая копия в S3 не создаётся.
- Удаление физического файла двухфазное: `deletion_pending=true` → удаление
  объекта S3 → удаление записи БД. При сбое запись остаётся помеченной, а
  повторный `DELETE /stored-files/{id}` завершает очистку.
- `GET .../download` возвращает presigned URL на **3600 секунд**; bucket должен
  совпадать с текущим `S3_BUCKET`; файл с `deletion_pending` не скачивается.
- При удалении модуля/запуска/раздела/материала сначала удаляется родитель, затем
  неиспользуемые файлы. Если очистка не удалась, ресурс уже удалён, ответ `503`
  содержит `file_ids`/`file_id` для повторного `DELETE /stored-files/{id}`.
- `reindex` только переводит файл в `pending`; индексация выполняется worker-ом
  при условиях выше.

**Журнал загрузки и восстановление.** До S3 `put_object` в durable-журнал
(`FILE_CLEANUP_DIR`; в Docker — том `file_cleanup_data`) записывается job с
`bucket`, `storage_key` и состоянием. Если PUT или регистрация в БД не
завершились, job остаётся; файла в `stored_files` может ещё не быть. Повторная
обработка (`FileCleanupService`) ищет объект по `bucket/storage_key`:
используемый материалом объект защищается (`protected`), известная строка
удаляется двухфазно через `StoredFileService`, а объект без строки удаляется из
S3 напрямую; состояние не `uploaded` помечается `upload_uncertain` и
откладывается. Это отдельный путь от `DELETE /stored-files/{id}`: для известной
строки используйте API, для «осиротевшей»/незавершённой загрузки без ID —
CLI `docker compose exec api python app/cleanup_files.py --limit 100`
([README, «Служебная очистка S3»](../README.md#служебная-очистка-s3)). Если журнал
недоступен, загрузка возвращает `503 FILE_JOURNAL_UNAVAILABLE`.

**Worker и лимиты индексации.** Обрабатываются файлы со статусом `pending` или
`processing`, без `deletion_pending`, хотя бы с одним материалом и только при
`AI_ENABLED=true`; иначе файл остаётся `pending`. Чтение S3 —
до 5 МиБ, размер должен совпадать с `size_bytes`. Извлечение: TXT, CSV, PDF,
DOCX, PPTX, XLSX; PDF до 300 страниц, XLSX до 10 000 строк и 200 столбцов на
лист. До 500 000 символов, до 600 фрагментов; фрагмент до 1000 символов с
перекрытием 120. Каждый фрагмент получает embedding размерности 256. Ошибки
сохраняются в `stored_files.indexing_error_code`:

`INDEX_UNSUPPORTED_FORMAT`, `INDEX_INVALID_FILE`, `INDEX_TEXT_LIMIT`,
`INDEX_CHUNK_LIMIT`, `INDEX_PDF_UNSUPPORTED`, `INDEX_SHEET_LIMIT`,
`INDEX_EXTRACTION_FAILED`, `INDEX_NO_TEXT`, `INDEX_BUCKET_MISMATCH`,
`INDEX_FILE_CHANGED`, `INDEX_STORAGE_ERROR`, `INDEX_INTERNAL_ERROR`.

Помимо них `IndexingService` сохраняет `AIError.code`, возникающий при
`ai.embed`: `AI_NOT_CONFIGURED`, `AI_TIMEOUT`, `AI_UNAVAILABLE`,
`AI_RATE_LIMIT`, `AI_AUTH_FAILED`, `AI_UPSTREAM_ERROR`,
`AI_INVALID_RESPONSE`, `AI_INVALID_EMBEDDING`.

`INDEX_ALREADY_PROCESSING` — HTTP-ошибка `409` при повторном reindex, а не
значение `indexing_error_code`.

### 6.4 Копирование

- `POST /launches/{id}/copy` создаёт новый запуск по телу `CreateLaunchRequest`.
  Переносятся: все разделы, вся форма v1, все материалы source, кроме
  `kind=feedback`. `stored_file_id` переиспользуются; S3 не участвует.
  `copied_from_launch_id` указывает на source. Выбрать подмножество материалов
  этим эндпоинтом нельзя.
- `POST /materials/{id}/copy` копирует один материал в другой запуск того же
  модуля (не в тот же самый), опционально в указанный раздел целевого запуска.
  Файл переиспользуется; `copied_from_material_id` указывает на source.
- Копирование между модулями и в тот же запуск запрещено (`400`).

### 6.5 ИИ и RAG

**Конфигурация.** Все AI-вызовы требуют `AI_ENABLED=true`, непустые
`YANDEX_AI_API_KEY` и `YANDEX_AI_FOLDER_ID`; иначе `503 AI_NOT_CONFIGURED`.
Таймаут — `AI_REQUEST_TIMEOUT_SECONDS` (1–120, по умолчанию 120). Повторные
попытки — 3 для 429/500/502/503/504 с паузами 0.5 и 1 с.

**`POST /ai/ask`.**

- `module_id` обязателен, `launch_id` опционален; проверяется владение модулем
  и принадлежность запуска модулю, иначе `404 MODULE_NOT_FOUND`.
- Вопрос: **wire** — сервер удаляет пробелы по краям (`strip`), затем требует
  1–2000 символов; пустой/пробельный → `422`. **Контракт клиента** — отправлять
  уже обрезанную строку 1–2000 без пробелов по краям. В `openapi.yaml` это
  выражено через `minLength`, `maxLength` и `pattern` для нормализованного
  ввода; ни OAS 3.0, ни JSON Schema 2020-12 не выражают длину после `trim`.
  Поэтому untrimmed
  значение в пределах лимита сервер может принять, хотя клиентский контракт
  требует нормализацию. Живая `/docs` может показывать для `question` raw
  `minLength`/`maxLength` из Pydantic; авторитетен канонический YAML с
  нормализованным контрактом.
- Поиск: только `ready`-файлы без `deletion_pending`, с непустым embedding,
  в рамках модуля/запуска; cosine distance. **Top-5 — это пять ближайших
  фрагментов (`document_chunks`), а не пять файлов.** Несколько источников
  могут иметь одинаковые `material_id`/`stored_file_id`; различайте их по
  `chunk_index` и `source_id`. Для проверки доступа каждый `stored_file_id`
  представлен минимальным `material_id`, но это не схлопывает фрагменты.
- LLM получает вопрос и источники; ответ обязан ссылаться только на `S1..S5`.
  При нарушении — `502 AI_INVALID_CITATIONS`. В `sources` возвращаются только
  процитированные источники.
- Если фрагментов нет: `200`, `status="no_sources"`, `sources=[]`.
- `200 status="ok"` — ответ LLM и использованные источники.

**`POST /launches/{id}/ai-retrospectives`.**

- Тело необязательно: без тела, `{}` или явный JSON `null` — один запуск; с
  `compared_to_launch_id` — сравнение. Сравниваемый запуск должен относиться к
  тому же модулю; сравнивать запуск с самим собой нельзя (`422`).
- Контекст: запуск, форма (если заполнена), заметки, ручная рефлексия, материалы
  и Top-5 фрагментов по каждому запуску. Не более 200 заметок и 200 материалов
  на запуск; JSON-контекст до 45 000/60 000 символов, иначе `413`.
- Ответ LLM обязан содержать ровно четыре заголовка второго уровня в порядке:
  `## Подтверждённые наблюдения`, `## Ограничения данных`,
  `## Повторяющиеся проблемы`, `## Рекомендации`, а также хотя бы одну
  корректную цитату. Иначе `502 RETROSPECTIVE_INVALID_REPORT`.
- В конец отчёта добавляется `### Источники на момент генерации` со списком
  процитированных источников.
- Каждый успешный вызов сохраняет новую запись `ai_retrospectives`; ручная
  рефлексия не меняется. `generated_by_id` — текущий пользователь.
- История — `GET` с `limit` 1–100 (20 по умолчанию), `offset >= 0`, новые сверху.

## 7. Интеграция с макетом фронтенда

Макет `modul-html-css.zip` — статический прототип из 9 экранов, без JS-слоя.
Ниже — минимальная последовательность вызовов для каждого экрана и честные
клиентские обязанности. Все запросы, кроме логина/регистрации, требуют JWT.

### 7.1 Экран 01 — вход

1. `POST /auth/login` (`application/x-www-form-urlencoded`, `username`,
   `password`). Сохранить `access_token`.
2. Ошибка `401 INCORRECT_CREDENTIALS` → сообщение «Неверный логин или пароль».
3. Ссылка «Зарегистрироваться» → `POST /auth/register` (JSON), затем снова
   логин. В макете ссылка ведёт на `#`; экрана регистрации нет.
4. **Расхождение:** подпись «Имя пользователя или электронная почта», но backend
   ищет только `username`. Решение: изменить подпись на «Имя пользователя» или
   явно указать, что email не поддерживается. API не меняем.

### 7.2 Экран 02 — модули

1. `GET /modules` → карточки (`id`, `title`, `description`).
2. Поиск — клиентский, по тексту карточек.
3. «Запуски: N» — в `ModuleResponse` счётчика нет. Вызвать
   `GET /modules/{id}/launches` для каждого модуля и взять `Object.keys(...).length`
   (N+1) либо скрыть счётчик.
4. «Создать модуль» → `POST /modules` с `title` и `description`.
5. «Ещё действия» → `PATCH /modules/{id}` или `DELETE /modules/{id}`; в макете
   действие не раскрыто.

### 7.3 Экраны 03/04 — запуски (карточки/таблица)

1. `GET /modules/{id}` — заголовок и описание модуля.
2. `GET /modules/{id}/launches` — запуски. API отдаёт по возрастанию `id`;
   для макета отсортировать `id` по убыванию на клиенте.
3. «Материалы: N», «Заметки: N» — в `LaunchResponse` счётчиков нет. На каждый
   запуск вызвать `GET /launches/{id}/materials` и `GET /launches/{id}/notes`
   и взять количество ключей (2N запросов) либо не показывать бейджи.
4. `status`: `draft` → «Черновик», `active` → «В процессе», `completed` →
   «Завершён». В API нет значения `in-progress`.
5. `copied_from_launch_id` → подпись «Из “Запуск N”»; для исходного запуска
   `null` → «Исходный запуск».
6. «Создать запуск» → `POST /modules/{id}/launches`; `year` обязателен (см. 7.5).
7. Переключатель «Таблица/Карточки» — только представление, API один.

### 7.4 Экраны 05/06 — меню запуска

1. «Редактировать» → `PATCH /launches/{id}` (в макете экрана формы нет;
   требуется отдельная форма).
2. «Скопировать запуск» → экран 07.
3. «Удалить запуск» → `DELETE /launches/{id}`; подтверждение и обработка
   `503 FILE_CLEANUP_FAILED` (ресурс уже удалён, нужно повторить очистку
   файлов) — на клиенте.

### 7.5 Экран 07 — копирование: основные сведения

1. Источник: `GET /launches/{source_id}`; при необходимости также
   `GET /launches/{source_id}/design` и `GET /launches/{source_id}/notes`.
2. Поля формы → тело `CreateLaunchRequest` для будущего
   `POST /launches/{source_id}/copy`:
   - «Название запуска» → `title` (1–255, обязателен);
   - «Семестр» → `semester` (1–32, обязателен; значение select можно хранить
     как есть, например `spring-2027`);
   - «Дата начала/окончания» → `starts_on`/`ends_on` (`YYYY-MM-DD`);
   - «Статус» → `status` (`draft|active|completed`; «В процессе» → `active`);
   - «Участники» → `participant_count` (0–2147483647, строго целое);
   - «Описание запуска» → `description`;
   - «Что изменилось» → `changes_summary`;
   - «Причина изменений» → `changes_reason`.
3. **Расхождение:** в форме нет `year`, а backend требует `year` (1–9999).
   Решение: вычислить год из выбранного семестра/дат (например,
   `spring-2027` → 2027) и отправить в запросе. Если год нельзя определить,
   добавить поле в UI. API не меняем.
4. **Не отправляйте `POST /launches/{source_id}/copy` на этом экране.**
   Сохраните введённые значения в состоянии клиента (черновик формы) и
   перейдите на экран 08. Иначе копия создастся до выбора материалов, и выбор
   на экране 08 будет проигнорирован. Кнопка «Создать копию» на экране 07
   должна вести на экран 08 либо, если материалов для выбора нет, запускать
   общий сценарий из 7.6.
5. При переключении вкладок сохраняйте значения полей. После успешного
   создания копии повторно использовать эти значения нельзя: `POST` создаёт
   новую запись.

### 7.6 Экран 08 — копирование: материалы

1. `GET /launches/{source_id}/materials` → список с `id`, `title`,
   `stored_file_id`, `kind`.
2. **Политика выбора: выбирать можно только материалы с `kind != "feedback"`.**
   `POST /launches/{source_id}/copy` безусловно исключает `feedback`, поэтому
   такие строки нужно отключить или помечать «не копируется». Если пользователь
   выберет `feedback`, он молча потеряется. Если продукту всё же нужно перенести
   `feedback`, это делается отдельно после копирования запуска:
   `POST /materials/{source_material_id}/copy` с
   `{launch_id: new_id, section_id?: target_section_id, position?: ...}`;
   `target_section_id` берётся из `GET /launches/{new_id}/sections`, потому что
   у копии новые id разделов. Для макета `feedback` не выбираем.
3. Сохраняйте состояние формы с экрана 07 и выбранные материалы при переходе
   между вкладками.
4. По кнопке «Создать копию» выполните одну клиентскую последовательность:
   1. `POST /launches/{source_id}/copy` с полным `CreateLaunchRequest` из 7.5.
      Из ответа `201` возьмите `new_id`.
   2. `GET /launches/{new_id}/materials` и постройте отображение
      `copied_from_material_id → скопированный material_id`. Копирование
      запуска заполняет `copied_from_material_id`.
   3. Для каждого **невыбранного** допустимого (`kind != "feedback"`) материала
      источника найдите копию по `copied_from_material_id` и выполните
      `DELETE /materials/{copied_id}`. Выбранные копии не удаляйте.
   4. Если поддержан явный перенос `feedback`, для каждого выбранного
      `feedback`-материала выполните `POST /materials/{source_material_id}/copy`
      в `new_id` (с `section_id` из `GET /launches/{new_id}/sections` или без
      раздела). Если политика «feedback не выбираем», шаг пропускается.
   5. Повторно вызовите `GET /launches/{new_id}/materials` и сверьте итоговый
      набор с выбранными id источника. Только после успешной сверки покажите
      экран 09.
5. **Состояние и восстановление после сбоя.** Оставайтесь на экране 08 и не
   показывайте успех, пока сверка не завершена.
   - После `201` сразу сохраните `new_id` и состояние попытки (`source_id`,
     тело, выбранные id, какие `DELETE`/копии уже завершены) в durable client
     state. При ошибке шагов 4.2–4.5 **не вызывайте**
     `POST /launches/{source_id}/copy` повторно: это создаст второй запуск.
     Продолжайте с сохранённым `new_id`.
   - Перед каждым повтором перечитывайте `GET /launches/{new_id}/materials` и
     вычисляйте недостающие операции по фактическому состоянию.
   - `POST /launches/{id}/copy` и `POST /materials/{id}/copy` не имеют
     idempotency key и не дедуплицируют. Если `POST /launches/{id}/copy`
     завершился таймаутом/сетевым сбоем без ответа, перейдите в состояние
     `create_uncertain`: сохраните `source_id`, тело, время начала попытки и
     известные id.
   - Перечитайте `GET /modules/{module_id}/launches`. Запуски с
     `copied_from_launch_id == source_id` и совпадающими полями (включая
     `created_at` после начала попытки) — **только подсказки, не
     доказательство**: подойдёт и старый запуск, и параллельная попытка.
     Не выбирайте кандидата автоматически и **не запускайте удаление
     материалов** на неподтверждённом кандидате. Покажите кандидата
     пользователю; только после явного подтверждения используйте его `id` и
     продолжайте известный-ID сценарий. Если кандидатов несколько или
     подтверждения нет — ручная сверка, никаких удалений.
   - **Пустой результат чтения не разрешает автоматический повтор.**
     Первый POST мог ещё не закоммититься; повтор может создать дубль.
     Подождите/повторите чтение и выполняйте новый POST только после явного
     подтверждения пользователя, что запуск не создан. Idempotency key у API
     нет.
   - Для `POST /materials/{source_material_id}/copy` та же гонка. После
     таймаута перечитайте `GET /launches/{new_id}/materials`: копия с
     `copied_from_material_id == source_material_id` — только подсказка, не
     доказательство. При нескольких кандидатах не выбирайте автоматически; на
     пустом чтении не повторяйте POST без явного подтверждения. Только после
     подтверждения считайте копию созданной; иначе — ручная сверка.
   - `DELETE /materials/{copied_id}`: `503 DELETED_MATERIAL_CLEANUP_FAILED`
     означает, что материал уже удалён. Не повторяйте этот `DELETE`; завершите
     очистку файла `DELETE /stored-files/{file_id}` из `ErrorContext`.
     `404 MATERIAL_NOT_FOUND` на повторный `DELETE` означает, что копия уже
     удалена; это не ошибка.
   - `503 FILE_CLEANUP_FAILED` после удаления модуля/запуска/раздела означает,
     что родитель уже удалён; повторяйте только `DELETE /stored-files/{id}` из
     `ErrorContext.file_ids`.
   - `503 REPLACED_FILE_CLEANUP_FAILED` означает, что материал уже обновлён;
     повторяйте только очистку старого файла.
   - Если `201` получен, но тело потеряно, считайте создание неоднозначным и
     выполните reconciliation выше.
6. Разделы и форма уже скопированы эндпоинтом копирования запуска; отдельно их
   копировать не нужно. Заметки и ручная рефлексия копированием запуска **не**
   переносятся: их нужно создавать или заполнять отдельно.
7. Не используйте вариант «создать запуск + поштучный `POST /materials/{id}/copy`»:
   `POST /modules/{module_id}/launches` не принимает `copied_from_launch_id`,
   поэтому новый запуск потеряет происхождение, `previous-context` и подпись
   «Из …». Если такой путь появится, он должен принимать provenance и быть
   описан отдельно.

### 7.7 Экран 09 — копия создана

- Показывайте экран только после успешной сверки из 7.6, шаг 4.5.
- API-вызова нет: показать toast и обновить
  `GET /modules/{module_id}/launches` (и счётчики, если они используются).
- При рекомендованном сценарии копирования запуска новая запись содержит
  `copied_from_launch_id = source_id`, поэтому работают подпись «Из …» и
  `GET /launches/{new_id}/previous-context`.
- Если создание было неоднозначным, не показывайте экран 09 и не запускайте
  удаление материалов, пока пользователь явно не подтвердит `new_id`.
- Не обещайте `copied_from_launch_id` для других способов создания запуска.

### 7.8 Сводная таблица расхождений

| Ожидание макета | Фактический контракт | Решение клиента |
|---|---|---|
| Вход по имени **или email** | `POST /auth/login` ищет только `username` | Изменить подпись на «Имя пользователя» или явно указать ограничение; API не менять. |
| «Запуски: N» на карточке модуля | В `ModuleResponse` счётчика нет | `GET /modules/{id}/launches` на модуль (N+1) или скрыть счётчик. |
| «Материалы: N», «Заметки: N» на карточке запуска | В `LaunchResponse` счётчиков нет | `GET /launches/{id}/materials` и `/notes` на запуск (2N) или скрыть бейджи. |
| Статус «В процессе» | Enum: `draft`, `active`, `completed` | Маппинг `active` ↔ «В процессе»; `in-progress` не отправлять. |
| Поле «Год» отсутствует в форме копирования | `CreateLaunchRequest.year` обязателен (1–9999) | Вычислить год из семестра/дат или добавить поле; API не менять. |
| Выбор 3 из 4 материалов при копировании | `POST /launches/{id}/copy` копирует все материалы, кроме `feedback` | Выбирать только `kind != feedback`; copy launch → `GET /launches/{new_id}/materials` → удалить невыбранные копии по `copied_from_material_id`. `feedback` отключить или копировать отдельно; create launch не использовать из-за потери provenance. |
| Один формат ошибок | Три формы: `error`, `detail[]` (422), `detail` строкой (транспортный 400) | Парсить все три; `422` различать по ключу, для 400 принимать `detail` как строку. |
| Списки с пагинацией | Все коллекции — объекты `id → объект`, пагинации нет | Загружать целиком; пагинация только у истории ИИ-ретроспектив. |
| Новые запуски сверху | API отдаёт запуски по возрастанию `id` | Сортировать на клиенте по убыванию `id`. |
| Ссылка «Зарегистрироваться» ведёт на `#` | `POST /auth/register` есть, экрана нет | Добавить экран регистрации и вызвать endpoint. |
| Вкладки «Паспорт / Образовательный замысел / Проект» | Форма хранится одним JSONB-документом; `PUT` заменяет целиком | Редактировать вкладки в одном локальном документе и отправлять весь `data`; копирование запуска переносит форму целиком. |
| После удаления ресурса всё очищено | При сбое очистки родитель/материал уже удалён, но файлы остались | `DELETED_MATERIAL_CLEANUP_FAILED`: материал удалён; `FILE_CLEANUP_FAILED`: родитель удалён; повторять только `DELETE /stored-files/{id}` из `ErrorContext`. |
| Повтор «Создать копию» после сбоя | `POST /launches/{id}/copy` не идемпотентен | Сохранить `new_id`; кандидаты по `copied_from_launch_id` — только подсказки, требуют подтверждения; пустой read не разрешает auto-retry. Не удалять материалы на неподтверждённом кандидате. |

### 7.9 Чего в макете нет

Разделы и CRUD материалов (кроме копирования), заметки, ручная рефлексия,
редактор формы (паспорт/образовательный замысел/проект), RAG-чат,
ИИ-ретроспективы и скачивание файлов. Для них API уже есть; экраны нужно
добавить отдельно.

### 7.10 Обязанности клиента

- Хранить JWT и добавлять `Authorization: Bearer`; при `401` очищать токен и
  возвращать на экран входа. Токен — в памяти и `sessionStorage` вкладки (не в
  `localStorage` и не в cookie); восстановление сессии после перезагрузки —
  только через `GET /auth/me`. Подробности — § 3.5.
- Читать свой профиль только через `GET /auth/me`: каталога пользователей нет,
  `GET /users` и `GET /users/{id}` не обслуживаются.
- Разбирать **три** формы ошибок: `error.ErrorCode/ErrorMessage`,
  `detail[]` (валидация `422`) и `detail` строкой (транспортный `400`).
  Для `422` показывать ошибки по `loc`.
- Для `question` в `/ai/ask` отправлять уже обрезанную строку 1–2000 без
  пробелов по краям; сервер дополнительно делает `strip`.
- Отправлять JSON с `Content-Type: application/json`; загрузку — `FormData`,
  не задавая `Content-Type` всего multipart вручную. `Content-Type` каждой
  части `file` должен быть одним из разрешённых MIME, а не заголовком всего
  запроса.
- Скачивание: запросить `GET .../download` и перейти по presigned `url`
  (ссылка живёт 3600 с, её нельзя кэшировать надолго).
- Учитывать отсутствие пагинации и сортировку; сортировать запуски на клиенте,
  если нужен порядок «новые сверху».
- Не полагаться на счётчики в `ModuleResponse`/`LaunchResponse`: их нет.
- Для лимитов файлов и AI показывать ошибки `413`/`503` и давать повтор.
- При `503 FILE_CLEANUP_FAILED`/`REPLACED_FILE_CLEANUP_FAILED`/
  `DELETED_MATERIAL_CLEANUP_FAILED` ресурс уже изменён; повторять нужно
  `DELETE /stored-files/{id}`, а не исходный запрос.
- `CORS_ORIGINS` — JSON-массив origins; `allow_credentials=false`; разрешены
  заголовки `Content-Type`, `Authorization`.

## 8. Совместимость и версионирование

- Контракт версии **`2.0.0`**, канонический файл — OpenAPI **3.1.0**. Пути не
  версионированы (`/v1` в URL нет) и новый префикс под 2.0.0 не вводился.
- **Удаление каталога пользователей** (`GET /users`, `GET /users/{user_id}`) —
  ломающее изменение приватности: раньше любой bearer мог читать email других
  пользователей. Миграций БД не потребовалось; клиенты читают свой профиль через
  `GET /auth/me`, алиасов для удалённых чтений нет.
- **Заморожено:** существующие пути и методы, имена и типы полей, коды ошибок,
  статусы, правила владения, порядок выдачи, семантика копирования и удаления.
- **Совместимые аддитивные изменения:** новые эндпоинты и новые необязательные
  поля запроса с default. JSON-клиенты должны игнорировать неизвестные поля
  ответа для устойчивости.
- **Добавление поля ответа:** JSON-совместимо для клиентов, игнорирующих
  неизвестные поля, но response-схемы закрыты (`additionalProperties: false`).
  Строгие валидаторы схем и сгенерированные strict-клиенты отклонят такой
  ответ, поэтому добавление поля — изменение контракта: обновите
  `docs/openapi.yaml` и версию. Пример: `launch_count` в `ModuleResponse`
  нельзя добавить, не обновив схему.
- **Ломающие изменения:** удаление/переименование полей, смена типа или
  обязательности, новые значения enum без согласования, изменение кодов
  ошибок/статусов, изменение семантики `PATCH`/`PUT`/копирования, а также
  добавление поля ответа без обновления контракта для strict-клиентов.
- Любое ломающее изменение требует новой мажорной версии контракта и,
  желательно, нового префикса пути; текущий `/v1` не выделен.
- Живой `/openapi.json` — проекция FastAPI (тоже 3.1.0), а не замена
  `docs/openapi.yaml`. Для строгой проверки используйте YAML; для Swagger UI —
  `/docs`.

## 9. Проверка контракта

- Схемы и ограничения сверены с `app/api/v1/*.py`, `app/schemas/*.py`,
  `app/services/*.py`, `app/repositories/*.py`, `app/core/exceptions.py`,
  `app/core/handlers.py`, `app/core/config.py`, `app/models/*.py`,
  `alembic/versions/*.py`.
- Синтаксис YAML (парсинг закреплённым `PyYAML==6.0.4` из `requirements.txt`):
  `nix develop .#backend --no-update-lock-file --command .venv/bin/python -c
  "import pathlib, yaml; yaml.safe_load(pathlib.Path('docs/openapi.yaml').read_text(encoding='utf-8'))"`.
- Валидность OpenAPI 3.1.0 и разрешимость `$ref` (закреплённый
  `openapi-spec-validator==0.8.5` из того же окружения):
  `nix develop .#backend --no-update-lock-file --command .venv/bin/openapi-spec-validator --schema 3.1 --validation-errors all docs/openapi.yaml`.
- Соответствие канонического YAML и живой проекции проверяют
  `tests/test_api_cross_cutting.py` и `tests/test_openapi_contract_validation.py`
  (`just be-test`): 48 операций, 3.1.0, security-схема, теги и коды ошибок.
- При изменении поведения сначала обновляйте `openapi.yaml` и этот файл, затем
  код и тесты; иначе контракт и реализация разойдутся.
