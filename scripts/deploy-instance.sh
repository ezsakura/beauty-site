#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
die() { printf 'Ошибка: %s\n' "$*" >&2; exit 1; }

if [[ "${1:-}" == -h || "${1:-}" == --help ]]; then
  echo 'Использование: bash scripts/deploy-instance.sh [--dry-run] [--template manicure|brows] [--name anna-nails] [--domain anna.ru]'
  exit 0
fi
TEMPLATE='' NAME='' DOMAIN='' DRY_RUN=false
ORIGINAL_ARGS=("$@")
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --template)
      (($# >= 2)) || die 'После --template укажите manicure или brows.'
      TEMPLATE="$2"; shift 2 ;;
    --name)
      (($# >= 2)) || die 'После --name укажите имя проекта.'
      NAME="$2"; shift 2 ;;
    --domain)
      (($# >= 2)) || die 'После --domain укажите домен.'
      DOMAIN="$2"; shift 2 ;;
    -h|--help)
      echo 'Использование: sudo bash scripts/deploy-instance.sh [--dry-run] [--template manicure|brows] [--name anna-nails] [--domain anna.ru]'
      exit 0
      ;;
    *) die "Неизвестный аргумент: $1" ;;
  esac
done

if [[ "$EUID" -ne 0 && "$DRY_RUN" != true ]]; then
  command -v sudo >/dev/null 2>&1 || die 'Для установки Docker и Caddy нужны права root. Запустите через sudo.'
  exec sudo -E bash "$ROOT/scripts/deploy-instance.sh" "${ORIGINAL_ARGS[@]}"
fi

if [[ -z "$TEMPLATE" ]]; then
  [[ -t 0 ]] || die 'Укажите --template при запуске без терминала.'
  read -r -p 'Шаблон: 1) Маникюр  2) Ресницы и брови: ' answer
  case "$answer" in 1) TEMPLATE=manicure;; 2) TEMPLATE=brows;; *) die 'Выберите 1 или 2.';; esac
fi
[[ "$TEMPLATE" == manicure || "$TEMPLATE" == brows ]] || die 'Шаблон: manicure или brows.'

if [[ -z "$NAME" ]]; then
  [[ -t 0 ]] || die 'Укажите --name при запуске без терминала.'
  read -r -p 'Латинское имя проекта (например anna-nails): ' NAME
fi
[[ "$NAME" =~ ^[a-z][a-z0-9-]{1,38}$ ]] || die 'Имя проекта должно быть латинским slug длиной 2–39 символов и начинаться с буквы.'

if [[ -z "$DOMAIN" ]]; then
  [[ -t 0 ]] || die 'Укажите --domain при запуске без терминала.'
  read -r -p 'Домен сайта (например anna.ru): ' DOMAIN
fi
DOMAIN="${DOMAIN,,}"
DOMAIN="${DOMAIN%.}"
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ && "$DOMAIN" != localhost && "$DOMAIN" != *.localhost && "$DOMAIN" != *.local ]] || die 'Укажите корректный публичный домен.'

ENV_FILE=".env.$NAME"
[[ ! -e "$ENV_FILE" ]] || die "$ENV_FILE уже существует; выберите другое имя проекта, чтобы не перезаписать настройки."

if [[ "$DRY_RUN" == true ]]; then
  for dependency in docker openssl curl dig df awk ss; do
    command -v "$dependency" >/dev/null 2>&1 || die "Preflight: не найдена команда $dependency."
  done
  docker compose version >/dev/null 2>&1 || die 'Preflight: не найден Docker Compose plugin.'
  docker info >/dev/null 2>&1 || die 'Preflight: Docker Engine недоступен.'
  (( $(df -Pk "$ROOT" | awk 'NR==2 {print $4}') >= 2097152 )) || die 'Preflight: требуется минимум 2 ГБ свободного места.'
  [[ -r /proc/meminfo ]] || die 'Preflight: не удалось проверить RAM.'
  (( $(awk '/MemTotal/ {print $2}' /proc/meminfo) >= 1048576 )) || die 'Preflight: требуется минимум 1 ГБ RAM.'
  command -v ss >/dev/null 2>&1 || die 'Preflight: не удалось проверить занятые порты.'
  if ss -H -ltn '( sport = :80 or sport = :443 )' | grep -q .; then die 'Preflight: порт 80 или 443 занят.'; fi
  printf 'DRY RUN: проверки домена, шаблона и имени пройдены; .env не создавался.\n'
  printf 'Следующий этап установил бы %s на https://%s (панель https://admin.%s, монитор https://admin.%s/ops/).\n' "$TEMPLATE" "$DOMAIN" "$DOMAIN" "$DOMAIN"
  exit 0
