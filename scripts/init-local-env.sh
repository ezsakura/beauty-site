#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env"

if [[ -e "$ENV_FILE" ]]; then
  printf 'Файл .env уже существует, оставляю его без изменений.\n'
  exit 0
fi

command -v openssl >/dev/null 2>&1 || { printf 'Для генерации секретов необходим openssl.\n' >&2; exit 1; }

tmp_file="$(mktemp "$ROOT/.env.tmp.XXXXXX")"
trap 'rm -f "$tmp_file"' EXIT
cat > "$tmp_file" <<EOF
POSTGRES_DB=beauty
POSTGRES_USER=beauty
DB_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
SETUP_TOKEN=$(openssl rand -hex 24)
SITE_TEMPLATE=manicure
SITE_DOMAIN=localhost
ADMIN_DOMAIN=admin.localhost
COOKIE_SECURE=false
NODE_ENV=development
INSTANCE_NAME=beauty-studio
TELEGRAM_BOT_TOKEN=
BOT_USERNAME=
MAX_BOT_TOKEN=
MAX_BOT_USERNAME=
MAX_WEBHOOK_URL=
MAX_WEBHOOK_SECRET=$(openssl rand -hex 24)
CLIENT_PORT=3000
ADMIN_PORT=3001
OPS_PORT=8088
OPS_USER=admin
OPS_PASSWORD=$(openssl rand -hex 24)
EOF
chmod 600 "$tmp_file"
mv "$tmp_file" "$ENV_FILE"
trap - EXIT
printf 'Создан .env с уникальными секретами.\n'
