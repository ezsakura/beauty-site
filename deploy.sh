#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

fail() {
  printf 'Ошибка: %s\n' "$1" >&2
  exit 1
}

env_value() {
  local key="$1"
  sed -n "s/^${key}=//p" .env | head -n 1
}

set_env_value() {
  local key="$1" value="$2" tmp_env
  tmp_env="$(mktemp .env.XXXXXX)"
  awk -v key="$key" -v value="$value" '
    BEGIN { replaced = 0 }
    index($0, key "=") == 1 {
      if (!replaced) print key "=" value
      replaced = 1
      next
    }
    { print }
    END { if (!replaced) print key "=" value }
  ' .env > "$tmp_env"
  chmod 600 "$tmp_env"
  mv -f -- "$tmp_env" .env
}

ask_required() {
  local variable_name="$1" prompt="$2" value
  [[ -t 0 ]] || fail "Не задано обязательное значение $variable_name. Создайте .env с доменами сайта и админки либо запустите скрипт в интерактивном терминале."
  read -r -p "$prompt: " value
  [[ -n "$value" ]] || fail "Поле $variable_name не может быть пустым."
  printf -v "$variable_name" '%s' "$value"
}

valid_domain() {
  [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]
}

valid_port() {
  [[ "$1" =~ ^[0-9]{1,5}$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 ))
}

[[ -f docker-compose.yml && -f Caddyfile && -f backend/Dockerfile && -f frontend-client/Dockerfile && -f frontend-admin/Dockerfile ]] || fail 'Не найдена структура приложения. Запустите deploy.sh из корня клонированного проекта.'
[[ ! -L .env ]] || fail '.env не должен быть символической ссылкой.'
touch .env
chmod 600 .env

install_docker() {
  [[ "$EUID" -eq 0 ]] || fail 'Для установки Docker запустите скрипт от root: sudo bash deploy.sh.'
  command -v apt-get >/dev/null 2>&1 || fail 'Автоустановка Docker поддерживается на Ubuntu и Debian. Установите Docker Engine и Compose plugin вручную.'
  [[ -r /etc/os-release ]] || fail 'Не удалось определить Linux-дистрибутив.'
  . /etc/os-release
  case "${ID:-}" in
    ubuntu|debian) ;;
    *) fail "Автоустановка Docker поддерживается на Ubuntu и Debian; обнаружен ${ID:-unknown}." ;;
  esac
  command -v systemctl >/dev/null 2>&1 || fail 'Для автоустановки Docker требуется systemd. Установите Docker вручную.'

  local repository_id="$ID" codename="${VERSION_CODENAME:-}" architecture
  [[ -n "$codename" ]] || fail 'В /etc/os-release отсутствует VERSION_CODENAME.'
  architecture="$(dpkg --print-architecture)"

  printf 'Устанавливаю Docker Engine и Compose plugin из официального apt-репозитория Docker для %s.\n' "$repository_id"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y ca-certificates curl openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${repository_id}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$architecture" "$repository_id" "$codename" > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
}

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  install_docker
fi

