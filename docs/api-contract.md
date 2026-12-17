# KMS API contract

Контракт API системы управления знаниями преподавателя. Документ описывает
поведение backend-а, а не только его текущую реализацию: пути, права доступа,
схемы, ограничения, коды ошибок, порядок выдачи и побочные эффекты.

## 1. Назначение и источники истины

- **Канонический машинный контракт:** [`docs/openapi.yaml`](openapi.yaml),
  OpenAPI **3.1.0**, версия контракта **`3.0.0`**. Он содержит точные схемы
  запросов и ответов, `$ref`-ссылки, security scheme и объявления ошибок.
  Используется стандартный для 3.1 диалект на основе JSON Schema 2020-12, без
  отдельного `jsonSchemaDialect`: необязательные поля описаны как
  `type: [string, 'null']`/`oneOf` с `type: 'null'`, а не через
  `nullable: true`. Это вход кодогенерации и строгой валидации.
- **Человекочитаемое описание:** этот файл. Он фиксирует смысл полей, правила
  доступа, порядок выдачи, клиентские обязанности и известные ограничения.
- **Живая проекция:** `/docs`, `/redoc`, `/openapi.json`. FastAPI генерирует её
  из кода; проекция тоже **3.1.0**, но она не является ни входом кодогенерации,
  ни входом строгой валидации. Сравнивайте YAML и `openapi.json` по набору
  `(method, path)` и по поведению, а не по байтам: схемы компонентов FastAPI
  строит из Pydantic, поэтому они отличаются от канонических.
- Реализация: FastAPI + Pydantic v2, SQLAlchemy 2, PostgreSQL 18 + pgvector,
  S3-совместимое хранилище и ИИ-провайдер. В каноническом контракте
  ИИ-провайдер описан как OpenAI-совместимый (**OpenAI-compatible AI
  provider**); действующий адаптер в этой ветке по-прежнему использует Yandex AI
  Studio, а переезд на другого провайдера не входит в изменения API v3.0.0.
- Текущая поверхность: **50 операций в 29 path items**, 11 тегов, две публичные
  операции (`POST /auth/register`, `POST /auth/login`), 48 защищённых и 67
  документированных бизнес-кодов.

API **3.0.0** — ломающее обновление относительно 2.0.0:

- физический файл стал самостоятельным ресурсом библиотеки пользователя:
  `POST /stored-files` загружает его один раз, а материал создаётся JSON-запросом
  с `stored_file_id`; `PUT /materials/{material_id}/file` удалён, замена файла
  выполняется `PATCH` поля `stored_file_id`;
- физические файлы больше не удаляются автоматически при удалении материалов,
  разделов, запусков, модулей или при замене файла; удаление выполняется только
  явными эндпоинтами `stored-files` (строгое `DELETE` или каскадное
  `POST /stored-files/{file_id}/deletions`);
- заметки больше не содержат поле `cause`; ссылки заметок на удалённые материалы
  и разделы очищаются с сохранением самих заметок;
- календарный год и семестр запуска имеют строгий канонический формат и должны
  совпадать; несовпадение даёт `422 INVALID_LAUNCH_SEMESTER`;
- копирование запуска принимает `LaunchCopyRequest.material_ids` и выбирает
  материалы на сервере, без клиентского удаления невыбранных копий.

Подробности совместимости и миграции — в разделах 6.6 и 8.

## 2. Базовые соглашения

- **Base URL:** `http://127.0.0.1:8000` для локального Docker Compose;
  фактический порт задаётся `API_PORT`. В контейнере API слушает `8000`.
- **Транспорт:** HTTP/1.1, JSON UTF-8 для обычных запросов и ответов. Единственная
  multipart-загрузка — `POST /stored-files` (одна часть `file`); вход —
  `application/x-www-form-urlencoded`. Создание и изменение материалов — JSON.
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
  (`additionalProperties: false`). Это относится и к закрытым полям заметок:
  `cause` отклоняется `422` и не возвращается в ответах.
- **Коллекции:** обычные эндпоинты списков возвращают JSON-объект, ключи —
  строковые id, значения — объекты. Исключения: `GET
  /stored-files/{file_id}/references` возвращает **массив** ссылок
  (`StoredFileReferenceList`), история ИИ-ретроспектив — массив, а
  `DownloadResponse`, `StoredFileSummary`, `StoredFileReference` и `Token` —
  обычные объекты. Пагинации нет ни у одной коллекции, кроме истории
  ИИ-ретроспектив (`limit`/`offset`).
- **Сортировка:** модули, запуски, заметки и файлы библиотеки — по возрастанию
  `id`; разделы и материалы — по возрастанию `position`, затем `id`; ссылки
  файла — по возрастанию `module_id`, затем `launch_id`, затем `material_id`;
  ИИ-ретроспективы — по убыванию `created_at`, затем `id`.
- **Права:** содержимое модуля принадлежит владельцу модуля и проверяется через
  `modules.owner_id`; чужой модуль/запуск/раздел/материал/заметка неотличимы от
  отсутствующих и дают `404`. Физические файлы проверяются по `uploaded_by_id`;
  изменение/удаление чужого аккаунта даёт `403`. Свой профиль читается только
  через `GET /auth/me`.
- **Пользователи:** каталога пользователей нет. `GET /users` и
  `GET /users/{user_id}` удалены ещё в 2.0.0; профиль читается только через
  `GET /auth/me` и только для владельца токена. `PATCH`/`DELETE
  /users/{user_id}` остаются self-service операциями владельца.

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
`null`, если не заданы; `ErrorContext` — объект с дополнительным контекстом
операции или `null`.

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
(`INVALID_LAUNCH_DATES`, `INVALID_LAUNCH_SEMESTER`,
`RETROSPECTIVE_SAME_LAUNCH`, `RETROSPECTIVE_DIFFERENT_MODULE`) или ошибку
валидации. Клиент обязан различать их по наличию ключей `error`/`detail`.

