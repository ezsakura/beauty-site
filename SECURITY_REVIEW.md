# Отчёт по проверке безопасности

**Дата первоначального аудита:** 30 ноября 2026 г.  
**Дата повторной проверки:** 9 декабря 2026 г.  
**Область:** backend Express/TypeScript и Prisma, клиент и админка React, PostgreSQL schema и migrations, Docker Compose, Nginx, Caddy, deployment script.  
**Проверки:** ручной просмотр маршрутов и доверенных границ; поиск raw SQL, небезопасной вставки HTML и исполнения команд; `npm audit --omit=dev` для трёх приложений; production-сборки фронтендов и backend.

## Итог

- Critical: 0
- High: 0 открытых проблем
- Medium: 0 открытых проблем приложения
- Исправлено: разделение заявок по шаблонам, подделка IP-заголовка в прокси, отсутствие ограничения частоты входа и первоначальной настройки, повторное бронирование одного времени, небезопасные production-настройки по умолчанию и advisories цепочки Prisma CLI

## Находки

### SCR-001 — Заявки не были изолированы по шаблонам

- **Severity:** Medium (исправлено)
- **CWE:** CWE-284 — Improper Access Control
- **ASVS:** V4.1.1
- **Расположение:** `backend/prisma/schema.prisma`, `backend/src/server.ts`, миграция `backend/prisma/migrations/20261130150000_template_scoped_leads/migration.sql`
- **Описание:** у заявки не было `templateId`; панель и API списка/сводки/изменения статуса/удаления использовали общую выборку.
- **Исправление:** добавлены поле и индекс; новые заявки получают активный шаблон на сервере; все операции администрирования ограничены этим шаблоном. Старые заявки мигрируют в `construction`.
- **Статус:** Mitigated

### SCR-002 — Подделка IP для обхода лимитов запросов

- **Severity:** Medium (исправлено)
- **CWE:** CWE-799 — Improper Control of Interaction Frequency
- **ASVS:** V2.2.1
- **Расположение:** `frontend-client/nginx.conf`
- **Описание:** цепочка production-прокси состоит из Caddy и Nginx; неверная настройка цепочки IP могла позволить подмену адреса или свести все лимиты к IP прокси.
- **Исправление:** Caddy по умолчанию очищает forwarding-заголовки от недоверенного клиента; Nginx добавляет свой hop, API доверяет ровно двум hop. Порты frontends доступны только через loopback.
- **Статус:** Mitigated

### SCR-003 — Нет ограничения частоты попыток входа

- **Severity:** Medium (исправлено)
- **CWE:** CWE-307 — Improper Restriction of Excessive Authentication Attempts
- **ASVS:** V2.2.1
- **Расположение:** `backend/src/server.ts`, маршрут `/api/admin/login`
- **Описание:** можно было многократно проверять пароли администратора.
- **Исправление:** добавлен лимит пяти попыток за 15 минут на IP. Сброс клиентского IP-заголовка исправлен в SCR-002.
- **Статус:** Mitigated

### SCR-004 — Ослабленные локальные значения могли попасть в production

- **Severity:** High (исправлено)
- **CWE:** CWE-798 — Use of Hard-coded Credentials
- **ASVS:** V2.10.1, V3.4.1
- **Расположение:** `docker-compose.yml`, `backend/src/server.ts`, `deploy.sh`
- **Описание:** Compose содержит локальные значения по умолчанию; без проверок их можно было использовать для подписи JWT и незашифрованной cookie.
- **Исправление:** production backend отказывает в старте с локальным/коротким JWT secret или `COOKIE_SECURE` отличным от `true`. Production deployment задаёт `NODE_ENV=production`, включает secure cookie и проверяет длину секретов. Обычный локальный Compose остаётся доступен для разработки.
- **Статус:** Mitigated

### SCR-005 — High advisory в зависимостях Prisma CLI

- **Severity:** High (исправлено)
- **CWE:** CWE-674 — Uncontrolled Recursion
- **ASVS:** V14.2.1
- **Расположение:** `backend/package.json`, `backend/package-lock.json` (`@prisma/config` → `deepmerge-ts` и `effect`).
- **Описание:** исходный lock-файл использовал `deepmerge-ts@7.1.5` и `effect@3.21.0`, попадавшие под advisories. Основной major-апгрейд Prisma не потребовался: для совместимых транзитивных библиотек добавлены точечные overrides безопасных версий.
- **Исправление:** в `backend/package.json` зафиксированы overrides `deepmerge-ts@8.0.2` и `effect@3.22.1`; lock-файл разрешает эти же версии. Повторный `npm audit --omit=dev` для backend не обнаружил уязвимостей.
- **Статус:** Mitigated

