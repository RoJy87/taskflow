# Taskflow

Многопользовательский трекер задач для команд: организации и роли, проекты с
настраиваемым workflow, задачи с подзадачами и связями, kanban с drag-and-drop,
спринты и бэклог, комментарии с @упоминаниями, уведомления, realtime, поиск с
языком запросов, публичный REST API с токенами и webhooks, CSV импорт/экспорт,
отчёты.

Стек: **NestJS 11 + Prisma 6 + PostgreSQL 16 + Redis 7 + Socket.IO + React 19 (Vite)
+ Tailwind**. Монорепо на pnpm workspaces.

---

## Быстрый старт (Docker)

```bash
git clone <repo> taskflow && cd taskflow
cp .env.docker.example .env
# сгенерируйте секреты (обязательно, иначе compose не стартует)
sed -i "s/^JWT_ACCESS_SECRET=.*/JWT_ACCESS_SECRET=$(openssl rand -hex 32)/" .env
sed -i "s/^JWT_REFRESH_SECRET=.*/JWT_REFRESH_SECRET=$(openssl rand -hex 32)/" .env
docker compose up -d --build
```

Через ~40 секунд (первая сборка дольше):

| Что | Адрес |
|---|---|
| Веб-приложение | http://localhost:8080 |
| REST API | http://localhost:3000/api/v1 |
| Swagger UI | http://localhost:3000/api/docs |
| OpenAPI JSON | http://localhost:3000/api/docs-json (или `docs/openapi.json`) |
| Mailpit (все письма) | http://localhost:8025 |
| Health | http://localhost:3000/health/live, `/health/ready` |

При первом старте контейнер API применяет миграции и (при `SEED_DEMO=true`)
загружает демо-данные.

**Демо-аккаунты** (пароли — из seed-скрипта):

| Email | Пароль | Роль |
|---|---|---|
| owner@taskflow.dev | OwnerPass123 | OWNER |
| admin@taskflow.dev | AdminPass123 | ADMIN |
| member@taskflow.dev | MemberPass123 | MEMBER |
| viewer@taskflow.dev | ViewerPass123 | VIEWER |