HTTP-статус `400` также бывает двух видов: бизнес-конверт (`UNSUPPORTED_FILE_TYPE`,
`MATERIAL_NOT_COPYABLE` и другие коды загрузки/копирования) либо транспортная
ошибка `{"detail": "<строка>"}`. Отдельно транспортные ошибки парсинга тела —
например, multipart без boundary или не-UTF-8 байт в JSON-строке — возникают до
бизнес-валидации и возвращаются framework `HTTPException`:
`400 {"detail": "<строка>"}`. Это ни `error`, ни массив `detail[]`; для `400`
клиент должен принимать `detail` как строку и различать ветви по форме ответа.
Для каждой операции с JSON-телом (`requestBody`) в контракте объявлен transport
`400`, а для multipart-загрузки он входит в общий `400`. Синтаксически неверный
JSON (`JSONDecodeError`) — это `422` validation, а не `400`.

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
| `MATERIAL_NOT_COPYABLE` | 400 | В `LaunchCopyRequest.material_ids` выбран материал вида `feedback`. |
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
| `MATERIAL_NOT_FOUND_IN_LAUNCH` | 404 | Материал не принадлежит указанному запуску (в том числе выбранный в `material_ids` материал не принадлежит исходному запуску). |
| `NOTE_NOT_FOUND` | 404 | Заметка не существует или недоступна. |
| `FILE_NOT_FOUND` | 404 | Запись `stored_files` не существует или не принадлежит пользователю. |
| `STORED_OBJECT_NOT_FOUND` | 404 | Объект отсутствует в S3 (HEAD вернул 404). |
| `USER_HAS_CONTENT` | 409 | Удаление пользователя с модулями/файлами (FK RESTRICT). |
| `RELATED_DATA_CHANGED` | 409 | `IntegrityError`/конфликт связей или параллельное изменение при создании, изменении, копировании или каскадном удалении. |
| `MATERIAL_SECTION_HAS_NOTES` | 409 | Материал переносят в другой раздел, а его заметки привязаны к прежнему. |
| `FILE_UNAVAILABLE_FOR_COPY` | 409 | Файл помечен `deletion_pending` или уже недоступен при копировании запуска/материала. |
| `FILE_DELETION_PENDING` | 409 | Файл, ожидающий удаления: скачивание/reindex, привязка или замена `stored_file_id` материала. |
| `FILE_IN_USE` | 409 | Строгое удаление физического файла, на который ссылаются материалы; используйте каскадный эндпоинт. |
| `FILE_DELETION_CONFLICT` | 409 | Файл изменил состояние использования между фазами удаления или конфликт фазы. |
| `RETROSPECTIVE_CONTEXT_CHANGED` | 409 | Запуск/доступ изменились во время генерации отчёта. |
| `INDEX_ALREADY_PROCESSING` | 409 | Повторный reindex файла, который уже обрабатывается. |
| `FILE_TOO_LARGE` | 413 | Файл больше **25 МБ** (26 214 400 байт, включительно), по заявленному `size` или фактическому чтению. |
| `RETROSPECTIVE_CONTEXT_LIMIT` | 413 | Больше 200 заметок/материалов на запуск или JSON-контекст больше 45 000/60 000 символов. |
| `INVALID_LAUNCH_DATES` | 422 | После PATCH `ends_on < starts_on` с учётом существующих дат. |
| `INVALID_LAUNCH_SEMESTER` | 422 | Синтаксически корректные `year` 1000–9999 и `semester` `spring-YYYY`/`autumn-YYYY` не совпадают по году при create, copy или PATCH с учётом сохранённых значений. |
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
| `CONTENT_DELETION_FAILED` | 503 | SQLAlchemy-сбой при удалении модуля, запуска или раздела; операция не считается выполненной, файлы не затрагиваются. |
| `FILE_UPLOAD_FAILED` | 503 | S3 `put_object` не удался; durable-журнал сохраняет намерение/компенсацию. |
| `FILE_JOURNAL_UNAVAILABLE` | 503 | Не удалось создать запись в журнале загрузки/очистки до S3 `put_object`. |
| `MATERIAL_SAVE_FAILED` | 503 | Материал не сохранён в БД; уже загруженный физический файл остаётся в библиотеке. |
| `MATERIAL_DELETION_FAILED` | 503 | SQLAlchemy-сбой удаления материала; операция не считается выполненной. |
| `FILE_STORAGE_NOT_CONFIGURED` | 503 | Bucket файла не совпадает с текущим `S3_BUCKET` или S3 не настроен для удаления; объект не удаляется. |
| `DOWNLOAD_URL_FAILED` | 503 | Ошибка S3 HEAD/presign. |
| `FILE_DELETION_START_FAILED` | 503 | Не удалось сохранить `deletion_pending`; S3 не вызывался. |
| `STORAGE_DELETION_PENDING` | 503 | S3 `delete_object` не удался; запись остаётся `deletion_pending`, повторный запрос завершает очистку. |
| `FILE_RECORD_DELETION_PENDING` | 503 | S3 удалён, но запись БД удалить не удалось; повторный `DELETE` завершает. |
| `AI_NOT_CONFIGURED` | 503 | `AI_ENABLED=false`, пустой ключ или `YANDEX_AI_FOLDER_ID`. |
| `AI_UNAVAILABLE` | 503 | Сетевая ошибка до провайдера. |
| `AI_RATE_LIMIT` | 503 | Провайдер вернул 429 после ретраев. |
| `RETROSPECTIVE_SAVE_FAILED` | 503 | Отчёт сгенерирован, но не сохранён в БД. |
| `AI_TIMEOUT` | 504 | Таймаут запроса к провайдеру (`AI_REQUEST_TIMEOUT_SECONDS`, максимум 120). |

### 4.3 Двухфазное удаление stored file и повторные попытки

Физический файл удаляется только эндпоинтами `stored-files`. Удаление
двухфазное: сначала фиксируется `deletion_pending=true`, затем удаляется объект
S3 и строка БД. Если запрос прерывается на фазе S3 или удаления строки, запись
остаётся `deletion_pending`, а повторный вызов **того же** эндпоинта завершает
очистку:

- `FILE_DELETION_START_FAILED` — маркер не сохранён, S3 не вызывался; можно
  повторить запрос.
- `STORAGE_DELETION_PENDING` — объект S3 ещё не удалён; запись помечена
  `deletion_pending`, повторный `DELETE /stored-files/{id}` (или повтор
  каскадного `POST /stored-files/{id}/deletions`) завершает удаление.
- `FILE_RECORD_DELETION_PENDING` — объект S3 уже удалён, но строка БД осталась;
  повторный запрос удаляет строку. Отсутствие объекта S3 при повторе считается
  успешным завершением после ранее выполненного удаления.
- `FILE_STORAGE_NOT_CONFIGURED` — bucket не совпадает с текущим `S3_BUCKET` или
  S3 не настроен; объект не удаляется.
- `FILE_IN_USE` (только строгое `DELETE`) — файл используется материалами;
  маркер не ставится, S3 не вызывается. Используйте каскадное удаление
  `POST /stored-files/{file_id}/deletions` с `include_referencing_materials: true`.
- `FILE_DELETION_CONFLICT` — гонка/конфликт фазы удаления; состояние остаётся
  согласованным с фазой.
- `RELATED_DATA_CHANGED` (каскадное удаление) — конфликт транзакции до удаления
  объекта; можно повторить после перечитывания состояния.

После успешного удаления повторный запрос возвращает `404 FILE_NOT_FOUND`.
После успешного каскада материалы уже удалены, а заметки сохраняют
`material_id=null`; повтор не должен заново менять заметки или «воскрешать»
материалы. Пока файл `deletion_pending`, он не скачивается, не принимается в
`reindex`, не привязывается к материалу и не копируется.

Удаление модуля, запуска, раздела и материала **не** удаляет физические файлы и
не возвращает коды очистки файлов. Для них возможен только
`503 CONTENT_DELETION_FAILED`/`503 MATERIAL_DELETION_FAILED` (SQLAlchemy-сбой);
операция в этом случае не считается выполненной. Durable-журнал и CLI
обслуживают незавершённые загрузки и повторы явного удаления, а не очистку
файлов после удаления родителей.

## 5. Индекс эндпоинтов

Все защищённые эндпоинты требуют `Authorization: Bearer`. Колонка «Доступ»
уточняет владельца. «Ошибки» перечисляет коды сверх общей пары
`AUTHENTICATION_REQUIRED`/`INVALID_TOKEN` и валидационного `422`; полные
статусы — в `openapi.yaml`. Для операций с JSON-телом дополнительно возможен
`transport 400 {"detail": "<строка>"}` при ошибке парсинга тела; для
multipart-загрузки он указан прямо в колонке.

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
| `DELETE /modules/{module_id}` | владелец | `200 DeleteMessageResponse` | `404 MODULE_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED`; каскадно удаляет запуски, разделы, материалы и заметки; физические файлы остаются в библиотеке. |

### 5.3 Запуски

