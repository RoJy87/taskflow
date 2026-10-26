# Taskflow — план

## 1. Что это

Многопользовательский трекер задач для команд: организации, проекты, задачи с
настраиваемым workflow, kanban/список, спринты, комментарии с упоминаниями,
уведомления, realtime, полнотекстовый поиск, публичный REST API с токенами и
webhooks, CSV импорт/экспорт, отчёты.

## 2. Архитектура

```
┌─────────────┐    HTTPS/WS     ┌──────────────────────────┐
│  React SPA  │ ──────────────► │  NestJS API  /api/v1     │
│  (Vite)     │ ◄────────────── │  REST + Socket.IO        │
└─────────────┘                 └───────┬──────────┬───────┘
                                        │          │
                                  ┌─────▼───┐  ┌───▼────┐
                                  │Postgres │  │ Redis  │
                                  │ 16 FTS  │  │cache,  │
                                  └─────────┘  │pub/sub,│
                                        │      │queues, │
                                  ┌─────▼────┐ │ratelimit│
                                  │ volume   │ └────────┘
                                  │ uploads  │      │
                                  └──────────┘  ┌───▼────────┐
                                                │ BullMQ     │
                                                │ worker     │
                                                │ (webhooks, │
                                                │  email)    │
                                                └───┬────────┘
                                                    │ SMTP
                                                ┌───▼────┐
                                                │Mailpit │
                                                └────────┘
```

Монорепо на pnpm workspaces:

```
apps/api      NestJS: REST, WebSocket, воркеры, Prisma
apps/web      React 19 + Vite + TanStack Query + Tailwind
packages/shared  типы API, матрица прав, enum'ы, схемы валидации
docs/         план, решения, прогресс, отчёт, OpenAPI
e2e/          Playwright-сценарии
```

Один процесс API обслуживает REST и WebSocket; воркер BullMQ запускается в том же
процессе (отдельный `main.worker.ts` для docker-сервиса `worker`, чтобы ретраи не
блокировали HTTP). Redis используется для pub/sub realtime, rate limiting и очередей.

## 3. Схема БД (PostgreSQL 16)

Основные таблицы (полная схема — `apps/api/prisma/schema.prisma`):

| Таблица | Назначение | Ключевые индексы |
|---|---|---|
| users | аккаунты | email unique |
| sessions | refresh-токены (хэш), отзыв, user-agent | user_id |
| password_reset_tokens | сброс пароля | token_hash unique |
| organizations | организации, slug | slug unique |
| org_members | членство + роль (OWNER/ADMIN/MEMBER/VIEWER) | (org_id,user_id) unique, user_id |
| invitations | приглашения по email и по ссылке | token unique, (org_id,email) |
| projects | проекты, ключ (TF), настройки workflow | (org_id,key) unique |
| project_counters | атомарный счётчик номеров задач | pk project_id |
| statuses | статусы проекта: имя, цвет, порядок, категория | (project_id,name) unique, (project_id,position) |
| labels | метки организации | (org_id,name) unique |
| tasks | задачи, rank для kanban, version для optimistic lock | (project_id,number) unique, (project_id,status_id,rank), assignee_id, sprint_id, parent_id, (project_id,updated_at) |
| task_labels | m2m | pk (task_id,label_id) |
| task_links | blocks / blocked_by / relates_to / duplicates | (source,target,type) unique |
| task_watchers | подписки | pk (task_id,user_id) |
| comments | комментарии, soft delete, version | (task_id,created_at) |
| attachments | вложения (метаданные; файл на volume) | task_id |
| task_activities | audit log задач (поле, старое, новое) | (task_id,created_at) |
| sprints | спринты, статус PLANNED/ACTIVE/COMPLETED | (project_id,status) |
| saved_filters | сохранённые фильтры (личные/общие) | (project_id,user_id) |
| notifications | in-app уведомления | (user_id,read_at,created_at) |
| notification_preferences | per-type in-app/email | (user_id,type) unique |
| api_tokens | personal access tokens (хэш, префикс, scopes) | token_hash unique, user_id |
| webhooks | endpoint'ы, секрет, события | org_id |
| webhook_deliveries | лог доставок, попытки, ответ | (webhook_id,created_at) |

Особенности:
- `tasks.search_vector` — GENERATED ALWAYS tsvector (title вес A, description вес B) + GIN.
- `comments` индексируется GIN по `to_tsvector(body)` для поиска по комментариям.
- Частичный уникальный индекс: один ACTIVE спринт на проект.
- `tasks.rank` — fractional index (base62-строка), вставка между соседями без
  переиндексации всей доски.
- Все FK — с ON DELETE CASCADE там, где дочерние записи не имеют смысла без родителя.

## 4. Матрица прав

Права вычисляются на сервере из роли в организации (`packages/shared/src/permissions.ts`),
проверяются guard'ом на каждом эндпоинте. UI использует ту же матрицу только для скрытия
кнопок — источник истины всегда API.

| Действие | OWNER | ADMIN | MEMBER | VIEWER |
|---|---|---|---|---|
| читать организацию/проекты/задачи/отчёты | ✓ | ✓ | ✓ | ✓ |
| создавать/редактировать задачи, комментарии, вложения | ✓ | ✓ | ✓ | — |
| управлять спринтами и метками | ✓ | ✓ | ✓ | — |
| экспорт CSV | ✓ | ✓ | ✓ | — |
| создавать/архивировать проект, менять статусы и workflow | ✓ | ✓ | — | — |
| приглашать/удалять участников, менять роли | ✓ | ✓ | — | — |
| webhooks, импорт CSV, аудит-лог | ✓ | ✓ | — | — |
| удалить организацию, передать ownership | ✓ | — | — | — |

