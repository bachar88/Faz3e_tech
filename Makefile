SHELL := /bin/bash
.DEFAULT_GOAL := help
unexport VIRTUAL_ENV

COMPOSE := docker compose -f infra/docker-compose.yml
CLOUDFLARED := cloudflare/cloudflared:2026.12.0
K6 := grafana/k6:2.4.0
UV := uv run --locked
TEST_DATABASE_URL ?= postgresql+asyncpg://faz3a:faz3a@127.0.0.1:5433/faz3a_test

HOST ?= $(FAZ3A_HOST)
PROD := cd faz3a && docker compose -f infra/docker-compose.prod.yml --env-file .env.prod
BASE_URL ?=

.PHONY: help dev down logs test lint migrate openapi seed explain bench admin vapid tunnel loadtest eval-ai \
	env-prod deploy prod-admin prod-logs

help: ## List the targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "  make %-10s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

.env:
	cp .env.example .env
	@echo "Created .env from .env.example"

dev: .env ## Start the database and the API (with reload) on http://localhost:8000, migrated
	$(COMPOSE) up -d --build --wait
	$(COMPOSE) exec -T api alembic upgrade head
	@echo "API:         http://localhost:8000/readyz  (docs at /docs)"
	@echo "Admin console: cd admin && npm run dev, then http://localhost:5173"

down: ## Stop the dev stack (the database volume is kept)
	$(COMPOSE) down

logs: ## Follow the dev stack's logs
	$(COMPOSE) logs -f --tail=200

lint: ## ruff (lint + format check) and mypy on the API
	cd api && $(UV) ruff check .
	cd api && $(UV) ruff format --check .
	cd api && $(UV) mypy

test: .env lint ## lint, then pytest against the compose database (faz3a_test)
	$(COMPOSE) up -d --wait db
	cd api && TEST_DATABASE_URL=$(TEST_DATABASE_URL) $(UV) pytest

openapi: ## Write api/openapi.json (the team frontend's contract) and the admin console's types
	cd api && $(UV) python -m app.export_openapi
	cd admin && npm run gen:api

migrate: ## Apply the database migrations
	$(COMPOSE) exec -T api alembic upgrade head

HELPERS ?= 5000
REQUESTS ?= 1000
seed: ## Replace the simulated helpers and requests: make seed HELPERS=5000 REQUESTS=1000
	@curl -fsS -X POST http://localhost:8000/dev/seed -H 'X-Faz3a: 1' \
	  -H 'Content-Type: application/json' \
	  -d '{"helpers": $(HELPERS), "requests": $(REQUESTS), "replace": true}'; echo

explain: ## EXPLAIN ANALYZE the matching and /pins queries against their budgets
	$(COMPOSE) exec -T api python -m app.dev.explain

bench: ## Latency of GET /pins, POST /requests and accept against their budgets (after make seed)
	$(COMPOSE) exec -T api python -m app.dev.bench

admin: ## Make a user an admin: make admin NICK=<nickname>
	@test -n "$(NICK)" || { echo "Usage: make admin NICK=<nickname>" >&2; exit 2; }
	$(COMPOSE) exec -T api python -m app.cli admin "$(NICK)"

vapid: ## Generate the Web Push (VAPID) keys, to paste into .env once
	$(COMPOSE) exec -T api python -m app.cli vapid

TUNNEL_PORT ?= 4173

tunnel: ## Open an HTTPS quick tunnel to the admin console for the phone (Ctrl+C closes it)
	@echo "Serving port $(TUNNEL_PORT): run 'cd admin && npm run phone' first (or 'npm run dev' with TUNNEL_PORT=5173)." >&2
	@echo "Open the https://....trycloudflare.com address printed below on the phone. Anyone with it reaches dev, so close the tunnel when done." >&2
	docker run --rm -it --add-host=host.docker.internal:host-gateway $(CLOUDFLARED) \
		tunnel --no-autoupdate --url http://host.docker.internal:$(TUNNEL_PORT)

eval-ai: ## Score the AI draft models on api/evals/draft_cases.jsonl (needs the AI keys in .env)
	$(COMPOSE) exec -T api python -m evals.run_eval $(ARGS)

loadtest: ## k6: GET /pins at 50 req/s for 60 s; BASE_URL=https://api.<domain> for the live API
	docker run --rm -i $(if $(BASE_URL),-e BASE_URL=$(BASE_URL),--network faz3a_default) \
		-v $(CURDIR)/loadtest:/scripts:ro $(K6) run /scripts/pins.js

env-prod: ## Write .env.prod with generated secrets: make env-prod DOMAIN=<domain>
	@test -n "$(DOMAIN)" || { echo "Usage: make env-prod DOMAIN=<domain>" >&2; exit 2; }
	cd api && $(UV) python -m app.cli env-prod "$(DOMAIN)" ../.env.prod

deploy: ## Ship the API to the VM, migrate and restart: make deploy HOST=<user>@<vm>
	@test -n "$(HOST)" || { echo "Usage: make deploy HOST=<user>@<vm> (or set FAZ3A_HOST)" >&2; exit 2; }
	infra/deploy.sh "$(HOST)"

prod-admin: ## Make a prod user an admin: make prod-admin HOST=<user>@<vm> NICK=<nickname>
	@test -n "$(HOST)" -a -n "$(NICK)" || { echo "Usage: make prod-admin HOST=<user>@<vm> NICK=<nickname>" >&2; exit 2; }
	ssh "$(HOST)" '$(PROD) exec -T api python -m app.cli admin "$(NICK)"'

prod-logs: ## Follow the prod API's logs: make prod-logs HOST=<user>@<vm>
	@test -n "$(HOST)" || { echo "Usage: make prod-logs HOST=<user>@<vm>" >&2; exit 2; }
	ssh -t "$(HOST)" '$(PROD) logs -f --tail 100 api'