Поля `year` и `semester` — строгая каноническая пара календарного года и
семестра: `year` — целое 1000–9999, `semester` — `spring-YYYY` или
`autumn-YYYY` в нижнем регистре, суффикс `YYYY` должен совпадать с `year`.
Подробные правила, PATCH-слияние и миграция — в разделе 6.6.

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /modules/{module_id}/launches` | владелец | `201 LaunchResponse` | `404 MODULE_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `422` validation или `INVALID_LAUNCH_SEMESTER`; создаёт пустую форму v1; transport 400 |
| `GET /modules/{module_id}/launches` | владелец | `200 LaunchMap` | `404 MODULE_NOT_FOUND`; по `id`. |
| `GET /launches/{launch_id}` | владелец | `200 LaunchResponse` | `404 LAUNCH_NOT_FOUND`. |
| `PATCH /launches/{launch_id}` | владелец | `200 LaunchResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `422` validation/`INVALID_LAUNCH_DATES`/`INVALID_LAUNCH_SEMESTER`; transport 400 |
| `DELETE /launches/{launch_id}` | владелец | `200 DeleteMessageResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED`; каскадно удаляет разделы, материалы, заметки, форму и рефлексию; физические файлы остаются в библиотеке. |
| `POST /launches/{launch_id}/copy` | владелец | `201 LaunchResponse` | `400 MATERIAL_NOT_COPYABLE` **или** transport `400 {"detail": "<строка>"}`, `404 LAUNCH_NOT_FOUND/MATERIAL_NOT_FOUND_IN_LAUNCH`, `409 FILE_UNAVAILABLE_FOR_COPY/RELATED_DATA_CHANGED`, `422` validation/`INVALID_LAUNCH_SEMESTER`; тело — `LaunchCopyRequest` с необязательным `material_ids`; разделы и форма копируются всегда, заметки и рефлексия — нет; файлы переиспользуются без S3. |
| `GET /launches/{launch_id}/previous-context` | владелец | `200 PreviousLaunchContextResponse` | `404 LAUNCH_NOT_FOUND`; читает `copied_from_launch_id`, не ищет «последний». |

### 5.4 Разделы

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/sections` | владелец | `201 SectionResponse` | `404 LAUNCH_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `GET /launches/{launch_id}/sections` | владелец | `200 SectionMap` | `404 LAUNCH_NOT_FOUND`; по `position`, затем `id`. |
| `GET /sections/{section_id}` | владелец | `200 SectionResponse` | `404 SECTION_NOT_FOUND`. |
| `PATCH /sections/{section_id}` | владелец | `200 SectionResponse` | `404 SECTION_NOT_FOUND`, `409 RELATED_DATA_CHANGED`; transport 400 |
| `DELETE /sections/{section_id}` | владелец | `200 DeleteMessageResponse` | `404 SECTION_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 CONTENT_DELETION_FAILED`; удаляет раздел и его материалы; заметки сохраняются, `section_id`/`material_id` удалённых ссылок очищаются; физические файлы остаются в библиотеке. |

### 5.5 Материалы

Создание материала больше не принимает файл: сначала физический файл
загружается в библиотеку через `POST /stored-files`, затем материал создаётся
JSON-запросом с `stored_file_id`. Старого `PUT /materials/{material_id}/file` нет.
Любой `MaterialResponse` (create/list/get/PATCH/copy) содержит обязательное
вложенное поле `file` (`StoredFileSummary`: `id`, `original_filename`,
`mime_type`, `size_bytes`).

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/materials` | владелец | `201 MaterialResponse` | JSON `MaterialCreateRequest` (`stored_file_id`, `title` обязательны); transport 400, `404 LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/FILE_NOT_FOUND`, `409 FILE_DELETION_PENDING`, `503 MATERIAL_SAVE_FAILED`. Файл не загружается в S3 повторно; индексация только при `AI_ENABLED=true` и наличии material reference. |
| `GET /launches/{launch_id}/materials` | владелец | `200 MaterialMap` | `404 LAUNCH_NOT_FOUND`; по `position`, затем `id`. |
| `GET /materials/{material_id}` | владелец | `200 MaterialResponse` | `404 MATERIAL_NOT_FOUND`. |
| `PATCH /materials/{material_id}` | владелец | `200 MaterialResponse` | JSON `MaterialUpdateRequest`: `title`, `kind`, `position`, `stored_file_id` нельзя обнулить, `description`/`section_id` можно; transport 400, `404 MATERIAL_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/FILE_NOT_FOUND`, `409 MATERIAL_SECTION_HAS_NOTES/RELATED_DATA_CHANGED/FILE_DELETION_PENDING`. Передача `stored_file_id` переключает материал на другой файл библиотеки; прежний файл остаётся в библиотеке. |
| `POST /materials/{material_id}/copy` | владелец | `201 MaterialResponse` | `400 CROSS_MODULE_COPY/SAME_LAUNCH_COPY` или transport 400, `404 MATERIAL_NOT_FOUND/LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_TARGET_LAUNCH`, `409 FILE_UNAVAILABLE_FOR_COPY/RELATED_DATA_CHANGED`; файл переиспользуется; `copied_from_material_id` указывает на источник. |
| `GET /materials/{material_id}/download` | владелец | `200 DownloadResponse` | `404 MATERIAL_NOT_FOUND/FILE_NOT_FOUND/STORED_OBJECT_NOT_FOUND`, `409 FILE_DELETION_PENDING`, `503 FILE_STORAGE_NOT_CONFIGURED/DOWNLOAD_URL_FAILED`; presigned URL на 3600 с. |
| `DELETE /materials/{material_id}` | владелец | `200 DeleteMessageResponse` | `404 MATERIAL_NOT_FOUND`, `409 RELATED_DATA_CHANGED`, `503 MATERIAL_DELETION_FAILED`; заметки сохраняются, их `material_id` очищается, `section_id` остаётся у существующего раздела; физический файл остаётся в библиотеке. |

### 5.6 Заметки