### SCR-006 — Повторное бронирование одного времени

- **Severity:** Medium (исправлено)
- **CWE:** CWE-362 — Concurrent Execution using Shared Resource with Improper Synchronization
- **ASVS:** V11.1.1
- **Расположение:** `backend/src/server.ts`, `backend/prisma/migrations/20261130190000_reserve_requested_appointments/migration.sql`
- **Описание:** время записи считалось занятым только после принятия заявки в работу; несколько клиентов могли отправить запрос на один слот.
- **Исправление:** заявка резервирует слот при создании; уникальный индекс PostgreSQL исключает гонку, а отклонение заявки освобождает слот.
- **Статус:** Mitigated; в изолированной PostgreSQL среде повторный запрос получил HTTP 409.

### SCR-007 — Защита от частых запросов настройки и расписания

- **Severity:** Low (исправлено)
- **CWE:** CWE-799 — Improper Control of Interaction Frequency
- **ASVS:** V2.2.1
- **Расположение:** `backend/src/server.ts`, маршруты `/api/setup` и `/api/public/manicure/availability`
- **Описание:** публичные первичная настройка и проверка расписания могли многократно вызывать хеширование пароля и запросы к БД.
- **Исправление:** ограничено тремя попытками настройки за час и 60 запросами расписания за 15 минут на IP.
- **Статус:** Mitigated

## Проверки без открытых находок

- **SQL injection:** raw SQL (`$queryRaw`, `$executeRaw`) не найден; запросы используют Prisma ORM и валидированные поля.
- **Перехват трафика/паролей:** production-сайт обслуживается через Caddy с HTTPS и HSTS; production-сессия имеет `HttpOnly`, `SameSite=Strict`, `Secure`. Локальная разработка по HTTP рассчитана на loopback-порты и не предназначена для передачи данных по публичной сети.
- **XSS:** React выводит пользовательские строки как текст; `dangerouslySetInnerHTML`, `innerHTML` и `eval` не найдены. URL изображений ограничены HTTPS или `/uploads/`.
- **Загрузка файлов:** ограничены форматы и размер, имя генерируется UUID, содержимое проверяется по сигнатуре.
- **Админские операции:** защищены проверкой сессии и same-origin заголовками; данные заявки после исправления фильтруются на backend по активному шаблону.
- **Заявки и production-прокси:** изолированный production Compose с TLS через Caddy прошёл health checks; подстановка 61 разных `X-Forwarded-For` не обошла IP-лимит (последний ответ 429). В изолированной БД проверены первоначальная настройка, отправка заявки, очередь админки, переходы `NEW → IN_WORK → COMPLETED`, публикация выполненной работы, отказ дублю, освобождение времени после `REJECTED` и очистка тестовых заявок.

## Охват ASVS

| Раздел | Проверка | Результат |
|---|---|---|
| V2 Authentication | Хэширование bcrypt, лимиты входа и настройки, секреты | Исправлено; dependency finding отдельно |
| V3 Session Management | JWT TTL, HttpOnly/SameSite/Secure | Проверено; secure требуется в production |
| V4 Access Control | Админ-маршруты, шаблонная изоляция заявок | Исправлено |
| V5 Validation and Encoding | Zod, ORM, вывод React | Raw SQL/XSS-паттерны не найдены |
| V6 Cryptography | JWT secret, bcrypt, CSPRNG для имён файлов | Проверено |
| V7 Error Handling and Logging | Общий ответ 500, ошибки на сервере | Проверено; сервер пишет подробную ошибку в журнал |
| V8 Data Protection | Cookie-флаги, PII в заявках | Проверено частично; TLS завершается на Caddy |
| V12 Files and Resources | Валидация изображений и лимиты | Проверено |
| V14 Configuration | CSP, reverse proxy, TLS, секреты | Исправлены production-проверки; Prisma advisories закрыты через overrides |

## Проверка сборок и зависимостей

- `frontend-client`: production build прошёл.
- `frontend-admin`: production build прошёл.
- `backend`: `prisma generate` и TypeScript build прошли.
- `npm audit --omit=dev`: клиент, админка и backend — по 0 уязвимостей. В backend overrides закрывают advisories `deepmerge-ts@7.1.5` и `effect@3.21.0`, разрешая `deepmerge-ts@8.0.2` и `effect@3.22.1`.
- Миграции и цепочка заявок проверены на отдельной PostgreSQL базе с нуля; тестовая БД и тома удалены после проверки.


DNS, выпуск сертификатов, firewall, резервные копии и восстановление проверяются только на целевом VPS; доступа к нему не было.
