#!/usr/bin/env bash
set -euo pipefail
host=${1:?usage: make deploy HOST=<user>@<vm>}
cd "$(dirname "$0")/.."

if [[ ! -f .env.prod ]]; then
  echo "There is no .env.prod yet: run make env-prod DOMAIN=<domain> first." >&2
  exit 1
fi
missing=()
for key in TUNNEL_TOKEN RESEND_API_KEY TURNSTILE_SECRET; do
  grep -q "^$key=." .env.prod || missing+=("$key")
done
if ((${#missing[@]})); then
  echo "Fill these in .env.prod first: ${missing[*]}" >&2
  exit 1
fi

remote=faz3a
compose="docker compose -f infra/docker-compose.prod.yml --env-file .env.prod"
ssh "$host" "mkdir -p $remote && chmod 700 $remote"
rsync -az --delete \
  --exclude .venv --exclude __pycache__ --exclude .pytest_cache --exclude .mypy_cache \
  --exclude .ruff_cache --exclude .hypothesis --exclude '.env*' \
  api infra "$host:$remote/"
rsync -a --chmod=600 .env.prod "$host:$remote/.env.prod"

ssh "$host" "set -e; cd $remote
  $compose build --pull api
  $compose up -d --wait db
  $compose run --rm --no-deps api alembic upgrade head
  $compose up -d --wait --remove-orphans
  docker image prune -f >/dev/null
  $compose ps --format 'table {{.Service}}\t{{.Status}}'"

domain=$(sed -n 's/^COOKIE_DOMAIN=\.//p' .env.prod)
if curl -fsS --max-time 10 "https://api.$domain/readyz"; then
  echo
  echo "Deployed: https://api.$domain answers."
else
  echo "Deployed, but https://api.$domain/readyz didn't answer: check the tunnel's public hostname." >&2
  exit 1
fi