> На машине, где ядро не поддерживает `veth` (bridge-сеть Docker не поднимается),
> используйте host-networking:
> `docker compose -f docker-compose.yml -f docker-compose.host.yml up -d --build`
> (в этом режиме веб на http://localhost:8081, API на :3000). Подробности — `docs/DECISIONS.md`, ADR-022.

---

## Локальная разработка

```bash
pnpm install
cp .env.example apps/api/.env          # DATABASE_URL, JWT-секреты, SMTP
docker compose -f docker-compose.dev.yml up -d   # postgres, redis, mailpit

pnpm --filter @taskflow/shared build   # shared-пакет собирается первым
pnpm --filter @taskflow/api prisma:migrate
pnpm --filter @taskflow/api prisma:seed

pnpm --filter @taskflow/api dev        # API :3000
pnpm --filter @taskflow/web dev        # SPA :5173 (proxy /api и /socket.io на :3000)
```

Тесты:

```bash
# API: 78 тестов (unit + integration), нужен Postgres и Redis из docker-compose.dev.yml
pnpm --filter @taskflow/api test

# E2E: 5 сценариев Playwright (нужны запущенные API и web)
pnpm --filter @taskflow/e2e test
```

---

## Архитектура

```
apps/api         NestJS: REST /api/v1, Socket.IO /ws, воркер webhooks (BullMQ)
apps/web         React 19 SPA (Vite, TanStack Query, dnd-kit, Tailwind)
packages/shared  Матрица прав, enum'ы, типы API — единый источник истины
docs/            PLAN, DECISIONS, PROGRESS, REPORT, OpenAPI, замеры, скриншоты
e2e/             Playwright-сценарии
```

Запрос идёт: SPA → nginx (`/api`, `/socket.io`) → NestJS → PostgreSQL/Redis.
Realtime: сервер публикует доменные события в Redis pub/sub, Socket.IO-адаптер
разносит их по всем инстансам; клиент подписывается на комнату проекта.

```
┌──────────┐   /api,/socket.io   ┌─────────────┐      ┌────────────┐
│ React SPA│ ──────────────────► │  NestJS API │ ───► │ PostgreSQL │
└──────────┘ ◄────────────────── │  + Socket.IO│      │  16 + FTS  │
                                 └──────┬──────┘      └────────────┘
                                        │
                                   ┌────▼────┐   ┌──────────┐   ┌─────────┐
                                   │  Redis  │   │ BullMQ   │   │ Mailpit │
                                   │pub/sub, │   │ webhook  │   │  SMTP   │
                                   │ratelimit│   │ retries  │   └─────────┘
                                   └─────────┘   └──────────┘
```

### Данные

26 таблиц. Ключевые решения:

- `tasks.number` — счётчик **на проект**, выдаётся атомарно
  (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`), поэтому параллельное создание
  не даёт дублей и пропусков. Отображаемый ключ — `PROJECT_KEY-NUMBER`.
- `tasks.rank` — fractional index (base62-строка), вставка между соседями без
  переиндексации колонки.
- `tasks.version` — оптимистичная блокировка: `UPDATE ... WHERE version = :v`,
  при 0 строк — `409 VERSION_CONFLICT` с актуальным состоянием.
- `tasks.searchVector` — generated `tsvector` (title вес A, description вес B) + GIN.
  Поиск по комментариям — expression-индекс `to_tsvector('english', body)`.
- Частичный уникальный индекс `sprints_one_active_per_project` — инвариант
  «один активный спринт» держит БД, а не только код.
- `task_activities` — audit log по каждому изменению (поле, старое, новое).

---

## Роли и права

Права считаются на сервере из роли в организации (`packages/shared/src/permissions.ts`),
проверяются guard'ом на каждом эндпоинте. UI использует ту же матрицу только для
скрытия кнопок.

| Действие | OWNER | ADMIN | MEMBER | VIEWER |
|---|---|---|---|---|
| читать организацию, проекты, задачи, отчёты | ✓ | ✓ | ✓ | ✓ |
| создавать/редактировать задачи, комментарии, вложения | ✓ | ✓ | ✓ | — |
| управлять спринтами и метками | ✓ | ✓ | ✓ | — |
| экспорт CSV | ✓ | ✓ | ✓ | — |
| создавать/архивировать проекты, менять workflow и статусы | ✓ | ✓ | — | — |
| приглашать/удалять участников, менять роли | ✓ | ✓ | — | — |
| webhooks, импорт CSV, аудит-лог | ✓ | ✓ | — | — |
| удалить организацию, передать владение | ✓ | — | — | — |

Дополнительно: MEMBER редактирует/удаляет только свои комментарии; нельзя
назначить исполнителем не-участника; не-участник чужой организации получает
`404` (существование не раскрывается).

---

## REST API

- Версия в пути: `/api/v1`, документация — Swagger UI `/api/docs`, спецификация
  `docs/openapi.json` (77 путей).
- Аутентификация: `Authorization: Bearer <access token>` (JWT, 15 минут) либо
  personal access token (`tf_...`, scopes `read`/`write`).
- Refresh-токен — httpOnly cookie `tf_refresh` (SameSite=Lax, path `/api/v1/auth`),
  ротация при каждом refresh + детект повторного использования.
- Единый формат ошибки:

```json
{ "error": { "code": "VERSION_CONFLICT", "message": "...", "details": {"currentVersion": 7},
             "requestId": "…", "timestamp": "2026-10-26T10:00:00.000Z" } }
```

- Пагинация: `page`, `pageSize` (max 100) → `{ items, total, page, pageSize, hasMore }`.
- Все списки фильтруются на стороне БД; N+1 нет (проверено логом запросов, см. REPORT).

### Язык поиска

`GET /api/v1/organizations/{orgId}/search?q=...`

```
status:open            status:done | todo | in_progress | "In Review"
assignee:me            assignee:none | assignee:ivan@example.com
priority:high,urgent   label:bug   project:TF   sprint:active|none
due:overdue|today|week|none       created:>-7d      updated:<2026-01-01
free text              -status:done   (отрицание любого фильтра)
```

### Webhooks

Заголовки: `X-Taskflow-Event`, `X-Taskflow-Delivery`, `X-Taskflow-Timestamp`,
`X-Taskflow-Signature: sha256=<hmac>`, где HMAC считается по
`"{timestamp}.{body}"` секретом из настройки. Ретраи: 5 попыток, экспоненциальный
бэкофф (2s → 32s). История доставок — `GET /organizations/{orgId}/webhooks/{id}/deliveries`.
Приватные адреса блокируются (SSRF), кроме `ALLOW_PRIVATE_WEBHOOKS=true`.

---

## Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | — | обязательны, ≥32 символа |
| `ACCESS_TOKEN_TTL` | `900` | секунды жизни access-токена |
| `REFRESH_TOKEN_TTL` | `2592000` | секунды жизни refresh-токена |
| `WEB_ORIGIN` | `http://localhost:5173` | CORS + ссылки в письмах (можно список через запятую) |
| `COOKIE_SECURE` | `false` | `true` за HTTPS |
| `SMTP_HOST` / `SMTP_PORT` | `localhost` / `1025` | Mailpit |
| `UPLOAD_DIR` | `./uploads` | каталог вложений |
| `MAX_UPLOAD_BYTES` | `26214400` | лимит файла (25 МБ) |
| `ALLOW_PRIVATE_WEBHOOKS` | `false` | разрешить webhook'и на приватные адреса (только для тестов) |
| `RATE_LIMIT_FACTOR` | `1` | множитель лимитов auth (1 = 10 регистраций/час с IP) |
| `SEED_DEMO` | `true` | загружать демо-данные при старте контейнера |

---

## Что проверено

- 78 интеграционных и юнит-тестов API (`apps/api/test`): матрица ролей
  (4 роли × 14 групп действий), 50 параллельных созданий задач, 20 параллельных
  обновлений (1 успех / 19 конфликтов), reuse-detection refresh-токенов, сброс
  пароля через письмо, webhook-подпись и ретраи, CSV round-trip, SQL-инъекция в поиске.
- 5 e2e-сценариев Playwright: регистрация → организация → проект → задача → доска →
  список → поиск; drag-and-drop с сохранением после reload; приглашение и realtime
  комментарий; read-only интерфейс viewer'а; скриншоты экранов.
- Нагрузка: 10 000 задач в проекте — замеры в `docs/load-test-results.json`
  (сводка в `docs/REPORT.md`).

## Известные ограничения

Честный список — в `docs/REPORT.md` (раздел «Что не реализовано»). Коротко:
нет OAuth/SSO и 2FA, нет визуального редактора графа workflow (правила задаются
списком в настройках проекта), нет S3-хранилища и мультиинстансового воркера,
уведомления только in-app + email (без push), i18n — каркас, не полный перевод.
