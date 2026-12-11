# Архитектура проекта

Этот проект — платформа сайтов салонов красоты. Для клиентов поддерживаются два шаблона: `manicure` и `brows`.

## Основные части

| Каталог | Назначение | Основные файлы |
| --- | --- | --- |
| `frontend-client/` | Публичный сайт: услуги, портфолио, запись и контент салона | `src/ManicureLanding.tsx`, `src/App.tsx`, `src/styles.css`, `src/manicure.css`, `src/brows.css` |
| `frontend-admin/` | Административная панель: заявки, клиенты, график, настройки и блокировки | `src/App.tsx`, `src/styles.css` |
| `backend/` | Express API, авторизация, бизнес-логика и работа с базой данных | `src/server.ts`, `src/db.ts` |
| `backend/prisma/` | Схема базы, миграции и начальные данные | `schema.prisma`, `migrations/`, `seed.ts` |
| `ops-monitor/` | Отдельный сервер мониторинга состояния Docker-хоста | `server.mjs` |
| `scripts/` | Скрипты настройки локального окружения и production-развёртывания | `init-local-env.sh`, `deploy-instance.sh` |

У каждого приложения свои зависимости и `package.json`. Корневой `package-lock.json` не означает, что здесь есть общий npm-workspace.

## Как проходит запрос

Обычная последовательность при работе интерфейса:

1. React-компонент показывает форму или кнопку.
2. Обработчик события отправляет запрос к API по адресу `/api/...`.
3. Express-маршрут в `backend/src/server.ts` проверяет запрос и выполняет нужное действие.
4. Prisma-клиент читает или меняет данные PostgreSQL.
5. Backend возвращает ответ, а frontend обновляет экран.

Например, при блокировке телефона форма находится в `frontend-admin/src/App.tsx`, запрос отправляется на `/admin/blocked-contacts`, а соответствующая логика API расположена в `backend/src/server.ts`.

В режиме разработки Vite настраивает прокси для `/api` и `/uploads` к backend. Поэтому frontend обращается к относительным адресам, а не содержит отдельный адрес API для локального сервера.

## Где искать код

### Админка

- `frontend-admin/src/App.tsx` — основные экраны, состояние интерфейса, обработчики действий и запросы к API. Файл большой; удобнее искать по надписи на кнопке, заголовку или URL запроса.
- `frontend-admin/src/styles.css` — оформление админки.
- `frontend-admin/src/LandingBuilder.tsx` — редактор секций сайта.
- `frontend-admin/src/landingTemplates.ts` и `src/landingTypes.ts` — стартовые данные и типы конструктора.
- `frontend-admin/src/FinanceSection.tsx` — отдельный экран финансов.

### Публичный сайт

- `frontend-client/src/ManicureLanding.tsx` — общий компонент публичной страницы для шаблонов.
- `frontend-client/src/templates/ManicureTemplate.tsx` — реэкспорт этого компонента.
- `frontend-client/src/App.tsx` и `src/main.tsx` — вход и выбор приложения/шаблона.
- `frontend-client/src/styles.css`, `src/manicure.css`, `src/brows.css` — стили сайта.

### Backend и база данных

- `backend/src/server.ts` — Express-приложение, API-маршруты, middleware и подключение сервисов.
- `backend/src/db.ts` — Prisma-клиент и ограничение запросов данными текущего сайта.
- Другие файлы в `backend/src/` содержат отдельные части логики, например бронирование, аналитику, уведомления и сопоставление контактов.
- `backend/prisma/schema.prisma` — модели и связи PostgreSQL.
- `backend/prisma/migrations/` — история изменений структуры базы. Изменение Prisma-модели обычно требует миграции.

## Сайты и изоляция данных

Развёртывание каждого салона — отдельный Docker Compose-проект со своей базой PostgreSQL и загруженными файлами. В приложении домен сопоставляется с записью `Site`; backend хранит идентификатор сайта в контексте запроса. Расширенный Prisma-клиент из `backend/src/db.ts` добавляет ограничение по `siteId` для tenant-моделей.

В запросах приложения используй Prisma-клиент, экспортируемый из `backend/src/db.ts`. Создание обычного `PrismaClient` в обработчике может обойти ограничение по сайту. Исключения для seed-скрипта и API-аудита описаны в корневом `AGENTS.md`.

## Шаблоны и повторяющиеся настройки

- Допустимые идентификаторы шаблона: только `manicure` и `brows`.
- Дефолты и валидация структуры лендинга есть и в backend (`backend/src/landing.ts`), и в админке (`frontend-admin/src/landingTemplates.ts`). При изменении структуры секции или текста по умолчанию проверь оба места.
- Публичный API контента преобразует некоторые поля в snake_case (`image_url`, `published_at`), тогда как административный API возвращает camelCase. При изменении типов сверяйся с фактическим ответом соответствующего маршрута.
- Расчёт времени записи использует `Europe/Moscow`; связанную логику нужно проверять и на backend, и в `ManicureLanding.tsx`.

## Как найти нужное место

Сначала ищи видимый текст, название функции или URL API. Примеры для PowerShell из корня проекта:

```powershell
rg -n "Заблокировать" frontend-admin/src
rg -n "/admin/blocked-contacts" backend/src/server.ts
rg -n "имя функции" backend/src frontend-admin/src
```

Для изменения только внешнего вида обычно достаточно frontend-файла и его CSS. Если меняется поведение кнопки, проследи обработчик до API-маршрута. Если добавляется поле или меняются связи данных, проверь Prisma-схему и миграции.

## Локальный запуск

Для Docker-стека из корня проекта:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up --build -d
docker compose -p $project -f docker-compose.dev.yml port client 80
docker compose -p $project -f docker-compose.dev.yml port admin 80
```

Для подготовки `.env` предусмотрен `bash scripts/init-local-env.sh`. Скрипт требует bash и openssl и не перезаписывает существующий `.env`.

Сборки запускаются внутри соответствующих каталогов:

```powershell
cd backend
npm run build

cd ..\frontend-admin
npm run build

cd ..\frontend-client
npm run build
```

Для отдельной frontend-разработки Vite запускается в каталоге нужного приложения (`npm run dev`). Backend запускается в `backend` командой `npm run dev`; ему нужны `DATABASE_URL` и `JWT_SECRET`. Не запускай Vite на портах `3000` и `3001`, пока работает compose-стек, использующий эти порты.

Локальный и production Compose-файлы различаются: для разработки используй `docker-compose.dev.yml`, для развёрнутого экземпляра — `docker-compose.prod.yml`. Корневой `docker-compose.yml` — устаревший вариант. Полные инструкции по запуску и обслуживанию смотри в `README.md`, `LOCAL-DOCKER.md` и `AGENTS.md`.

## Секреты

Файлы `.env` и `.env.*` содержат секреты и исключены из Git. Не добавляй их в коммиты и не публикуй их содержимое. Production требует безопасных значений для `JWT_SECRET`, `SETUP_TOKEN` и cookie-настроек; подробности приведены в `AGENTS.md`.
