# AGENTS.md

Multi-tenant landing-site platform for beauty salons: each client gets one Docker Compose project, PostgreSQL database, and `Site` row keyed by domain. Supported templates: `manicure`, `brows`.

## Repo layout

- `backend/` — Express 4 + Prisma 6 + TypeScript ESM. Nearly all API routes, auth, setup, booking, and notification wiring live in `src/server.ts`; pure logic is extracted into `src/*.ts` with matching `tests/*.test.ts`.
- `frontend-client/` — public React 19/Vite site. Both templates render through `src/ManicureLanding.tsx`; `src/templates/ManicureTemplate.tsx` only re-exports it.
- `frontend-admin/` — admin SPA. Views and editors are in the large `src/App.tsx`; landing-builder defaults live in `src/landingTemplates.ts`.
- `ops-monitor/` — dependency-free Node server with Basic auth; reads the Docker socket and host root.
- Compose: use `docker-compose.dev.yml` locally and `docker-compose.prod.yml` for a deployed instance. Root `docker-compose.yml` is an older variant with legacy `buildcorp` defaults — not the current deployment path.
- There is no root `package.json`/workspace; root `package-lock.json` has no packages. Run npm commands inside each app directory.

## Commands

Local stack (Docker Engine + Compose plugin). The scripts require bash and openssl; on Windows use Git Bash or WSL.

```sh
bash scripts/init-local-env.sh          # requires openssl; creates .env, never overwrites
```

- Run each local stack with a unique Compose project name; Docker assigns free loopback ports:

```powershell
$project = "salon-one"
docker compose -p $project -f docker-compose.dev.yml up --build -d
docker compose -p $project -f docker-compose.dev.yml port client 80
docker compose -p $project -f docker-compose.dev.yml port admin 80
```

- Dev compose auto-runs `migrate` then `seed`. `down` stops a stack and preserves its data. To clear only its database, remove `<project>_postgres-dev-data`; `down -v` removes both database and uploads volumes.
- Vite dev servers (client 3000 / admin 3001) proxy `/api` and `/uploads` to `http://localhost:3002`. Run the backend separately with `npm run dev` (needs `DATABASE_URL`, `JWT_SECRET`). Do not start Vite on 3000/3001 while the compose stack is running.

Backend (`cd backend`):

- `npm run build` = `prisma generate && tsc`. With `rootDir: "."` the entrypoint is `dist/src/server.js`, so `npm start` is `node dist/src/server.js`.
- `npm test` = pure `node:test` unit tests, no DB or network. Single file: `npx tsx --test tests/bookingDecision.test.ts`.
- `npm run db:deploy` applies migrations; `db:push` is for scratch DBs; `db:seed` runs the built `dist/prisma/seed.js` (build first).
- `npm run audit:api` is a stateful API smoke test against a running, freshly seeded backend (`AUDIT_API_URL`, default `http://127.0.0.1:3302`). It creates and mutates data.

Frontends:

- `cd frontend-client && npm run build` (`tsc -b && vite build`); `npm test` runs pure unit tests (single file: `npx tsx --test src/calculator.test.ts`).
- `cd frontend-admin && npm run build`; there are no tests.
- No linter, formatter, or CI is configured; verification is the builds plus these tests.

## Architecture constraints

- Tenant resolution: the `/api` middleware maps `Host` (or `x-tenant-domain`) to a `Site`, strips a leading `admin.`, and stores the site id in AsyncLocalStorage; an unknown domain returns 404. In request code use the extended `prisma` from `src/db.ts` — it injects `siteId` for the models listed in `tenantModels`. A raw `PrismaClient` bypasses scoping; only `prisma/seed.ts` and `scripts/audit-api.mjs` do that — seed sets `siteId` explicitly, while the audit script reads test data directly against the single local site.
- Admin mutations use `requireAdmin` + `requireSameOrigin`, which rejects requests without `X-Requested-With: XMLHttpRequest`. Use the admin `request()` helper in `frontend-admin/src/App.tsx` for new calls, not bare `fetch`.
- Only `manicure` and `brows` are valid template ids; `normalizeTemplateId` silently falls back to `manicure`. Legacy `construction`/`cafe`/`atelier`/`beauty-minimal` strings remain in some frontend types and branches — do not add them as new options.
- Landing defaults and validation are duplicated: canonical `landingPageSchema` and defaults in `backend/src/landing.ts`, builder defaults in `frontend-admin/src/landingTemplates.ts`. Changing section shape or default copy requires updating both.
- `/api/public/content` returns camelCase model fields but rewrites `image_url` and `published_at` to snake_case; admin APIs stay camelCase. Match the actual response when editing client types.
- Booking uses Moscow time (`Europe/Moscow`). Slots use a 30-minute step by default (`nicheSettings.slotStepMinutes`, clamped 5–120), are bounded by per-weekday working hours with the full visit ending before closing, and are limited to one month ahead. Keep date math in Moscow time on both server and `ManicureLanding`.
- User-facing copy, validation errors, and docs are Russian. Keep new UI strings and errors in Russian.
- CSP is configured twice: `helmet` in `backend/src/server.ts` and both `frontend-*/nginx.conf`. Adding external scripts, fonts, or frames requires updating both. Image URLs must be HTTPS or `/uploads/...` (`safeImageUrl`); uploads are ≤8 MB, jpg/png/webp/avif, checked by magic bytes. Trusted proxy hops are 1 in dev and 2 in production.
- Production boot fails unless `JWT_SECRET` is ≥32 chars, `COOKIE_SECURE=true`, and `SETUP_TOKEN` is ≥32 chars. Telegram uses long polling (no webhook); MAX uses `MAX_WEBHOOK_SECRET` and optional `MAX_WEBHOOK_URL`.

## Deployment

- `bash scripts/deploy-instance.sh` is the production path: Ubuntu/Debian, root/sudo, DNS A records for the site and `admin.` domain, ports 80/443 free. It installs Docker/Caddy, writes `.env.<name>`, creates the external `beauty-edge` network, and adds a system Caddy site file. Use `--dry-run` for preflight.
- Maintain a stack with `docker compose --env-file .env.<name> -p <name> -f docker-compose.prod.yml ...`. `down` without `-v` preserves PostgreSQL and `uploaded-media`.
- `.env` and `.env.*` hold secrets and are gitignored; never commit or print them.
- `ops-monitor` mounts the Docker socket and host root read-only, requires `OPS_PASSWORD` ≥16 chars, and is served at `https://admin.<domain>/ops/`.
