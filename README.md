# KMS — Knowledge Management System

**KMS** — backend-система управления знаниями для преподавателей: образовательные модули, их повторные запуски, материалы, заметки и рефлексии. Проект помогает сохранять учебные наработки между семестрами и повторно использовать их без дублирования файлов.

API построен на **FastAPI**, данные хранятся в **PostgreSQL**, файлы — в **S3-совместимом объектном хранилище**. В `main` также реализованы индексация документов, поиск по фрагментам и генерация ответов/ретроспектив через **Yandex AI Studio**.

> **Статус:** учебный MVP. ИИ-функции уже влиты в `main` (PR #14). Наличие исходного кода и тестов не заменяет проверку фактического развёртывания с настроенными PostgreSQL, S3 и Yandex AI Studio. Контракт API: [`docs/openapi.yaml`](docs/openapi.yaml) и [`docs/api-contract.md`](docs/api-contract.md).

## Возможности

- **Пользователи:** регистрация, вход, JWT-аутентификация, чтение своего профиля (`GET /auth/me`) и операции с аккаунтом владельца. Каталога пользователей нет.
- **Модули:** создание, просмотр, изменение и удаление собственных образовательных модулей.
- **Запуски модулей:** календарный год (1000–9999), канонический семестр (`spring-YYYY`/`autumn-YYYY`), статус, даты, количество участников, описание изменений; копирование предыдущего запуска с выбором материалов через `material_ids`.
- **Проектирование запуска:** структурированная форма (JSONB) с возможностью сохранения черновика.
- **Разделы и материалы:** организация материалов по разделам, порядок отображения, загрузка физического файла в библиотеку, JSON-создание материала с `stored_file_id`, замена файла через `PATCH`, скачивание и копирование. Старый `PUT /materials/{id}/file` удалён.
- **S3-хранилище:** физические файлы (`stored_files`) — самостоятельная библиотека пользователя с `usage_count` (число различных запусков) и массивом `references`; копии материалов могут ссылаться на один и тот же файл. Файлы не удаляются автоматически при удалении материала/раздела/запуска/модуля или замене `stored_file_id`: строгое `DELETE /stored-files/{id}` удаляет только неиспользуемый файл (`409 FILE_IN_USE` при ссылках), каскадное `POST /stored-files/{id}/deletions` с `include_referencing_materials: true` удаляет файл и ссылающиеся материалы. Очистка двухфазная, с durable-журналом для незавершённых загрузок и повторов.
- **Заметки:** свободный текст, структурированные поля, приоритеты и статусы. Поле `cause` отсутствует; при удалении материалов/разделов заметки сохраняются с очищенными ссылками.
- **Ручная рефлексия:** результаты проведения запуска, проблемы и решения для следующих итераций.
- **ИИ-функции:** фоновая индексация документов, поиск релевантных фрагментов, ответы с указанием источников, генерация и сохранение ИИ-ретроспектив, в том числе сравнение запусков одного модуля.

## Технологии

| Компонент | Технология |
|---|---|
| HTTP API и Swagger/OpenAPI | Python, FastAPI, Pydantic |
| Работа с БД | SQLAlchemy, PostgreSQL 18, Alembic |
| Поиск по векторам | pgvector |
| Хранение файлов | S3 API (например, Yandex Object Storage) |
| Аутентификация | JWT, Argon2 для паролей |
| ИИ | Yandex AI Studio: DeepSeek V4.1 Flash, Text Embeddings v2 |
| Фоновая обработка | Отдельный Python worker |
| Инфраструктура | Docker, Docker Compose |
| Проверки | unittest, GitHub Actions |

## Архитектура

```text
Swagger / другой HTTP-клиент
              |
              v
      FastAPI + Pydantic
              |
        Depends / JWT
              |
              v
           Services
              |
              v
         Repositories
              |
              v
     SQLAlchemy / PostgreSQL

Материалы ----> S3-совместимое хранилище

AI worker ---> извлечение текста ---> embeddings ---> pgvector
RAG API -----> поиск с проверкой доступа ---> Yandex AI Studio
```

Слои разделяют обязанности: **API** принимает и валидирует запросы, **Service** управляет сценариями и бизнес-правилами, **Repository** выполняет операции с данными. Доступ к модулям и их содержимому ограничен владельцем: одного действительного JWT недостаточно для чтения чужих объектов.

Основные сущности: `users`, `modules`, `launches`, `run_sections`, `materials`, `stored_files`, `notes`, `launch_designs`, `launch_reflections`, `document_chunks`, `ai_retrospectives`.

> В коде физическая таблица запусков называется `launches` (не `module_runs`). Для связи с запуском используется `launch_id`. Для описания фактической БД ориентируйтесь на миграции Alembic, а не на устаревшие версии ERD.

## Быстрый запуск через Docker Compose

### 1. Подготовить конфигурацию

```bash
git clone https://github.com/a-shorokhov/knowledge-management-system.git
cd knowledge-management-system
cp .env.example .env
```

Откройте `.env` и заполните минимум:

```dotenv
DB_USER=kms
DB_PASSWORD=replace_with_strong_password
DB_NAME=kms
SECRET_KEY=replace_with_long_random_secret_at_least_32_chars

S3_ENDPOINT=https://storage.yandexcloud.net
S3_ACCESS_KEY=your_s3_access_key
S3_SECRET_KEY=your_s3_secret_key
S3_BUCKET=your_bucket_name
S3_REGION=ru-central1

API_PORT=8000
CORS_ORIGINS=[]
```

`SECRET_KEY` можно сгенерировать командой:

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

**Не добавляйте настоящий `.env`, API-ключи, пароли и токены в Git.** `.env.example` содержит только образцы переменных.

### 2. Включить ИИ при необходимости

В `.env`:

```dotenv
AI_ENABLED=true
AI_PROVIDER=yandex
YANDEX_AI_FOLDER_ID=your_folder_id
YANDEX_AI_API_KEY=your_yandex_ai_studio_api_key
AI_LLM_MODEL=deepseek-v4.1-flash
AI_EMBED_DOC_MODEL=text-embeddings-v2-doc/latest
AI_EMBED_QUERY_MODEL=text-embeddings-v2-query/latest
AI_EMBED_DIM=256
AI_TOP_K=5
AI_REQUEST_TIMEOUT_SECONDS=120
```

Для Yandex AI Studio используется **отдельный ключ**, не S3-ключ. При `AI_ENABLED=false` основная часть KMS может работать без вызовов ИИ-провайдера; ИИ-запросы требуют корректной конфигурации.

`AI_PROVIDER=yandex` — значение по умолчанию для production. Для автотестов и одноразового E2E-стенда доступен детерминированный `AI_PROVIDER=mock`: он не обращается к сети и не требует ключей `YANDEX_AI_*`, но, как и остальные провайдеры, требует `AI_ENABLED=true`. В production режим `mock` не используется.

### 3. Запустить

```bash
docker compose up -d --build
```

API при запуске применяет миграции Alembic. Compose поднимает `api`, PostgreSQL с pgvector и `worker` для фоновой индексации.

- **Swagger UI:** <http://localhost:8000/docs>
- **OpenAPI JSON:** <http://localhost:8000/openapi.json>
- **ReDoc:** <http://localhost:8000/redoc>

Если переопределён `API_PORT`, используйте соответствующий порт. По умолчанию API доступен только на `127.0.0.1` хоста; для удалённого стенда требуется отдельная настройка доступа и сети.

Проверить состояние контейнеров и логи:

```bash
docker compose ps
docker compose logs -f api
docker compose logs -f worker
```

Остановить контейнеры, **сохранив данные в томах**:

```bash
docker compose down
```

Не используйте `docker compose down -v`, если требуется сохранить базу данных.

## Работа через Swagger

1. Откройте `/docs`.
2. Выполните `POST /auth/register`, затем `POST /auth/login`.
3. Авторизуйтесь через **Authorize** с полученным Bearer JWT.
4. Создайте модуль через `POST /modules` и проверьте его через `GET /modules`.
5. Создайте запуск через `POST /modules/{module_id}/launches`.
6. Добавьте раздел, загрузите физический файл в библиотеку через `POST /stored-files` (`multipart/form-data`, одна часть `file`, до 25 МБ), затем создайте материал JSON-запросом с `stored_file_id` (`POST /launches/{launch_id}/materials`), либо создайте заметку.
7. Проверьте копирование запуска с выбором `material_ids` и повторное использование `stored_file_id`; `PATCH /materials/{id}` с `stored_file_id` заменяет файл.
8. При настроенной ИИ-интеграции дождитесь индексации документа и попробуйте `POST /ai/ask`.

Данные запроса для `POST /modules`:

```json
{
  "title": "Основы Python",
  "description": "Введение в программирование"
}
```

`owner_id` вводить не нужно: backend получает владельца из проверенного JWT. Лишние поля отклоняются Pydantic.

### Контракт API

Канонический контракт — [`docs/openapi.yaml`](docs/openapi.yaml), **OpenAPI 3.1.0** с диалектом JSON Schema 2020-12. Человекочитаемое описание, правила доступа, коды ошибок и обязанности клиента — [`docs/api-contract.md`](docs/api-contract.md). Группы эндпоинтов: `users`, `modules`, `launches`, `sections`, `materials`, `notes`, `stored-files`, `launch-designs`, `launch-reflections`, `ai`, `ai-retrospectives`; всего **50 операций в 29 path items** и 11 тегов.

Физический файл загружается отдельно в библиотеку (`POST /stored-files`, multipart с одной частью `file`, до 25 МБ), материал создаётся JSON с `stored_file_id`, а замена файла выполняется `PATCH /materials/{id}` (отдельного `PUT /materials/{id}/file` нет). Файлы не удаляются автоматически при удалении родителей/материалов или замене; добавлены `references` и явное строгое/каскадное удаление. В заметках нет поля `cause`; год и семестр запуска строгие (`spring-YYYY`/`autumn-YYYY`, 1000–9999, несовпадение — `422 INVALID_LAUNCH_SEMESTER`), а копирование запуска принимает `LaunchCopyRequest.material_ids`. В контракте ИИ-провайдер описан как OpenAI-совместимый (OpenAI-compatible AI provider); production-адаптер использует Yandex AI Studio, а `AI_PROVIDER=mock` — детерминированный адаптер только для тестов и E2E, не замена production-провайдера. Каталоговые чтения пользователей удалены.

`/docs`, `/redoc` и `/openapi.json` — живая проекция FastAPI. Она тоже 3.1.0, но не является входом кодогенерации или строгой валидации: для генерации и проверки используйте YAML, для ручного просмотра — `/docs`. Набор `(method, path)` у проекции и канонического документа совпадает; схемы компонентов FastAPI строит из Pydantic, поэтому байтового равенства между YAML и `/openapi.json` нет.

Свой профиль читается только через `GET /auth/me`; каталога пользователей (`GET /users`, `GET /users/{id}`) нет, алиасов тоже.

### Наблюдательная проверка контракта (опционально)

По умолчанию API работает без проверки трафика по контракту. Для диагностики задайте `OPENAPI_CONTRACT_VALIDATION=true` (в `.env` или окружении Compose): при старте один раз загружается и проверяется `docs/openapi.yaml` из образа (путь не зависит от рабочего каталога), затем документированные параметры, JSON-тела запросов и финальные JSON-ответы сравниваются с контрактом. Находки только логируются (`core.openapi_contract_validation`: направление, `operationId`, категория ошибки, статус) и никогда не меняют статус, заголовки, тело, побочные эффекты или решения аутентификации. Недоступная спецификация при включённом режиме останавливает запуск — это не считается успешной проверкой.

Проверка не выполняется для: multipart-загрузки физического файла (`create_stored_file`), скачиваний (`download_material`, `download_stored_file`), формы входа (её JSON-ответ проверяется), не-JSON и потоковых тел, тел больше 1 МиБ и незавершённых, недокументированных маршрутов (`/docs`, `/redoc`, `/openapi.json`, CORS preflight) и ответов с недокументированным статусом. JSON-создание материала (`create_material`) теперь наблюдается. Известное намеренное расхождение: `/ai/ask` нормализует входную строку (`strip`), поэтому необрезанный запрос может дать диагностику без изменения поведения.

## Как работают ИИ-возможности

1. **Индексация.** Фоновый worker читает файл из S3, извлекает текст, делит его на фрагменты, получает embeddings и сохраняет их в `document_chunks`.
2. **Поиск.** `POST /ai/ask` принимает вопрос в рамках модуля или запуска, проверяет доступ пользователя и выбирает до пяти наиболее близких доступных фрагментов (Top-5).
3. **Генерация ответа.** DeepSeek формирует ответ по найденным источникам. В ответе возвращаются использованные ссылки-идентификаторы источников.
4. **Ретроспектива.** Анализируются данные запуска, заметки, ручная рефлексия и доступные фрагменты материалов. Сформированный отчёт сохраняется отдельной записью; возможно сравнение двух запусков одного модуля.

Поддерживаемые форматы для извлечения текста: **TXT, CSV, PDF, DOCX, PPTX, XLSX**. Изображения и сканированные PDF без текстового слоя не распознаются (OCR не предусмотрен).

Текущие ограничения индексации в коде: чтение файла worker-ом при индексации — до **5 МиБ** (отдельный неизменённый лимит индексации; загрузка в библиотеку допускает до **25 МБ**), до **600 фрагментов** и до **500 000 символов** извлечённого текста. Для PDF — до 300 страниц. Доступный контекст RAG намеренно ограничен Top-5.

В [`app/adapters/ai/yandex.py`](app/adapters/ai/yandex.py) параметр `max_completion_tokens` ограничивает **выходные токены генерации**. Отдельный лимит ретроспективы задан в [`app/services/ai_retrospectives.py`](app/services/ai_retrospectives.py). Он не равен общему количеству входных и выходных токенов, а длительные ответы могут упираться в таймаут провайдера.

## Безопасность и обработка ошибок

- Пароли хешируются с помощью **Argon2**; API использует подписанные **JWT**.
- На клиенте JWT хранится в памяти вкладки и в `sessionStorage` этой вкладки (не в `localStorage` и не в cookie); перезагрузка страницы восстанавливает сессию только после успешного `GET /auth/me`. Эндпоинта обновления токена нет, срок жизни — `TOKEN_LIFETIME_MINUTES` (по умолчанию 30 минут); на истечении защищённые запросы получают `401`, клиент очищает сессию. Выход локальный: сервер JWT не отзывает. Подробнее — `docs/api-contract.md`, § 3.5.
- Роутеры определяют пользователя через `get_current_user()`.
- Репозитории проверяют принадлежность модуля владельцу при доступе к его содержимому.
- Pydantic проверяет типы, обязательные и запрещённые поля.
- Для бизнес-ошибок предусмотрены централизованные обработчики и HTTP-статусы, в том числе `401`, `404`, `409` и `422`.
- Файлы передаются через S3; ссылки на скачивание создаются по запросу и не сохраняются в БД как постоянные URL.

## Миграции и тестирование

Схема данных управляется **Alembic** (`alembic/versions/`). В Docker API применяет актуальные миграции при запуске.

Миграция проверяет существующие запуски fail-fast: неканонический/невалидный `semester`, `year` вне 1000–9999 или несовпадение года и суффикса завершают миграцию ошибкой до частичных изменений и перечисляют ID проблемных запусков. Оператор должен явно исправить такие строки и повторить миграцию; автоматический выбор сезона/года не выполняется. Подробности — `docs/api-contract.md`, § 6.6.

Автоматизированные проверки находятся в `tests/` и запускаются в GitHub Actions с PostgreSQL 18 и pgvector. Workflow: [`.github/workflows/tests.yml`](.github/workflows/tests.yml).

Для локального запуска тестов используйте рецепт pinned окружения — он сам поднимает и удаляет одноразовый контейнер `kms-test-db`:

```bash
nix develop .#backend --no-update-lock-file --command just be-install be-test
```

Вне Nix нужны Python 3.13 и отдельно настроенная тестовая PostgreSQL с pgvector:

```bash
PYTHONPATH=app python -m unittest discover -s tests -p 'test_*.py' -v
```

Настройки тестовой БД берутся из переменной `KMS_TEST_DATABASE_URL`. **Не направляйте тесты на рабочую БД:** сценарии миграций и тестирования могут менять или удалять тестовые данные.

## Воспроизводимые окружения (Nix)

`flake.nix` фиксирует nixpkgs (`flake.lock`) и даёт три devshell-а. Nix ставит только интерпретаторы и инструменты; зависимости проекта создаются рецептами `just`. Python в shell-ах — 3.13 (как `FROM python:3.13-slim-bookworm`), Node — 24, npm — 11. Версии зависимостей по-прежнему принадлежат pip и npm: `requirements.txt`, `requirements-codegen.txt` и `package-lock.json`; production-образ Docker собирается обычным `pip install -r requirements.txt` и Nix для этого не нужен.

```bash
nix develop .#frontend   # Node 24/npm 11, just, git — фронтенд и кодогенерация клиента
nix develop .#backend    # Python 3.13, pip/venv, psql, docker и docker compose
nix develop              # обе цепочки инструментов
```

Рецепты запускаются через нужный shell:

```bash
nix develop .#frontend --command just --list   # frontend: fe-*
nix develop .#backend  --command just --list   # backend: be-*
nix develop            --command just gen       # перегенерировать клиент и модели
nix develop            --command just gen-check # проверить, что генерация совпадает с контрактом
```

Основные рецепты:

| Рецепт | Действие |
|---|---|
| `just fe-install`, `fe-dev`, `fe-typecheck`, `fe-build`, `fe-lint` | `npm ci`, Vite на `127.0.0.1:15173`, `tsc`, сборка, `eslint` |
| `just fe-test`, `fe-test-coverage` | Vitest в однократном режиме, покрытие |
| `just e2e-up`, `fe-e2e-seed`, `fe-e2e`, `e2e-down` | одноразовый Compose-стенд (PostgreSQL + Garage), фикстуры, Playwright в FHS-песочнице, удаление стенда |
| `just be-venv`, `be-install` | `.venv` на Python 3.13 и `requirements.txt` |
| `just be-test` | весь `tests/` на одноразовом PostgreSQL 18 + pgvector |
| `just be-test-contract` | контрактные и модельные тесты без БД |
| `just gen-setup` | `.venv-codegen` из `requirements-codegen.txt` |
| `just gen`, `gen-api`, `gen-models` | генерация из `docs/openapi.yaml` |
| `just gen-check` | проверка генерации без изменения рабочего дерева |
| `just check` | typecheck, lint, unit-тесты и контрактные тесты без БД |

Замечания:

- `just be-test` сам создаёт и удаляет контейнер `kms-test-db` (`pgvector/pgvector:0.8.7-pg18-bookworm`, `127.0.0.1:55432`) с теми же переменными, что в GitHub Actions; хостовый PostgreSQL не нужен и в рабочую БД тесты не попадают.
- `just gen-check` перегенерирует оба файла и восстанавливает их даже при ошибке генерации; нужны `node_modules` (`just fe-install`) и `.venv-codegen` (`just gen-setup`).
- `just fe-e2e` запускает Chromium в FHS-песочнице из `flake.nix` (`nix build .#playwright-fhs`, путь доступен как `$KMS_PLAYWRIGHT_FHS`): Nix даёт загрузчик, библиотеки Chromium и Node 24/npm, а сам браузер Playwright скачивается отдельно (`npx playwright install chromium`). Вне shell-ов рецепт откатывается на обычный `npm run e2e`; подробности — `frontend/README.md`, раздел «Browser execution on NixOS».
- Все команды выше используют зафиксированный `flake.lock`; для проверок добавляйте `--no-update-lock-file`, чтобы Nix не трогал lock.
- `python3` в shell-ах — 3.13, тот же минор, что в образе API; отдельных переменных для второго интерпретатора нет. Если старый `.venv`/`.venv-codegen` создан другим интерпретатором, рецепт падает с подсказкой удалить только этот игнорируемый Git-ом каталог и повторить `just be-install`/`gen-setup`.

## Служебная очистка S3

Для повторной обработки отложенных задач удаления файлов предусмотрена команда:

```bash
docker compose exec api python app/cleanup_files.py --limit 100
```

Сведения о незавершённой очистке записываются в отдельный постоянный том `file_cleanup_data`. Durable-журнал обслуживает незавершённые загрузки и повторы явного удаления, различая зарегистрированные валидные файлы библиотеки (в том числе с нулём ссылок) и `deletion_pending`; он не заменяет API жизненного цикла библиотеки и не удаляет файлы автоматически при удалении родителей/материалов или замене `stored_file_id`. Очистка физических файлов учитывает, используются ли они другими материалами.

## Структура репозитория

```text
app/
  api/v1/        # HTTP-маршруты FastAPI
  schemas/       # Pydantic-модели запросов и ответов
  services/      # Сценарии и бизнес-логика
  repositories/  # Работа с PostgreSQL через SQLAlchemy
  models/        # ORM-модели таблиц
  adapters/      # S3, Yandex AI Studio, mock AI и вспомогательные адаптеры
  core/          # Конфигурация, JWT, Depends, обработка ошибок
  main.py        # Приложение FastAPI
  start.py       # Миграции и запуск API
  worker.py      # Фоновая индексация
alembic/         # Миграции БД
docs/           # OpenAPI-контракт и руководство по API
frontend/       # React/TypeScript UI, RTK Query client, Vitest/Playwright
tests/          # Автоматизированные проверки
compose.yaml     # Docker Compose
Dockerfile       # Контейнер backend
flake.nix        # Devshell-ы Nix: frontend, backend, default
flake.lock       # Зафиксированная ревизия nixpkgs
justfile         # Рецепты just для кодогенерации, фронтенда и тестов
.env.example     # Шаблон локальной конфигурации
README.md        # Эта документация
```

## Статус проекта

KMS разрабатывается как учебный MVP. Возможности и ограничения определяются текущим состоянием развёртывания. При подготовке демонстрации рекомендуется проверять не только успешные HTTP-ответы, но и сохранение данных, разграничение доступа и поведение при ошибках. Контракт API и клиентские обязанности зафиксированы в `docs/api-contract.md`.
