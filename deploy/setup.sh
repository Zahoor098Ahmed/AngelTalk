#!/usr/bin/env bash
# Runs on the VPS (as root). First time: installs Docker and asks for the secrets. Later: just updates the API.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

say() { printf '\n\033[1;32m%s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Run this as root."

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker..."
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "Docker Compose is missing. Install the docker-compose-plugin package."

# never take the web ports away from another website on this server
if ! docker compose ps --status running --services 2>/dev/null | grep -qx caddy; then
  if ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    ss -ltnp '( sport = :80 or sport = :443 )'
    die "Another website already uses port 80/443 on this server (shown above). Nothing was changed."
  fi
fi

if [ ! -f .env ]; then
  read -rp "Server address, without https:// (example: srv123456.hstgr.cloud): " domain
  domain="${domain#https://}"; domain="${domain#http://}"; domain="${domain%%/*}"
  [[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "That is not a valid address."
  echo "API_DOMAIN=$domain" > .env
fi

if [ ! -f backend.env ]; then
  say "The next answers stay on this server only. Passwords are not shown while you type or paste."
  read -rsp "MongoDB Atlas link (mongodb+srv://...): " mongo; echo
  [[ "$mongo" =~ ^mongodb(\+srv)?://[^/]+ ]] || die "That is not a MongoDB link."
  # the live app gets its own database, so tests on the laptop never touch parents' accounts
  base="$(printf '%s' "$mongo" | sed -E 's#^(mongodb(\+srv)?://[^/?]+).*#\1#')"
  query=""; [[ "$mongo" == *\?* ]] && query="?${mongo#*\?}"
  read -rp "Email that sends password codes (Enter to skip for now): " smtp_user
  smtp_pass=""
  if [ -n "$smtp_user" ]; then read -rsp "Password of that email: " smtp_pass; echo; fi
  admin_pass="$(openssl rand -hex 12)"
  {
    echo "MONGO_URI=${base}/angeltalk_live${query}"
    echo "JWT_ACCESS_SECRET=$(openssl rand -hex 32)"
    echo "JWT_REFRESH_SECRET=$(openssl rand -hex 32)"
    echo "JWT_PIN_SECRET=$(openssl rand -hex 32)"
    echo "ADMIN_EMAIL=angeltalkadmin@angeltalk.sa"
    echo "ADMIN_PASSWORD=$admin_pass"
    # testing phase: no code for a forgotten password. Before real families use the app: set it to false, fill in SMTP_*, run setup.sh again
    echo "PASSWORD_RESET_WITHOUT_CODE=true"
    if [ -n "$smtp_user" ]; then
      echo "SMTP_HOST=smtp.hostinger.com"
      echo "SMTP_PORT=465"
      echo "SMTP_USER=$smtp_user"
      echo "SMTP_PASS=$smtp_pass"
    fi
  } > backend.env.new
  mv backend.env.new backend.env
  say "Admin panel password (write it down, it is also in $(pwd)/backend.env): $admin_pass"
fi

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
fi

say "Building and starting (a few minutes the first time)..."
docker compose up -d --build --remove-orphans

. ./.env
for _ in $(seq 1 40); do
  if curl -fsS -m 5 "https://$API_DOMAIN/health" >/dev/null 2>&1; then
    say "DONE. The server is live: https://$API_DOMAIN/health"
    exit 0
  fi
  sleep 3
done

docker compose logs --tail 15 backend caddy
cat <<MSG

Not reachable yet. The usual reasons:
 - "Cannot reach the production database": in MongoDB Atlas > Network Access, add this server's IP: $(curl -4 -fsS -m 5 https://ifconfig.me || echo '?')
 - certificate errors: $API_DOMAIN does not point to this server, or the VPS firewall blocks ports 80 and 443.
Fix it and run: bash setup.sh
MSG
exit 1