fi

[[ -r /etc/os-release ]] || die 'Не удалось определить Linux-дистрибутив.'
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in ubuntu|debian) ;; *) die 'Автоматическая установка поддерживается на Ubuntu и Debian.';; esac
command -v apt-get >/dev/null 2>&1 || die 'Не найден apt-get; автоматическая установка поддерживается на Ubuntu и Debian.'
command -v systemctl >/dev/null 2>&1 || die 'Для автозапуска Docker и Caddy требуется systemd.'
[[ -n "${VERSION_CODENAME:-}" ]] || die 'В /etc/os-release отсутствует VERSION_CODENAME.'

printf 'Устанавливаю системные зависимости и проверяю Docker, Caddy и домен.\n'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg openssl dnsutils iproute2

install -m 0755 -d /etc/apt/keyrings
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  architecture="$(dpkg --print-architecture)"
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$architecture" "$ID" "$VERSION_CODENAME" > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
docker info >/dev/null 2>&1 || die 'Docker Engine не запустился.'
docker compose version >/dev/null 2>&1 || die 'Не удалось установить Docker Compose plugin.'

if ! dpkg-query -W -f='${Status}' caddy 2>/dev/null | grep -q 'install ok installed'; then
  curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
  chmod a+r /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
  printf 'deb [signed-by=/etc/apt/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main\n' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

HTTP_LISTENERS="$(ss -H -ltnp '( sport = :80 or sport = :443 )')"
if [[ -n "$HTTP_LISTENERS" ]] && grep -Fv 'users:(("caddy",' <<<"$HTTP_LISTENERS" >/dev/null; then
  die 'Порт 80 или 443 занят процессом, отличным от Caddy. Освободите веб-порты или используйте отдельный сервер; скрипт не будет менять существующий веб-сервер.'
fi
if docker ps --format '{{.Ports}}' | grep -Eq '(^|, )([0-9.]+:)?(80|443)->'; then
  die 'Docker-контейнер уже занимает порты 80/443. Освободите их для HTTPS Caddy.'
fi

(( $(df -Pk "$ROOT" | awk 'NR==2 {print $4}') >= 2097152 )) || die 'Требуется минимум 2 ГБ свободного места.'
(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) >= 1048576 )) || die 'Требуется минимум 1 ГБ RAM.'

SERVER_IP="$(curl -4 -fsS --max-time 8 https://api.ipify.org)" || die 'Не удалось определить внешний IPv4 сервера.'
printf '\nВнешний IP сервера: %s\n' "$SERVER_IP"
printf 'До продолжения создайте у регистратора две DNS A-записи:\n  %s → %s\n  admin.%s → %s\n' "$DOMAIN" "$SERVER_IP" "$DOMAIN" "$SERVER_IP"
if [[ -t 0 ]]; then
  read -r -p 'DNS-записи уже настроены? Нажмите Enter для проверки или Ctrl+C для выхода. '
fi
resolve_a() { dig +short A "$1" | grep -E '^[0-9.]+$' | sort -u; }
IPS="$(resolve_a "$DOMAIN")"
grep -Fxq "$SERVER_IP" <<<"$IPS" || die "Запись $DOMAIN пока не указывает на $SERVER_IP (получено: ${IPS:-нет записи}). Настройте DNS и запустите скрипт повторно."
ADMIN_IPS="$(resolve_a "admin.$DOMAIN")"
grep -Fxq "$SERVER_IP" <<<"$ADMIN_IPS" || die "Запись admin.$DOMAIN пока не указывает на $SERVER_IP (получено: ${ADMIN_IPS:-нет записи}). Настройте DNS и запустите скрипт повторно."

[[ -t 0 ]] || die 'Первый запуск требует интерактивного терминала для подтверждения.'
printf '\nБудет создан проект %s: шаблон %s, сайт https://%s, панель https://admin.%s.\n' "$NAME" "$TEMPLATE" "$DOMAIN" "$DOMAIN"
read -r -p 'Продолжить установку? [1 — Да / 2 — Отмена]: ' confirm
[[ "$confirm" == 1 ]] || die 'Отменено.'

TELEGRAM_BOT_TOKEN=''
MAX_BOT_TOKEN=''
read -r -s -p 'Токен Telegram-бота (необязательно, Enter — настроить позже): ' TELEGRAM_BOT_TOKEN
printf '\n'
read -r -s -p 'Токен MAX-бота (необязательно, Enter — настроить позже): ' MAX_BOT_TOKEN
printf '\n'