Дополнительно: MEMBER редактирует/удаляет только свои комментарии (ADMIN/OWNER — любые);
исполнителем можно назначить только участника организации; VIEWER получает 403 на любую мутацию.

## 5. Этапы

### M0. Каркас и инфраструктура
- монорепо, tsconfig, eslint/prettier, docker-compose (postgres, redis, mailpit)
- Prisma schema + первая миграция + seed-каркас
- health (`/health/live`, `/health/ready`), единый формат ошибок, request-id, JSON-логи
- **Готово, когда:** `docker compose up postgres redis` → миграции применяются, `/health/ready` = 200, тест на формат ошибок зелёный.

### M1. Аутентификация
- регистрация, логин, refresh (rotation + reuse detection), logout, logout-all
- сброс пароля (токен в письмо Mailpit), смена пароля, профиль
- argon-класс хэширование (bcryptjs cost 12), rate limit на auth, lockout после неудач
- **Готово, когда:** интеграционные тесты полного цикла auth зелёные, повторное использование refresh-токена отзывает сессию.

### M2. Организации, участники, приглашения
- CRUD организаций, участники, смена ролей, удаление/выход
- приглашения по email (письмо) и по ссылке-токену, принятие, отзыв
- RBAC guard + декоратор `@RequirePermission`, тесты матрицы прав
- **Готово, когда:** матрица ролей покрыта интеграционными тестами (4 роли × 8 групп действий).

### M3. Проекты, статусы, метки
- CRUD проектов, архив, ключ проекта (валидация, уникальность)
- статусы: создание/переименование/цвет/порядок/категория, правила переходов
- метки организации, привязка к задачам
- **Готово, когда:** нельзя удалить статус, который используется, без явного переноса задач.

### M4. Задачи
- CRUD, подзадачи, связи, watchers, audit log, optimistic locking (409 + актуальная версия)
- нумерация TF-1 атомарно, без дублей при параллельном создании
- вложения: лимит 25 МБ, MIME по magic bytes, скачивание через авторизованный endpoint
- **Готово, когда:** тест конкурентного создания 50 задач → номера уникальны и без пропусков; тест параллельного редактирования → один 200, один 409.

### M5. Комментарии и уведомления
- Markdown, @упоминания, редактирование/удаление, version
- in-app уведомления + email через Mailpit, настройки по типам, watchers
- **Готово, когда:** упоминание создаёт уведомление и письмо, настройка «email off» подавляет письмо.

### M6. Realtime
- Socket.IO, auth по access-токену, комнаты org/project/task, Redis adapter
- события task/comment/sprint/notification
- **Готово, когда:** e2e-тест: клиент A меняет задачу → клиент B получает событие < 1 c.

### M7. Представления
- kanban: drag-and-drop, пересчёт rank, сохранение порядка
- список: фильтры, сортировка, группировка, пагинация (cursor + offset)
- сохранённые фильтры (личные/общие)
- **Готово, когда:** перенос задачи между колонками сохраняется после reload и виден второму клиенту.

### M8. Спринты
- CRUD, добавление/удаление задач, старт (ровно один активный), завершение с переносом
- backlog, burndown (по task_activities), velocity
- **Готово, когда:** завершение спринта переносит незавершённые в backlog, история сохраняется.

### M9. Поиск
- FTS по задачам и комментариям, язык `status:open assignee:me priority:high label:bug`
- подсветка, пагинация
- **Готово, когда:** парсер покрыт юнит-тестами (включая кавычки и отрицания), запросы не содержат SQL-инъекций.

### M10. API-токены, webhooks, OpenAPI
- PAT со scopes, аутентификация Bearer, revoke
- webhooks: HMAC-SHA256, ретраи с бэкоффом (5 попыток), лог доставок, SSRF-защита
- OpenAPI 3 + Swagger UI на `/api/docs`
- **Готово, когда:** тестовый webhook-приёмник получает подписанное событие, подпись проверяется, при 500 — ретраи.

### M11. CSV и отчёты
- экспорт с фильтрами, импорт с dry-run и построчными ошибками
- отчёты: по статусам, по исполнителям, время жизни, burndown, velocity
- **Готово, когда:** round-trip экспорт→импорт сохраняет задачи; отчёты совпадают с прямыми SQL-запросами в тестах.

### M12. Frontend
- auth-экраны, онбординг организации, сайдбар, доска, список, страница задачи,
  спринты/бэклог, поиск, уведомления, настройки, отчёты
- **Готово, когда:** все основные сценарии проходятся в браузере, ошибки показываются пользователю.

### M13. Финал
- Playwright e2e (5 сценариев), нагрузочный тест 10 000 задач (замеры в REPORT)
- чистый клон → `docker compose up` → рабочая система
- README, REPORT, PROGRESS, DECISIONS, OpenAPI в репо

## 6. Критерии готовности проекта

1. `git clone` + `docker compose up -d` поднимает api, web, postgres, redis, mailpit, worker.
2. Все тесты (unit + integration + e2e) зелёные, вывод в REPORT.md.
3. Матрица прав проверена тестами по каждой роли.
4. 10 000 задач: список открывается < 300 мс на сервере (p95), замер приложен.
5. Нет заглушек: каждая функция либо работает, либо явно описана как нереализованная.