Заметка содержит `title`, `content`, `problem_or_practice`,
`proposed_solution`, `priority` (`low|medium|high`), `status`
(`open|in_progress|done`), необязательные nullable-ссылки `material_id` и
`section_id`. Поле **`cause` удалено в API 3.0.0**: оно отсутствует в
`NoteCreateRequest`, `NoteUpdateRequest` и `NoteResponse`; передача `cause` в
теле запроса отклоняется `422` как неизвестное поле. Удаление материала,
раздела или запуска не удаляет заметки, кроме каскадного удаления заметок
вместе с запуском; ссылки очищаются, как описано в разделе 6.7.

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /launches/{launch_id}/notes` | владелец | `201 NoteResponse` | `400 MATERIAL_SECTION_MISMATCH` или transport 400, `404 LAUNCH_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/MATERIAL_NOT_FOUND_IN_LAUNCH`, `409 RELATED_DATA_CHANGED`. |
| `GET /launches/{launch_id}/notes` | владелец | `200 NoteMap` | `404 LAUNCH_NOT_FOUND`; по `id`. |
| `GET /notes/{note_id}` | владелец | `200 NoteResponse` | `404 NOTE_NOT_FOUND`. |
| `PATCH /notes/{note_id}` | владелец | `200 NoteResponse` | `400 MATERIAL_SECTION_MISMATCH` или transport 400, `404 NOTE_NOT_FOUND/SECTION_NOT_FOUND_IN_LAUNCH/MATERIAL_NOT_FOUND_IN_LAUNCH`, `409 RELATED_DATA_CHANGED`; связи проверяются по итоговому состоянию. |
| `DELETE /notes/{note_id}` | владелец | `200 DeleteMessageResponse` | `404 NOTE_NOT_FOUND`. Материал и раздел не затрагиваются. |

### 5.7 Физические файлы (библиотека stored files)

Физический файл — ресурс библиотеки пользователя. Он создаётся загрузкой
`POST /stored-files` (multipart с единственной частью `file`) и существует
независимо от того, сколько материалов на него ссылаются; `GET /stored-files`
включает и ещё не привязанные файлы. `StoredFileResponse` содержит
обязательный `usage_count` — число **различных запусков**, материалы которых
ссылаются на файл, а также `deletion_pending` и состояние индексации.
Физический файл не удаляется автоматически при удалении материала, раздела,
запуска, модуля или при замене `stored_file_id`.

| Метод и путь | Доступ | Успех | Ошибки и эффекты |
|---|---|---|---|
| `POST /stored-files` | bearer | `201 StoredFileResponse` | multipart `file` (одна часть, MIME части из разрешённого списка, до **25 МБ**); `400` upload-коды (`UNSUPPORTED_FILE_TYPE`, `INVALID_FILENAME`, `FILE_EXTENSION_MISMATCH`, `EMPTY_FILE`, `INVALID_FILE_CONTENT`, `FILENAME_TOO_LONG`) **или** transport 400 при ошибке парсинга multipart; `413 FILE_TOO_LARGE`; `503 FILE_UPLOAD_FAILED/FILE_JOURNAL_UNAVAILABLE`. Ответ — файл библиотеки с `usage_count: 0`, `deletion_pending: false`, `indexing_status: pending`. |
| `GET /stored-files` | bearer | `200 StoredFileMap` | Только файлы текущего пользователя, по возрастанию `id`, включая неиспользуемые; у каждого `usage_count`. |
| `GET /stored-files/{file_id}` | загрузивший | `200 StoredFileResponse` | `404 FILE_NOT_FOUND`; `usage_count` и `deletion_pending`. |
| `DELETE /stored-files/{file_id}` | загрузивший | `200 DeleteMessageResponse` | Строгое удаление: `404 FILE_NOT_FOUND`, `409 FILE_IN_USE/FILE_DELETION_CONFLICT`, `503 FILE_DELETION_START_FAILED/STORAGE_DELETION_PENDING/FILE_RECORD_DELETION_PENDING/FILE_STORAGE_NOT_CONFIGURED`. Используемый файл не удаляется (`409 FILE_IN_USE`); двухфазная очистка и повтор описаны в 4.3. |
| `GET /stored-files/{file_id}/references` | загрузивший | `200 StoredFileReferenceList` | `404 FILE_NOT_FOUND`; возвращает **массив** `{module_id, module_title, launch_id, launch_title, material_id, material_title}` всех ссылающихся материалов по возрастанию `module_id`, `launch_id`, `material_id` (не map). |
| `POST /stored-files/{file_id}/deletions` | загрузивший | `200 DeleteMessageResponse` | Явное каскадное удаление: тело `StoredFileDeletionRequest` должно содержать `include_referencing_materials: true` (иное значение, отсутствие или лишние поля → `422`); `404 FILE_NOT_FOUND`, `409 RELATED_DATA_CHANGED/FILE_DELETION_CONFLICT`, `503` фазовые коды как у строгого `DELETE`. Удаляет файл, объект S3 и все ссылающиеся материалы; заметки сохраняются с `material_id=null` (раздел сохраняется). |
| `GET /stored-files/{file_id}/download` | загрузивший | `200 DownloadResponse` | `404 FILE_NOT_FOUND/STORED_OBJECT_NOT_FOUND`, `409 FILE_DELETION_PENDING`, `503 FILE_STORAGE_NOT_CONFIGURED/DOWNLOAD_URL_FAILED`; URL на 3600 с. |
| `POST /stored-files/{file_id}/reindex` | загрузивший | `202 StoredFileResponse` | `404 FILE_NOT_FOUND`, `409 FILE_DELETION_PENDING/INDEX_ALREADY_PROCESSING`; **только сбрасывает в `pending`**. Worker обработает файл только при `AI_ENABLED=true` и наличии material reference; иначе `pending` останется навсегда. |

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

### 6.3 Файлы, S3, библиотека и индексация

**Загрузка физического файла.** `POST /stored-files` — `multipart/form-data` с
единственной обязательной частью `file`; метаданные материала (`title`,
`description`, `section_id`, `kind`, `position`) в загрузку не входят. Файл
регистрируется как ресурс библиотеки пользователя (`stored_files`) и сразу
виден в `GET /stored-files` и `GET /stored-files/{id}`, даже если ни один
материал на него ещё не ссылается. `usage_count` считается по числу различных
запусков, материалы которых ссылаются на файл.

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

- Размер — до **25 МБ**: максимум **26 214 400 байт включительно**; проверяется
  и заявленный `size`, и фактически прочитанные данные; превышение — `413
  FILE_TOO_LARGE`. Это отдельный лимит загрузки в библиотеку.
- Имя файла: последний сегмент после `/` и `\`, не пустое, не `.`/`..`,
  до 255 символов, без управляющих символов.
- Расширение приводится к нижнему регистру; `jpeg` считается `jpg`; должно
  совпадать с MIME.
- Проверяется сигнатура: PNG/JPEG/PDF; для DOCX/XLSX/PPTX — ZIP-пакет,
  content-types, relationships, отсутствие DTD, лимиты 2000 записей и 50 МиБ
  распакованного объёма, служебный XML до 256 КиБ; TXT/CSV декодируются.
- S3-ключ: `materials/{uuid4_hex}/{filename}`. При успешной загрузке создаётся
  запись `stored_files`; при сбое БД/регистрации срабатывает компенсация по
  durable-журналу. Загрузка не создаёт материал и не требует его.
- Один `stored_file_id` может использоваться несколькими материалами,
  запусками и модулями (копии ссылаются на тот же файл); физическая копия в S3
  не создаётся. При смене `stored_file_id` через `PATCH` прежний файл остаётся
  в библиотеке.

**Материалы и файлы.** Создание материала — JSON `POST
/launches/{launch_id}/materials` с `stored_file_id` и `title` (остальные поля
необязательны). `MaterialCreateRequest` не содержит поля `file`; `PUT
/materials/{material_id}/file` удалён. В `MaterialResponse` поле `file`
обязательно и содержит `{id, original_filename, mime_type, size_bytes}` во всех
ответах create/list/get/PATCH/copy. Замена файла — `PATCH
/materials/{material_id}` с `stored_file_id`: проверяется владение новым
файлом; файл с `deletion_pending` отклоняется `409 FILE_DELETION_PENDING`;
старый файл автоматически не удаляется. Привязка/замена не выполняет S3
операций.

**Ручной жизненный цикл библиотеки.** Физические файлы — самостоятельные
ресурсы пользователя; они **не** удаляются автоматически при удалении
материала, раздела, запуска, модуля или при замене `stored_file_id`. Удаление
объекта S3 и строки `stored_files` происходит только через явные эндпоинты:

- строгое `DELETE /stored-files/{file_id}` удаляет только неиспользуемый файл;
  при наличии ссылок возвращает `409 FILE_IN_USE` и не ставит маркер/не вызывает
  S3;
- каскадное `POST /stored-files/{file_id}/deletions` с
  `{"include_referencing_materials": true}` удаляет файл, объект S3 и все
  ссылающиеся материалы; заметки сохраняются с `material_id=null` (раздел не
  удаляется);
- оба пути двухфазные: `deletion_pending=true` → удаление S3 → удаление строки;
  сбои и повтор описаны в 4.3. Файл с `deletion_pending` не скачивается, не
  принимается в `reindex`, не привязывается к материалу и не копируется.

**Скачивание.** `GET /materials/{material_id}/download` и
`GET /stored-files/{file_id}/download` проверяют владельца и
`deletion_pending`, затем возвращают presigned URL на **3600 секунд**;
bucket должен совпадать с текущим `S3_BUCKET`. `GET
/stored-files/{file_id}/references` возвращает массив всех ссылающихся
материалов с их модулями и запусками (сортировка `module_id`, `launch_id`,
`material_id`) — это исключение из правила ID-keyed map.

**Журнал загрузки и восстановление.** До S3 `put_object` в durable-журнал
(`FILE_CLEANUP_DIR`; в Docker — том `file_cleanup_data`) записывается job с
`bucket`, `storage_key` и состоянием. Если PUT или регистрация в БД не
завершились, job остаётся как незавершённое намерение; повторная обработка
(`FileCleanupService`) различает незавершённую загрузку, осиротевший объект без
строки, зарегистрированный валидный файл (в том числе с нулём ссылок) и
явное `deletion_pending`. Валидный зарегистрированный файл библиотеки не
удаляется только потому, что на него нет ссылок; для известной строки
используйте API `stored-files`. «Осиротевшие»/незавершённые загрузки без
известной строки обрабатываются CLI `docker compose exec api python
app/cleanup_files.py --limit 100` ([README, «Служебная очистка S3»](../README.md#служебная-очистка-s3)).
Если журнал недоступен, загрузка возвращает `503 FILE_JOURNAL_UNAVAILABLE`.

**Worker и лимиты индексации.** Обрабатываются файлы со статусом `pending` или
`processing`, без `deletion_pending`, хотя бы с одним материалом и только при
`AI_ENABLED=true`; иначе файл (в том числе загруженный, но не привязанный)
остаётся `pending` и не захватывается worker-ом. Чтение S3 worker-ом при
индексации — до 5 МиБ (отдельный неизменённый лимит индексации, не лимит
загрузки 25 МБ), размер должен совпадать с `size_bytes`. Извлечение: TXT, CSV,
PDF, DOCX, PPTX, XLSX; PDF до 300 страниц, XLSX до 10 000 строк и 200 столбцов
на лист. До 500 000 символов, до 600 фрагментов; фрагмент до 1000 символов с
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

`POST /launches/{id}/copy` создаёт новый запуск по `LaunchCopyRequest` — это
все поля `LaunchCreateRequest` плюс необязательный `material_ids`.

- Всегда копируются все разделы source (с переназначением разделов) и вся
  форма v1. Заметки и ручная рефлексия не копируются. Физические файлы не
  копируются и не удаляются; `stored_file_id` копий переиспользуются, S3 не
  участвует.
- `material_ids` **не передан (omitted)** — копируются все материалы source,
  кроме `kind=feedback`.
- `material_ids` **передан** — копируются ровно указанные материалы source;
  пустой массив `[]` означает «не копировать ни одного материала» и не
  равнозначен отсутствию поля. Порядок элементов запроса не задаёт порядок
  выдачи копий: итоговая сортировка материалов — по `position`, затем `id`.
  Каждый элемент — положительный целый id, массив уникален; дубликаты, `0`,
  отрицательные и нецелые значения, явный `null` или неизвестные поля дают
  `422` validation без частичных записей.
- Выбор материала вида `feedback` запрещён: даже при валидном остальном наборе
  возвращается `400 MATERIAL_NOT_COPYABLE`, запрос не создаёт частичную копию.
  Неизвестный id или материал другого запуска/владельца в `material_ids` даёт
  `404 MATERIAL_NOT_FOUND_IN_LAUNCH`; чужой/несуществующий source — `404
  LAUNCH_NOT_FOUND`.
- Если выбранный материал ссылается на файл с `deletion_pending`, копирование
  отклоняется `409 FILE_UNAVAILABLE_FOR_COPY`. Невыбранный pending-материал не
  блокирует копирование здорового подмножества или `[]`.
- `copied_from_launch_id` указывает на source; скопированные материалы получают
  `copied_from_material_id` и корректные `stored_file_id`/`file`. Источник,
  его ссылки и хранилище не изменяются.
- Клиент не должен создавать копию с последующим удалением невыбранных строк:
  выбор подмножества выполняется сервером через `material_ids` одной операцией.
  `POST /launches/{id}/copy` не идемпотентен и не имеет idempotency key.

`POST /materials/{id}/copy` копирует один материал в другой запуск того же
модуля (не в тот же самый), опционально в указанный раздел целевого запуска.
Файл переиспользуется; `copied_from_material_id` указывает на source.
Копирование между модулями и в тот же запуск запрещено (`400
CROSS_MODULE_COPY`/`SAME_LAUNCH_COPY`); `deletion_pending`-файл даёт `409
FILE_UNAVAILABLE_FOR_COPY`.

### 6.5 ИИ и RAG

В каноническом контракте провайдер описан как OpenAI-совместимый
(OpenAI-compatible AI provider); текущая реализация использует Yandex AI Studio
без миграции провайдера в API v3.0.0.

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
  Поэтому untrimmed значение в пределах лимита сервер может принять, хотя
  клиентский контракт требует нормализацию. Живая `/docs` может показывать для
  `question` raw `minLength`/`maxLength` из Pydantic; авторитетен канонический
  YAML с нормализованным контрактом.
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

### 6.6 Календарный год, семестр и миграция запусков

- `year` — **календарный** год (не учебный и не выводится из дат), целое в
  диапазоне **1000–9999**. Четырёхзначность обязательна: `999` и `10000`
  отклоняются framework `422 detail[]` с `loc` поля.
- `semester` — строка строго формата `^(spring|autumn)-YYYY$` в нижнем
  регистре: `spring-YYYY` или `autumn-YYYY`, где `YYYY` — четырёхзначный
  календарный год. Варианты с заглавными буквами, локалью, старыми значениями
  (`Весна`/`Осень`/`Не указан`), другим разделителем, пробелами, неверной
  шириной суффикса, `null` или нестроковым значением отклоняются `422
  detail[]` с `loc` поля.
- Синтаксически валидные `year` и `semester`, не совпадающие по году, дают
  бизнес-ошибку **`422 INVALID_LAUNCH_SEMESTER`** (конверт `error`): при
  создании, при копировании (поля создания `LaunchCopyRequest`) и при `PATCH`
  с учётом сохранённой пары. Например, `PATCH {year: новый}` без
  согласованного `semester` или `PATCH {semester: "...-новый"}` без `year`
  отклоняются; смена только сезона в том же году (`spring-2026` →
  `autumn-2026`) допустима, одновременная смена года и семестра — тоже.
  `title`-only или пустой `PATCH` сохраняют прежнюю пару.
- Даты `starts_on`/`ends_on` проверяются отдельно (`ends_on >= starts_on`,
  `422 INVALID_LAUNCH_DATES`) и не переопределяют календарный год семестра;
  межгодовые даты у `autumn-YYYY` допустимы.
- При ошибке валидации/семестра не создаются частичные запуски, разделы или
  материалы; каноническая пара видна в list/detail и копиях.

**Политика миграции v3 (fail-fast).** Обновление существующей БД до v3 не
угадывает и не нормализует старые значения. Если среди запусков есть
неканонический/невалидный `semester` (например, свободный текст или
`summer-2026`), `year` вне 1000–9999 или несовпадение года и суффикса, миграция
(и запуск API, применяющий её) завершается ошибкой **до частичных изменений**:
транзакция откатывается, схема/данные/ключи S3 остаются прежними, а сообщение
перечисляет ID проблемных запусков, чтобы оператор исправил строки явными
значениями и повторил миграцию. Автоматический выбор сезона или года по датам
недопустим. Пустая БД проходит обычную начальную миграцию.

### 6.7 Заметки, ссылки и каскадное удаление

- Ссылки заметки `material_id` и `section_id` необязательны и nullable; если
  заданы, они должны принадлежать тому же запуску, а при одновременном указании
  материал должен находиться в указанном разделе (`400
  MATERIAL_SECTION_MISMATCH`). В `PATCH` отсутствующее поле не меняется,
  явный `null` очищает ссылку; проверка идёт по итоговому состоянию.
- `cause` в заметках отсутствует (удалено в 3.0.0): в create/update это
  неизвестное поле (`422`), в response его нет. Текстовые поля заметки:
  `problem_or_practice`, `proposed_solution`.
- **Удаление материала** сохраняет его заметки. У заметок, ссылавшихся на
  материал, `material_id` становится `null`; `section_id` сохраняется, если
  раздел всё ещё существует. Заметка без раздела остаётся с обоими `null`.
- **Удаление раздела** удаляет раздел и его материалы, но сохраняет заметки:
  у заметок, ссылавшихся на удалённый раздел, очищается `section_id`; у заметок
  удалённых материалов очищается `material_id`; остальные поля (заголовок,
  текст, автор, приоритет, статус, запуск) сохраняются. Несвязанные заметки не
  затрагиваются.
- **Каскадное удаление stored file** (`POST /stored-files/{id}/deletions`)
  удаляет ссылающиеся материалы, но сохраняет заметки с очищенным
  `material_id`; `section_id` остаётся у существующего раздела.
- **Удаление запуска** каскадно удаляет его заметки, форму, рефлексию, разделы
  и материалы (физические файлы остаются в библиотеке). **Удаление модуля**
  каскадно удаляет запуски и их содержимое, включая заметки. Ограничения
  целостности не допускают перенос ссылки заметки на материал/раздел другого
  запуска.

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
5. «Ещё действия» → `PATCH /modules/{id}` или `DELETE /modules/{id}`; удаление
   каскадно удаляет содержимое модуля, но **не** удаляет физические файлы
   библиотеки (`DELETE /stored-files/{id}` клиент не вызывает).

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
6. «Создать запуск» → `POST /modules/{id}/launches`; обязательны `title`,
   каноническая пара `year`/`semester` (см. 7.5 и 6.6), `status` по умолчанию
   `draft`.
7. Переключатель «Таблица/Карточки» — только представление, API один.

### 7.4 Экраны 05/06 — меню запуска

1. «Редактировать» → `PATCH /launches/{id}` (в макете экрана формы нет;
   требуется отдельная форма). При изменении года/семестра отправляйте
   согласованную пару; несовпадение даёт `422 INVALID_LAUNCH_SEMESTER`.
2. «Скопировать запуск» → экран 07.
3. «Удалить запуск» → `DELETE /launches/{id}`; подтверждение объясняет, что
   удаляются запуск, разделы, материалы и заметки, но физические файлы
   остаются в библиотеке. При `503 CONTENT_DELETION_FAILED` запуск не удалён —
   можно повторить исходный `DELETE`. Кодов очистки файлов (`FILE_CLEANUP_FAILED`
   и т.п.) в v3 нет; клиент не вызывает `DELETE /stored-files` после удаления
   запуска.

### 7.5 Экран 07 — копирование: основные сведения

1. Источник: `GET /launches/{source_id}`; при необходимости также
   `GET /launches/{source_id}/design` и `GET /launches/{source_id}/notes`.
2. Поля формы → тело `LaunchCopyRequest` для будущего
   `POST /launches/{source_id}/copy`:
   - «Название запуска» → `title` (1–255, обязателен);
   - «Семестр» → `semester` строго `spring-YYYY`/`autumn-YYYY` (обязателен);
   - «Год» → `year` (1000–9999, обязателен; календарный год, совпадающий с
     суффиксом `semester`, не учебный год и не выводится из дат);
   - «Дата начала/окончания» → `starts_on`/`ends_on` (`YYYY-MM-DD`);
   - «Статус» → `status` (`draft|active|completed`; «В процессе» → `active`);
   - «Участники» → `participant_count` (0–2147483647, строго целое);
   - «Описание запуска» → `description`;
   - «Что изменилось» → `changes_summary`;
   - «Причина изменений» → `changes_reason`.
3. Пара `year`/`semester` должна быть согласованной; при несовпадении сервер
   вернёт `422 INVALID_LAUNCH_SEMESTER` (бизнес-конверт), а при нарушении
   формата/диапазона — `422 detail[]`. Не подставляйте год из дат вопреки
   суффиксу семестра.
4. **Не отправляйте `POST /launches/{source_id}/copy` на этом экране.**
   Сохраните введённые значения в состоянии клиента (черновик формы) и
   перейдите на экран 08. Выбор материалов (`material_ids`) передаётся в
   единственном запросе копирования на экране 08.
5. При переключении вкладок сохраняйте значения полей. После успешного
   создания копии повторно использовать эти значения нельзя: `POST` создаёт
   новую запись.

### 7.6 Экран 08 — копирование: материалы

1. `GET /launches/{source_id}/materials` → список с `id`, `title`,
   `stored_file_id`, `file` (`id`, `original_filename`, `mime_type`,
   `size_bytes`), `kind`.
2. **Политика выбора: выбирать можно только материалы с `kind != "feedback"`.**
   `feedback` отключён в UI; если его всё же передать в `material_ids`, сервер
   вернёт `400 MATERIAL_NOT_COPYABLE`, а не проигнорирует молча. Если
   `material_ids` не передан, сервер копирует все материалы source, кроме
   `feedback`. Явный пустой массив `[]` копирует ноль материалов. Дубликаты,
   `0`, отрицательные и нецелые значения — `422`.
3. Сохраняйте состояние формы с экрана 07 и выбранные материалы при переходе
   между вкладками.
4. По кнопке «Создать копию» выполните одну клиентскую последовательность:
   1. `POST /launches/{source_id}/copy` с полным `LaunchCopyRequest` из 7.5 и
      выбранным `material_ids` (массив выбранных id; `[]`, если не выбрано ни
      одного; не передавайте поле, только если нужно явно запросить «все
      не-feedback»). Из ответа `201` возьмите `new_id`.
   2. Сервер уже создаёт целевые разделы и форму (с переназначением разделов),
      копирует выбранные материалы с `copied_from_material_id` и
      переиспользует `stored_file_id` без S3. **Не выполняйте** клиентское
      удаление невыбранных материалов и не копируйте `feedback` отдельными
      `POST /materials/{id}/copy`.
   3. Для отображения успеха можно выполнить **read-only** `GET
      /launches/{new_id}/materials` и сверить итоговый набор с выбранными id
      источника. Никаких `DELETE /materials/*` и `DELETE /stored-files/*` в
      сценарии копирования нет.
5. **Состояние и восстановление после сбоя.** Оставайтесь на экране 08 и не
   показывайте успех, пока чтение/сверка не завершены.
   - После `201` сразу сохраните `new_id` и состояние попытки (`source_id`,
     тело, выбранные id) в durable client state. При ошибке последующего
     чтения **не вызывайте** `POST /launches/{source_id}/copy` повторно: это
     создаст второй запуск. Продолжайте с сохранённым `new_id`, выполняя только
     read-only `GET /launches/{new_id}/materials`.
   - Если чтение вернуло неполный/неожиданный набор или ошибку, покажите
     безопасное состояние и дайте повторить чтение; не «исправляйте» набор
     удалениями.
   - `POST /launches/{id}/copy` и `POST /materials/{id}/copy` не имеют
     idempotency key и не дедуплицируют. Если `POST /launches/{id}/copy`
     завершился таймаутом/сетевым сбоем без ответа, перейдите в состояние
     `create_uncertain`: сохраните `source_id`, тело, время начала попытки и
     известные id.
   - Перечитайте `GET /modules/{module_id}/launches`. Запуски с
     `copied_from_launch_id == source_id` и совпадающими полями (включая
     `created_at` после начала попытки) — **только подсказки, не
     доказательство**: подойдёт и старый запуск, и параллельная попытка.
     Не выбирайте кандидата автоматически. Покажите кандидата пользователю;
     только после явного подтверждения используйте его `id` и продолжайте
     известный-ID сценарий. Если кандидатов несколько или подтверждения нет —
     ручная сверка, никаких удалений.
   - **Пустой результат чтения не разрешает автоматический повтор.**
     Первый POST мог ещё не закоммититься; повтор может создать дубль.
     Подождите/повторите чтение и выполняйте новый POST только после явного
     подтверждения пользователя, что запуск не создан. Idempotency key у API
     нет.
   - Ошибки выбора `400 MATERIAL_NOT_COPYABLE` и `404
     MATERIAL_NOT_FOUND_IN_LAUNCH` — это обычные бизнес-ошибки устаревшего
     выбора, не транспортная неопределённость: не переходите к
     `create_uncertain`, предложите обновить список источника и выбрать
     заново. `409 FILE_UNAVAILABLE_FOR_COPY` на выбранном материале также
     требует перечитать состояние источника/выбора; не удаляйте файл в обход.
   - Для испорченного/частично прочитанного ответа `201` считайте создание
     неоднозначным и выполните read-only сверку выше; не запускайте
     деструктивные «починки».
6. Разделы и форма уже скопированы эндпоинтом копирования запуска; отдельно их
   копировать не нужно. Заметки и ручная рефлексия копированием запуска **не**
   переносятся: их нужно создавать или заполнять отдельно.

### 7.7 Экран 09 — копия создана

- Показывайте экран только после успешного read-only чтения/сверки из 7.6.
- API-вызова нет: показать toast и обновить
  `GET /modules/{module_id}/launches` (и счётчики, если они используются).
- При рекомендованном сценарии копирования запуска новая запись содержит
  `copied_from_launch_id = source_id`, поэтому работают подпись «Из …» и
  `GET /launches/{new_id}/previous-context`.
- Если создание было неоднозначным, не показывайте экран 09, пока пользователь
  явно не подтвердит `new_id`.
- Не обещайте `copied_from_launch_id` для других способов создания запуска.

### 7.8 Сводная таблица расхождений

| Ожидание макета | Фактический контракт | Решение клиента |
|---|---|---|
| Вход по имени **или email** | `POST /auth/login` ищет только `username` | Изменить подпись на «Имя пользователя» или явно указать ограничение; API не менять. |
| «Запуски: N» на карточке модуля | В `ModuleResponse` счётчика нет | `GET /modules/{id}/launches` на модуль (N+1) или скрыть счётчик. |
| «Материалы: N», «Заметки: N» на карточке запуска | В `LaunchResponse` счётчиков нет | `GET /launches/{id}/materials` и `/notes` на запуск (2N) или скрыть бейджи. |
| Статус «В процессе» | Enum: `draft`, `active`, `completed` | Маппинг `active` ↔ «В процессе»; `in-progress` не отправлять. |
| Поле «Год» отсутствует в форме копирования | `LaunchCreateRequest`/`LaunchCopyRequest` требуют `year` 1000–9999 и канонический `semester` `spring-YYYY`/`autumn-YYYY` с совпадающим годом | Добавить/показать каноническую пару; не выводить год из дат вопреки суффиксу; при несовпадении сервер вернёт `422 INVALID_LAUNCH_SEMESTER`. |
| Выбор 3 из 4 материалов при копировании | `POST /launches/{id}/copy` принимает `material_ids` и выбирает материалы на сервере; `feedback` выбрать нельзя (`400 MATERIAL_NOT_COPYABLE`) | Отключить `feedback`; отправить один POST с выбранным `material_ids` (`[]` — ни одного); не удалять невыбранные копии и не использовать create launch + поштучный copy. |
| Один формат ошибок | Три формы: `error`, `detail[]` (422/валидация), `detail` строкой (транспортный 400); `400`/`422` могут быть и бизнес-конвертом | Парсить все три; для `422` различать по ключу, для `400` принимать `detail` как строку либо `error` как бизнес-код. |
| Списки с пагинацией | Почти все коллекции — объекты `id → объект`; `stored-files/{id}/references` — массив | Загружать целиком; ссылки файла читать как массив; пагинация только у истории ИИ-ретроспектив. |
| Новые запуски сверху | API отдаёт запуски по возрастанию `id` | Сортировать на клиенте по убыванию `id`. |
| Ссылка «Зарегистрироваться» ведёт на `#` | `POST /auth/register` есть, экрана нет | Добавить экран регистрации и вызвать endpoint. |
| Вкладки «Паспорт / Образовательный замысел / Проект» | Форма хранится одним JSONB-документом; `PUT` заменяет целиком | Редактировать вкладки в одном локальном документе и отправлять весь `data`; копирование запуска переносит форму целиком. |
| После удаления родителя файлы очищаются | В v3 физические файлы не удаляются автоматически при удалении материала/раздела/запуска/модуля или замене файла | Не вызывать `DELETE /stored-files` после удаления родителя; файл остаётся в библиотеке и удаляется только явным строгим/каскадным эндпоинтом. |
| Повтор «Создать копию» после сбоя | `POST /launches/{id}/copy` не идемпотентен | Сохранить `new_id`; кандидаты по `copied_from_launch_id` — только подсказки, требуют подтверждения; пустой read не разрешает auto-retry. Не удалять материалы на неподтверждённом кандидате. |

### 7.9 Чего в макете нет

Разделы и CRUD материалов (кроме копирования), заметки, ручная рефлексия,
редактор формы (паспорт/образовательный замысел/проект), RAG-чат,
ИИ-ретроспективы и скачивание файлов. Для них API уже есть; экраны нужно
добавить отдельно. Экран библиотеки физических файлов также не входит в макет:
файлы доступны через `GET/POST /stored-files`, `references` и явное удаление.

### 7.10 Обязанности клиента

- Хранить JWT и добавлять `Authorization: Bearer`; при `401` очищать токен и
  возвращать на экран входа. Токен — в памяти и `sessionStorage` вкладки (не в
  `localStorage` и не в cookie); восстановление сессии после перезагрузки —
  только через `GET /auth/me`. Подробности — § 3.5.
- Читать свой профиль только через `GET /auth/me`: каталога пользователей нет,
  `GET /users` и `GET /users/{id}` не обслуживаются.
- Разбирать **три** формы ошибок: `error.ErrorCode/ErrorMessage`,
  `detail[]` (валидация) и `detail` строкой (транспортный 400). Помнить, что
  `400`/`422` могут нести бизнес-конверт (`MATERIAL_NOT_COPYABLE`,
  `INVALID_LAUNCH_SEMESTER` и др.); для `422` показывать ошибки по `loc`.
- Для `question` в `/ai/ask` отправлять уже обрезанную строку 1–2000 без
  пробелов по краям; сервер дополнительно делает `strip`.
- Отправлять JSON с `Content-Type: application/json`; загрузку физического
  файла выполнять `FormData` на `POST /stored-files` с одной частью `file`, не
  задавая `Content-Type` всего multipart вручную. `Content-Type` части `file`
  должен быть одним из разрешённых MIME. Материал создаётся/меняется JSON;
  `PUT /materials/{id}/file` не используется.
- Загрузка в библиотеку — до **25 МБ** (26 214 400 байт включительно); при
  `413 FILE_TOO_LARGE` показывать сообщение про 25 МБ и давать выбор другого
  файла. Файл без материала остаётся в библиотеке и виден в `GET
  /stored-files` с `usage_count`.
- Использовать `file` (`StoredFileSummary`) из `MaterialResponse` для
  отображения имени/размера/типа без дополнительного запроса; `usage_count` —
  число различных запусков; `references` — массив, а не map.
- Заметки не содержат `cause`; при создании/редактировании отправляйте только
  `title`, `content`, `problem_or_practice`, `proposed_solution`, `priority`,
  `status`, `material_id`, `section_id` (nullable-ссылки можно очистить явным
  `null`). После удаления материала/раздела перечитывайте заметки: сервер
  сохраняет их с очищенными ссылками.
- Отправлять канонические `year`/`semester` для запусков и копий; не выводить
  год из дат и не нормализовать молча старые значения. При `422
  INVALID_LAUNCH_SEMESTER` исправлять пару.
- Для копирования использовать `material_ids`: omitted — все не-feedback, `[]`
  — ни одного, массив — ровно выбранные; не удалять невыбранные материалы.
- Скачивание: запросить `GET .../download` и перейти по presigned `url`
  (ссылка живёт 3600 с, её нельзя кэшировать надолго).
- Учитывать отсутствие пагинации и сортировку; сортировать запуски на клиенте,
  если нужен порядок «новые сверху».
- Не полагаться на счётчики в `ModuleResponse`/`LaunchResponse`: их нет.
- Не выполнять очистку файлов после удаления родителя/материала или замены
  файла. Явное удаление stored file: строгое `DELETE` (при ссылках `409
  FILE_IN_USE`) или каскадное `POST .../deletions` с
  `include_referencing_materials: true`. При фазовых `503` повторять тот же
  запрос; при `503 CONTENT_DELETION_FAILED`/`MATERIAL_DELETION_FAILED`
  повторять родительскую операцию.
- `CORS_ORIGINS` — JSON-массив origins; `allow_credentials=false`; разрешены
  заголовки `Content-Type`, `Authorization`.

## 8. Совместимость и версионирование

- Контракт версии **`3.0.0`**, канонический файл — OpenAPI **3.1.0**. Пути не
  версионированы (`/v1` в URL нет) и новый префикс под 3.0.0 не вводился.
- **Ломающие изменения 3.0.0 относительно 2.0.0:**
  - добавлены `POST /stored-files` (multipart-загрузка физического файла),
    `GET /stored-files/{file_id}/references` (массив) и
    `POST /stored-files/{file_id}/deletions` (явное каскадное удаление);
  - `POST /launches/{launch_id}/materials` принимает JSON `MaterialCreateRequest`
    с `stored_file_id` вместо multipart; `PATCH /materials/{material_id}`
    принимает `stored_file_id`; `MaterialResponse` обязательно содержит
    `file` (`StoredFileSummary`); `StoredFileResponse` обязательно содержит
    `usage_count`; `PUT /materials/{material_id}/file` удалён;
  - удалено автоматическое удаление физических файлов при удалении материала,
    раздела, запуска, модуля и при замене файла; строгое `DELETE
    /stored-files/{id}` при использовании даёт `409 FILE_IN_USE`, а старые коды
    частичной очистки (`FILE_CLEANUP_FAILED`, `DELETED_MATERIAL_CLEANUP_FAILED`,
    `REPLACED_FILE_CLEANUP_FAILED`, `MATERIAL_FILE_REPLACEMENT_FAILED`,
    `UNUSED_FILE_DELETION_FAILED`) удалены;
  - из заметок удалено поле `cause` (закрытые схемы теперь отклоняют его);
  - год запуска ограничен 1000–9999, `semester` имеет канонический формат
    `spring-YYYY`/`autumn-YYYY` и должен совпадать с `year`; несовпадение даёт
    `422 INVALID_LAUNCH_SEMESTER`; миграция v3 проверяет legacy-строки
    fail-fast, перечисляет ID проблемных запусков и не угадывает значения (см.
    6.6) — оператор исправляет их явно и повторяет миграцию;
  - `POST /launches/{launch_id}/copy` принимает `LaunchCopyRequest` с
    необязательным `material_ids`; `feedback` в выборе запрещён (`400
    MATERIAL_NOT_COPYABLE`), неизвестный/чужой id — `404
    MATERIAL_NOT_FOUND_IN_LAUNCH`, pending-выбранный — `409
    FILE_UNAVAILABLE_FOR_COPY`; клиентское удаление невыбранных копий больше не
    является частью контракта.
- **Сохранено из 2.0.0:** каталог пользователей (`GET /users`,
  `GET /users/{user_id}`) отсутствует; профиль читается через `GET /auth/me`.
  Ломающее изменение 2.0.0 остаётся в силе.
- **Заморожено:** после 3.0.0 существующие пути и методы, имена и типы полей,
  коды ошибок, статусы, правила владения, порядок выдачи, семантика
  копирования и удаления. Изменения поведения требуют новой версии контракта.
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
  ошибок/статусов, изменение семантики `PATCH`/`PUT`/копирования/удаления, а
  также добавление поля ответа без обновления контракта для strict-клиентов.
  Любое ломающее изменение требует новой мажорной версии контракта.
- Живой `/openapi.json` — проекция FastAPI (тоже 3.1.0), а не замена
  `docs/openapi.yaml`. Его `info.version` синхронизирована с контрактом
  (`3.0.0`), а `info.description` содержит формулировку провайдера
  `OpenAI-compatible`/`OpenAI-совместимый`; для строгой проверки используйте
  YAML, для Swagger UI — `/docs`.

## 9. Проверка контракта

- Канонический YAML — источник истины для схем и ограничений; код и тесты
  приводятся к нему, а не наоборот.
- Синтаксис YAML (парсинг закреплённым `PyYAML==6.0.4` из
  `requirements.txt`):
  `nix develop .#backend --no-update-lock-file --command .venv/bin/python -c
  "import pathlib, yaml; yaml.safe_load(pathlib.Path('docs/openapi.yaml').read_text(encoding='utf-8'))"`.
- Валидность OpenAPI 3.1.0 и разрешимость `$ref` (закреплённый
  `openapi-spec-validator==0.8.5` из того же окружения):
  `nix develop --no-update-lock-file --command .venv/bin/openapi-spec-validator --schema 3.1 --validation-errors all docs/openapi.yaml`.
- Кодогенерация обоих артефактов (`app/contract_models/models.py` и
  `frontend/src/redux/api/kmsApi.generated.ts`) из `docs/openapi.yaml`:
  `nix develop --no-update-lock-file --command just gen`; повторный запуск
  детерминирован и оставляет файлы побайтно идентичными.
- Соответствие канонического YAML и живой проекции, инвентарь **50 операций в
  29 path items**, 11 тегов, 3.1.0, info `3.0.0`, security-схема, коды ошибок и
  наблюдательная проверка описаны в
  `tests/test_api_cross_cutting.py`, `tests/test_openapi_contract_validation.py`
  и `tests/test_contract_models.py` (`just be-test` / `be-test-contract`).
- При изменении поведения сначала обновляйте `openapi.yaml` и этот файл, затем
  код и тесты; иначе контракт и реализация разойдутся.