# Если UFW уже включён, разрешаем входящие HTTP/HTTPS для получения сертификатов.
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
fi

systemctl enable --now caddy
mkdir -p /etc/caddy/sites
if ! grep -Fq 'import /etc/caddy/sites/*.caddy' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/sites/*.caddy\n' >> /etc/caddy/Caddyfile
fi

port_available() { ! ss -H -ltn "sport = :$1" | grep -q .; }
CLIENT_PORT=
for _ in {1..100}; do
  candidate=$((20000 + RANDOM % 39996))
  if port_available "$candidate" && port_available "$((candidate + 1))" && port_available "$((candidate + 2))"; then
    CLIENT_PORT="$candidate"
    break
  fi
done
[[ -n "$CLIENT_PORT" ]] || die 'Не удалось подобрать свободные порты для сайта и панели.'
ADMIN_PORT=$((CLIENT_PORT + 1))
OPS_PORT=$((CLIENT_PORT + 2))
DB="${NAME//-/_}"
cat > "$ENV_FILE" <<ENV_EOF
POSTGRES_DB=$DB
POSTGRES_USER=$DB
INSTANCE_NAME=$NAME
DB_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
SETUP_TOKEN=$(openssl rand -hex 24)
SITE_TEMPLATE=$TEMPLATE
SITE_DOMAIN=$DOMAIN
ADMIN_DOMAIN=admin.$DOMAIN
TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN
BOT_USERNAME=
MAX_BOT_TOKEN=$MAX_BOT_TOKEN
MAX_BOT_USERNAME=
MAX_WEBHOOK_URL=https://$DOMAIN/api/max/webhook
MAX_WEBHOOK_SECRET=$(openssl rand -hex 24)
CLIENT_PORT=$CLIENT_PORT
ADMIN_PORT=$ADMIN_PORT
OPS_PORT=$OPS_PORT
OPS_USER=ops
OPS_PASSWORD=$(openssl rand -hex 24)
COOKIE_SECURE=true
NODE_ENV=production
ENV_EOF
chmod 600 "$ENV_FILE"

if ! docker network inspect beauty-edge >/dev/null 2>&1; then docker network create beauty-edge >/dev/null; fi
compose=(docker compose --env-file "$ENV_FILE" -p "$NAME" -f docker-compose.prod.yml)
"${compose[@]}" config --quiet || die 'Ошибка в Compose-конфигурации.'
printf '\nСобираю приложение и запускаю сервисы.\n'
if ! "${compose[@]}" up -d --build --wait --wait-timeout 240; then
  "${compose[@]}" logs --tail=100 >&2 || true
  die 'Сервисы не прошли проверку готовности; проверьте логи выше.'
fi

cat > "/etc/caddy/sites/$NAME.caddy" <<EOF
$DOMAIN {
  encode zstd gzip
  reverse_proxy 127.0.0.1:$CLIENT_PORT
}
admin.$DOMAIN {
  encode zstd gzip
  @ops-root path /ops
  redir @ops-root /ops/ 308
  handle_path /ops/* {
    reverse_proxy 127.0.0.1:$OPS_PORT
  }
  reverse_proxy 127.0.0.1:$ADMIN_PORT
}
EOF
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || die 'Caddy не принял конфигурацию доменов.'
systemctl reload caddy || die 'Не удалось перезагрузить Caddy.'

SETUP_TOKEN="$(awk -F= '$1 == "SETUP_TOKEN" {print $2}' "$ENV_FILE")"
OPS_PASSWORD="$(awk -F= '$1 == "OPS_PASSWORD" {print $2}' "$ENV_FILE")"
printf '\nРазвёртывание завершено. Caddy автоматически выпустит HTTPS-сертификаты.\n'
printf 'Сайт: %s\nПанель: https://admin.%s\n' "https://$DOMAIN" "$DOMAIN"
printf 'Монитор сервера: https://admin.%s/ops/\nЛогин OPS: ops\nПароль OPS сохранён в .env-файле %s\n' "$DOMAIN" "$ENV_FILE"
printf 'Первоначальная настройка: https://admin.%s/#setup=%s\n' "$DOMAIN" "$SETUP_TOKEN"
printf 'Статус: docker compose --env-file %s -p %s -f docker-compose.prod.yml ps\n' "$ENV_FILE" "$NAME"
printf 'Секреты сохранены в %s (не удаляйте этот файл).\n' "$ENV_FILE"