if ! docker info >/dev/null 2>&1; then
  if [[ "$EUID" -eq 0 ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl enable --now docker
  fi
  docker info >/dev/null 2>&1 || fail 'Docker Engine не запущен или нет доступа к Docker socket. Запустите Docker и повторите deploy.sh от пользователя с доступом к Docker.'
fi
command -v openssl >/dev/null 2>&1 || fail 'Не найдена команда openssl. Установите пакет openssl и повторите запуск.'

SITE_DOMAIN="$(env_value SITE_DOMAIN)"
ADMIN_DOMAIN="$(env_value ADMIN_DOMAIN)"
if [[ -z "$SITE_DOMAIN" ]]; then
  ask_required SITE_DOMAIN 'Production-домен сайта, например example.com'
  set_env_value SITE_DOMAIN "$SITE_DOMAIN"
fi
if [[ -z "$ADMIN_DOMAIN" ]]; then
  if [[ -t 0 ]]; then
    read -r -p "Production-домен панели [admin.${SITE_DOMAIN}]: " ADMIN_DOMAIN
    ADMIN_DOMAIN="${ADMIN_DOMAIN:-admin.${SITE_DOMAIN}}"
  else
    ADMIN_DOMAIN="admin.${SITE_DOMAIN}"
  fi
  set_env_value ADMIN_DOMAIN "$ADMIN_DOMAIN"
fi
valid_domain "$SITE_DOMAIN" || fail 'Некорректный SITE_DOMAIN в .env.'
valid_domain "$ADMIN_DOMAIN" || fail 'Некорректный ADMIN_DOMAIN в .env.'
[[ "${SITE_DOMAIN,,}" != "${ADMIN_DOMAIN,,}" ]] || fail 'Домен сайта и панели должны различаться.'

POSTGRES_DB="$(env_value POSTGRES_DB)"
POSTGRES_USER="$(env_value POSTGRES_USER)"
DB_PASSWORD="$(env_value DB_PASSWORD)"
JWT_SECRET="$(env_value JWT_SECRET)"
SETUP_TOKEN="$(env_value SETUP_TOKEN)"
CLIENT_PORT="$(env_value CLIENT_PORT)"
ADMIN_PORT="$(env_value ADMIN_PORT)"

if [[ -z "$POSTGRES_DB" ]]; then POSTGRES_DB=buildcorp; set_env_value POSTGRES_DB "$POSTGRES_DB"; fi
if [[ -z "$POSTGRES_USER" ]]; then POSTGRES_USER=buildcorp; set_env_value POSTGRES_USER "$POSTGRES_USER"; fi
if [[ -z "$DB_PASSWORD" ]]; then DB_PASSWORD="$(openssl rand -hex 32)"; set_env_value DB_PASSWORD "$DB_PASSWORD"; fi
if [[ -z "$JWT_SECRET" ]]; then JWT_SECRET="$(openssl rand -hex 32)"; set_env_value JWT_SECRET "$JWT_SECRET"; fi
if [[ -z "$SETUP_TOKEN" ]]; then SETUP_TOKEN="$(openssl rand -hex 32)"; set_env_value SETUP_TOKEN "$SETUP_TOKEN"; fi
if [[ -z "$CLIENT_PORT" ]]; then CLIENT_PORT=3000; set_env_value CLIENT_PORT "$CLIENT_PORT"; fi
if [[ -z "$ADMIN_PORT" ]]; then ADMIN_PORT=3001; set_env_value ADMIN_PORT "$ADMIN_PORT"; fi

[[ "$POSTGRES_DB" =~ ^[A-Za-z0-9_]+$ ]] || fail 'POSTGRES_DB может содержать только латинские буквы, цифры и нижнее подчеркивание.'
[[ "$POSTGRES_USER" =~ ^[A-Za-z0-9_]+$ ]] || fail 'POSTGRES_USER может содержать только латинские буквы, цифры и нижнее подчеркивание.'
[[ "$DB_PASSWORD" =~ ^[A-Za-z0-9_-]{32,}$ ]] || fail 'DB_PASSWORD должен быть уникальным URL-безопасным секретом длиной не менее 32 символов.'
[[ "$JWT_SECRET" =~ ^[A-Za-z0-9_-]{32,}$ && "$JWT_SECRET" != local-dev-jwt-secret-change-before-deployment ]] || fail 'JWT_SECRET должен быть уникальным URL-безопасным секретом длиной не менее 32 символов.'
[[ "$SETUP_TOKEN" =~ ^[A-Za-z0-9_-]{32,}$ ]] || fail 'SETUP_TOKEN должен быть случайным URL-безопасным секретом длиной не менее 32 символов.'
valid_port "$CLIENT_PORT" || fail 'CLIENT_PORT должен быть числом от 1 до 65535.'
valid_port "$ADMIN_PORT" || fail 'ADMIN_PORT должен быть числом от 1 до 65535.'
[[ "$CLIENT_PORT" != "$ADMIN_PORT" ]] || fail 'CLIENT_PORT и ADMIN_PORT должны различаться.'
[[ "$CLIENT_PORT" != 80 && "$CLIENT_PORT" != 443 && "$ADMIN_PORT" != 80 && "$ADMIN_PORT" != 443 ]] || fail 'CLIENT_PORT и ADMIN_PORT не должны занимать порты Caddy 80/443.'

set_env_value NODE_ENV production
set_env_value COOKIE_SECURE true
chmod 600 .env

export NODE_ENV=production
export COOKIE_SECURE=true
docker compose --profile production config --quiet || fail 'Проверка Docker Compose завершилась ошибкой. Проверьте .env и docker-compose.yml.'

printf 'Собираю приложения и запускаю production-сервисы. Миграции и seed выполняются сервисами Compose.\n'
if ! docker compose --profile production up -d --build --wait --wait-timeout 180; then
  docker compose --profile production logs --tail=100 >&2 || true
  fail 'Сервисы не вышли в готовое состояние за 180 секунд. Проверьте логи выше и устраните ошибку перед повторным запуском.'
fi

printf '\nРазвертывание завершено.\n'
printf 'Сайт:    https://%s\n' "$SITE_DOMAIN"
printf 'Панель:  https://%s\n' "$ADMIN_DOMAIN"
SETUP_REQUIRED="$(docker compose --profile production exec -T backend node -e 'fetch("http://127.0.0.1:3002/api/setup/status").then(response => response.json()).then(status => process.stdout.write(status.setupRequired ? "true" : "false"))')" || fail 'Не удалось проверить состояние первоначальной настройки.'
if [[ "$SETUP_REQUIRED" == true ]]; then
  printf 'Начальная настройка: https://%s/#setup=%s\n' "$SITE_DOMAIN" "$SETUP_TOKEN"
else
  printf 'Первоначальная настройка уже завершена.\n'
fi
printf '\nПроверить сервисы: docker compose --profile production ps\n'
printf 'Посмотреть логи:  docker compose --profile production logs --tail=100\n'
