# Локальные Docker-проекты (Windows)

Инструкции для PowerShell. Все команды `docker compose` запускайте из корня репозитория. Нужны запущенный Docker Desktop и Docker Compose plugin.

## 1. Подготовить окружение

Проверьте, что в корне есть `.env`. Если файла ещё нет, откройте Git Bash или WSL в корне репозитория и выполните:

```sh
bash scripts/init-local-env.sh
```

Скрипт создаёт локальные настройки и секреты, не перезаписывая существующий `.env`. Не публикуйте и не добавляйте этот файл в Git.

## 2. Запустить проект

Укажите уникальное имя проекта. Используйте латинские буквы в нижнем регистре, цифры и дефисы; это имя понадобится для последующих команд.

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up --build -d
```

Docker автоматически выделяет свободные локальные порты для сайта, админки и монитора. Узнать адреса:

```powershell
docker compose -p $project -f docker-compose.dev.yml port client 80
docker compose -p $project -f docker-compose.dev.yml port admin 80
docker compose -p $project -f docker-compose.dev.yml port ops-monitor 8080
```

Откройте показанные адреса в браузере. Для монитора используйте `OPS_USER` и `OPS_PASSWORD` из `.env`.

Для второго одновременного экземпляра задайте другое имя и повторите команды:

```powershell
$project = "salon-two"
docker compose -p $project -f docker-compose.dev.yml up --build -d
docker compose -p $project -f docker-compose.dev.yml port client 80
docker compose -p $project -f docker-compose.dev.yml port admin 80
docker compose -p $project -f docker-compose.dev.yml port ops-monitor 8080
```

Каждое имя `-p` создаёт отдельные контейнеры, сеть, БД PostgreSQL и том загруженных файлов. Число экземпляров ограничено ресурсами компьютера и доступными портами. Переменные из корневого `.env` общие для запусков.

При первом открытии сайт предложит пройти настройку. Для нового экземпляра настройку нужно пройти отдельно.

Посмотреть все Compose-проекты:

```powershell
docker compose ls
```

## 3. Проверить состояние и посмотреть логи

Передайте то же имя, с которым запускали экземпляр:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml ps
docker compose -p $project -f docker-compose.dev.yml logs --tail=100
```

Следить за логами в реальном времени:

```powershell
docker compose -p $project -f docker-compose.dev.yml logs -f
```

Остановить просмотр логов — `Ctrl+C`; контейнеры при этом продолжат работать.

## 4. Перезапустить или обновить

Перезапустить контейнеры, не удаляя данные:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml restart
```

Повторно собрать изменённый код и запустить сервисы:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up --build -d
```

После `restart` порты остаются прежними. После `up --build` контейнеры могут быть пересозданы, поэтому проверьте адреса командами `port` из раздела запуска.

## 5. Остановить и сохранить данные

Остановить и удалить контейнеры/сеть проекта, сохранив его БД и загруженные файлы:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down
```

Запустить его позднее с сохранёнными данными:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up -d
```

## 6. Очистить только БД

Остановите экземпляр и удалите только его том PostgreSQL. Загруженные файлы останутся:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down
docker volume rm "${project}_postgres-dev-data"
```

Следующий `up` создаст пустую БД, применит миграции и выполнит начальное заполнение. Если том уже удалён, Docker сообщит, что он не найден; в этом случае переходите к запуску.

## 7. Полностью очистить один экземпляр

Удалить контейнеры, сеть, БД и загруженные файлы только указанного Compose-проекта:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml down --rmi local --volumes --remove-orphans
```

Это действие необратимо для данных этого экземпляра. Оно также удаляет локально собранные для него образы; базовые образы Docker могут остаться. Данные и образы других проектов не удаляются. Чтобы затем создать экземпляр заново, выполните команды раздела запуска с тем же `$project`.

Не заменяйте имя проекта на другое и не используйте команды очистки Docker всего компьютера, если требуется удалить только один экземпляр.
