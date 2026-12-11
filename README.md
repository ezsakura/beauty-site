# Beaty Site

Платформа для сайтов салонов красоты. Для каждого клиента создаётся отдельный Docker Compose проект со своей базой PostgreSQL, файлами загрузок, сайтом и панелью администратора.

Доступные шаблоны: `manicure` и `brows` (ресницы и брови).

## Локальная разработка

Требуются Docker Engine и Docker Compose plugin.

Подробные команды для запуска нескольких экземпляров, просмотра логов, перезапуска и очистки приведены в [руководстве по локальному Docker](LOCAL-DOCKER.md).

Создаст .env файл с уникальными секретами.

```sh
bash scripts/init-local-env.sh
```

Файл [`.env.example`](.env.example) описывает переменные окружения, но для локальной разработки используйте скрипт: он создаёт секреты и не перезаписывает существующий `.env`.

Для запуска локального экземпляра в PowerShell из корня репозитория задайте ему имя Compose-проекта. Docker автоматически выберет свободные локальные порты для сайта, панели и монитора:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up --build -d
docker compose -p $project -f docker-compose.dev.yml port client 80
docker compose -p $project -f docker-compose.dev.yml port admin 80
docker compose -p $project -f docker-compose.dev.yml port ops-monitor 8080
```

Для одновременного запуска других экземпляров повторите команды с уникальным именем для каждого, например `$project = "salon-two"`. Откройте адреса `http://localhost:<порт>`, выведенные командами `port`. Для монитора используйте `OPS_USER` и `OPS_PASSWORD` из `.env`. Данные PostgreSQL и загруженные файлы каждого экземпляра хранятся в отдельных Docker volumes. Количество экземпляров ограничено ресурсами компьютера и доступными портами.

Чтобы остановить один экземпляр, не удаляя его данные:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down
```

Чтобы очистить только базу данных экземпляра (загруженные файлы сохранятся), сначала остановите его и удалите его PostgreSQL volume:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down
docker volume rm "${project}_postgres-dev-data"
```

Следующий запуск `up` создаст пустую базу, применит миграции и запустит начальное заполнение. Чтобы удалить все данные экземпляра, включая загруженные файлы:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down -v
```

При первом открытии сайт предложит пройти настройку. Шаблон можно задать переменной `SITE_TEMPLATE` (`manicure` или `brows`).

Токен Telegram можно задать в `.env` или сохранить при первоначальной настройке; на этом обязательном шаге нужно также привязать личный чат администратора через ссылку бота. Кнопка «Сбросить пароль» на странице входа отправляет в этот чат одноразовую ссылку для смены пароля и, при необходимости, логина. Токен MAX можно добавить при настройке или позже в панели. Telegram работает через long polling, поэтому `TELEGRAM_WEBHOOK_SECRET` не используется. MAX принимает webhook только с секретом из `MAX_WEBHOOK_SECRET`; production-адрес по умолчанию — `https://<домен-сайта>/api/max/webhook`, либо укажите `MAX_WEBHOOK_URL`. Для локального MAX нужен доступный извне HTTPS-адрес. Каналы подключаются независимо, уведомления отправляются во все подключённые каналы.

## Production: новый проект

Production-развёртывание выполняется скриптом [`scripts/deploy-instance.sh`](scripts/deploy-instance.sh) на чистом сервере с Ubuntu или Debian. Сначала клонируйте репозиторий или скопируйте актуальный checkout проекта на сервер и перейдите в его каталог: скрипт использует Dockerfile и Compose-файлы из этого checkout. Скрипт сам установит Docker Engine, Compose plugin и Caddy, настроит HTTPS, создаст секреты и поднимет отдельный проект. Нужны не менее 1 ГБ RAM и 2 ГБ свободного места. Для установки потребуется доступ `sudo`; при обычном запуске скрипт запросит его сам.

Единственный шаг вне скрипта — направить у регистратора две DNS A-записи на IP сервера: домен сайта и `admin.<домен>`. Скрипт покажет IP и проверит записи перед запуском. Также должны быть доступны входящие TCP-порты 80 и 443; если на сервере включён UFW, скрипт добавит правила автоматически.

Запустите интерактивно:

````sh
bash scripts/deploy-instance.sh
```

Или укажите параметры явно:

````sh
bash scripts/deploy-instance.sh --template manicure --name anna-nails --domain anna.ru
```

`--template` принимает `manicure` или `brows`; `--name` — латинский slug, начинающийся с буквы. Без параметров скрипт запросит их в терминале и попросит подтвердить создание проекта перед запуском. Если на сервере уже работает Nginx или другой контейнер занимает порты 80/443, остановите его или используйте чистый сервер: скрипт не меняет существующий веб-сервер.

Скрипт настраивает системный Caddy для домена сайта и панели, выпускающего HTTPS-сертификаты автоматически. OPS-монитор устанавливается и запускается вместе с проектом; он доступен по адресу `https://admin.<домен>/ops/`. Для OPS скрипт создаёт отдельный пароль и сохраняет его в `.env.<имя>`.

Во время установки можно безопасно ввести токены Telegram и MAX; Telegram можно пропустить здесь, но токен и чат администратора обязательно подключить в мастере первоначальной настройки, а MAX добавить позже в панели. Скрипт генерирует случайные `JWT_SECRET`, `SETUP_TOKEN` и `MAX_WEBHOOK_SECRET`; если задан токен MAX, webhook регистрируется при запуске backend. Миграции и начальное заполнение выполняются до старта backend. Telegram использует long polling, отдельный webhook-секрет для него не нужен.

Скрипт печатает адрес сайта, домен админ-панели и одноразовую ссылку первоначальной настройки `https://admin.<домен>/#setup=<токен>`. Сохраните `.env.<имя>`: он нужен для обслуживания стека и восстановления данных. Файлы `.env.*` исключены из Git. Для проверки предварительных условий без создания `.env` и запуска проекта используйте `bash scripts/deploy-instance.sh --dry-run --template manicure --name anna-nails --domain anna.ru`.

## Обслуживание production-проекта

Подставьте то же имя, которое использовали при создании проекта:

````sh
docker compose --env-file .env.anna-nails -p anna-nails -f docker-compose.prod.yml ps
docker compose --env-file .env.anna-nails -p anna-nails -f docker-compose.prod.yml logs --tail=100
docker compose --env-file .env.anna-nails -p anna-nails -f docker-compose.prod.yml up -d --build
```

Чтобы остановить проект, выполните `down` без `-v`, чтобы сохранить базу и загруженные файлы:

````sh
docker compose --env-file .env.anna-nails -p anna-nails -f docker-compose.prod.yml down
```

Перед удалением данных или обновлением сервера сделайте резервные копии PostgreSQL volume и volume `uploaded-media` проекта.

## Монитор сервера

В production монитор устанавливается автоматически командой `scripts/deploy-instance.sh` и доступен по адресу `https://admin.<домен>/ops/`. Логин `ops` и сгенерированный пароль скрипт напечатает после установки; пароль также сохранён в `.env.<имя>`.

Для отдельного ручного запуска (например, вне production-инстанса) создайте защищённый env-файл с `OPS_USER`, `OPS_PASSWORD` (не менее 16 символов) и, при необходимости, `OPS_PORT`, затем запустите:

````sh
docker compose --env-file /путь/к/ops.env -f docker-compose.ops.yml up -d --build
```

Монитор слушает loopback-порт сервера. При публикации через reverse proxy настройте HTTPS и доступ с авторизацией.
