**English** · [Polski](DEPLOY_PL.md)

# Deploying Agents Project

A complete guide to running Agents Project on your own server: from a blank machine, through TLS, email and file storage, to monitoring, backups, upgrades and disaster recovery.

> [!NOTE]
> This document explains **how to deploy** the application. On-call procedures (what to do for each alert, security incidents, secret rotation) live in the [runbook](docs/runbook.md), and day-to-day administration (users, agents, keys) in the [admin guide](docs/podrecznik-administratora.md). Both are in Polish.

## Table of contents

- [Overview](#overview)
- [Requirements](#requirements)
- [Quick start (TL;DR)](#quick-start-tldr)
- [Step-by-step installation](#step-by-step-installation)
  - [1. Prepare the server](#1-prepare-the-server)
  - [2. Get the code](#2-get-the-code)
  - [3. Configuration and secrets](#3-configuration-and-secrets)
  - [4. DNS and TLS](#4-dns-and-tls)
  - [5. Start the stack](#5-start-the-stack)
  - [6. First administrator](#6-first-administrator)
  - [7. Verify](#7-verify)
- [Configuration reference](#configuration-reference)
- [File storage: disk or S3](#file-storage-disk-or-s3)
- [Email](#email)
- [Reverse proxy and networking](#reverse-proxy-and-networking)
- [Push relay (optional)](#push-relay-optional)
- [Monitoring and observability](#monitoring-and-observability)
- [Backups and restore](#backups-and-restore)
- [Upgrades and rollback](#upgrades-and-rollback)
- [Scaling and performance](#scaling-and-performance)
- [Hardening checklist](#hardening-checklist)
- [Troubleshooting](#troubleshooting)
- [Appendix: Docker images](#appendix-docker-images)

---

## Overview

Production is a single server running Docker Compose. All images are built from this repository and do not depend on any cloud provider.

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| C
  AG[AI agents<br/>REST · MCP · SSE] -->|HTTPS + API key| C
  subgraph Server["Server (docker compose)"]
    C[caddy<br/>TLS, HSTS] -->|/*| W[web<br/>Next.js 15]
    C -->|/api/v1/stream<br/>/api/v1/mcp| A
    W -->|/api/*| A[api<br/>NestJS 11]
    A --> PG[(postgres 17)]
    A --> R[(redis 7)]
    WK[worker<br/>outbox, webhooks, cron] --> PG
    WK --> R
    M[migrate<br/>one-off] --> PG
  end
  WK -->|HTTPS webhooks| EXT[Agent systems]
  A -->|SMTP| MAIL[Mail server]
```

| Container  | Image / source                   | Role                                                                     | Persistent data       |
| ---------- | -------------------------------- | ------------------------------------------------------------------------ | --------------------- |
| `caddy`    | `caddy:2-alpine`                 | TLS from Let's Encrypt, HSTS, compression, proxy. Only ports: 80 and 443 | `caddy_data`          |
| `web`      | `apps/web/Dockerfile`            | The UI (Next.js standalone); forwards `/api/*` to `api`                  | none                  |
| `api`      | `apps/api/Dockerfile`            | REST `/api/v1`, SSE, MCP server, OpenAPI at `/api/v1/docs`               | `uploads` (with `fs`) |
| `worker`   | same image as `api`              | Event outbox, webhooks (BullMQ), trash cleanup, emails                   | none                  |
| `migrate`  | same image as `api`              | SQL migrations on every start; `api` and `worker` wait for it            | none                  |
| `postgres` | `postgres:17-alpine`             | Database and event log (`events`)                                        | `pgdata`              |
| `redis`    | `redis:7-alpine` (AOF, password) | Queues, SSE pub/sub, rate limits                                         | `redisdata`           |

An optional monitoring stack (`docker-compose.observability.yml`) adds Prometheus, Alertmanager, Grafana, Jaeger, GlitchTip and exporters. See [Monitoring](#monitoring-and-observability).

## Requirements

| Resource | Minimum                                     | With monitoring          | Notes                                              |
| -------- | ------------------------------------------- | ------------------------ | -------------------------------------------------- |
| CPU      | 2 vCPU                                      | 2–4 vCPU                 | Building images on the server is the heaviest step |
| RAM      | 4 GB                                        | 8 GB                     |                                                    |
| Disk     | 40 GB SSD                                   | 60 GB SSD                | Plus space for files when `STORAGE_DRIVER=fs`      |
| OS       | Linux x86_64 or arm64                       |                          | e.g. Ubuntu 24.04 LTS, Debian 12                   |
| Software | Docker Engine 24+, Compose v2, git, openssl |                          |                                                    |
| Network  | Public IP, ports 80 and 443                 |                          | Port 80 is needed to issue the certificate         |
| External | A domain, an SMTP server                    | An S3 bucket for backups | S3/R2 for files is optional                        |

Target performance on such a server: **API p95 < 200 ms with 25 concurrent agents** (measured: 45.6 ms, see [load tests](docs/testy-obciazeniowe.md)).

## Quick start (TL;DR)

For people who know Docker. Every step is explained below.

```bash
git clone <repository-url> /opt/agents-project && cd /opt/agents-project
git checkout v1.0.0
cp .env.prod.example .env.prod && chmod 600 .env.prod
# fill in .env.prod: DOMAIN, POSTGRES_PASSWORD, REDIS_PASSWORD, API_KEY_PEPPER, SMTP_URL, MAIL_FROM
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api \
  node dist/cli/create-admin.js --email admin@example.com --name "First Last"
curl -fsS https://<DOMAIN>/api/v1/health/ready
```

## Step-by-step installation

### 1. Prepare the server

1. Install Docker Engine and the Compose plugin following the [official instructions](https://docs.docker.com/engine/install/) for your distribution. Check: `docker compose version`.
2. Firewall: open only **22** (SSH), **80** and **443**. Example with `ufw`:

   ```bash
   sudo ufw default deny incoming && sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
   ```

   > [!WARNING]
   > Docker publishes ports bypassing `ufw` rules. The production file deliberately publishes only Caddy's ports, and the monitoring dashboards listen on `127.0.0.1` only. Do not add `ports:` to `postgres` or `redis`.

3. SSH: key-only login (`PasswordAuthentication no`), no root login.
4. Enable automatic OS security updates (e.g. `unattended-upgrades`).

### 2. Get the code

```bash
sudo mkdir -p /opt/agents-project && sudo chown "$USER" /opt/agents-project
git clone <repository-url> /opt/agents-project
cd /opt/agents-project
git fetch --tags && git checkout v1.0.0   # always deploy a tagged release, not the main branch
```

### 3. Configuration and secrets

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
```

Generate each secret separately (hex is safe in URLs and YAML):

```bash
for v in POSTGRES_PASSWORD REDIS_PASSWORD API_KEY_PEPPER BACKUP_PASSPHRASE; do echo "$v=$(openssl rand -hex 32)"; done
```

Minimum set to start:

| Variable            | Example                                      | Description                                                    |
| ------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| `DOMAIN`            | `projects.example.com`                       | The app's domain; Caddy issues a certificate for it            |
| `POSTGRES_PASSWORD` | `openssl rand -hex 32`                       | Database password                                              |
| `REDIS_PASSWORD`    | `openssl rand -hex 32`                       | Redis password                                                 |
| `API_KEY_PEPPER`    | `openssl rand -hex 32` (min. 32 characters)  | HMAC for API keys; encryption key for webhook and TOTP secrets |
| `SMTP_URL`          | `smtps://user:password@smtp.example.com:465` | Email: invitations, password resets, notifications             |
| `MAIL_FROM`         | `"Agents Project <no-reply@example.com>"`    | Sender address                                                 |

> [!CAUTION]
> **Store `API_KEY_PEPPER` and `BACKUP_PASSPHRASE` in a password vault off the server as well.** Changing or losing the pepper invalidates every agent API key, every webhook secret and every user's two-factor setup. Without the backup passphrase, backups are useless.

Full list of variables: [Configuration reference](#configuration-reference).

### 4. DNS and TLS

1. Create an `A` record (and `AAAA` if the server has IPv6) for `DOMAIN` pointing to the server. Set **TTL to 300 s** so you can switch traffic within minutes when restoring the server.
2. Check propagation: `dig +short projects.example.com`.
3. Caddy issues and renews the certificate automatically (Let's Encrypt, HTTP-01 challenge on port 80). The configuration is in the [`Caddyfile`](Caddyfile): one-year HSTS, zstd/gzip compression, and `/api/v1/stream` (SSE) and `/api/v1/mcp` go straight to the API without buffering.

### 5. Start the stack

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Start order is enforced by `depends_on`: `postgres` and `redis` (healthchecks) → `migrate` (must exit successfully) → `api` and `worker` → `web` → `caddy`. The first image build takes 5–15 minutes.

Progress and logs:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
docker compose -f docker-compose.prod.yml --env-file .env.prod logs -f migrate api worker caddy
```

A handy alias (also used in the runbook):

```bash
alias dc='docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod'
```

### 6. First administrator

Create the account from the command line right after the stack starts:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api \
  node dist/cli/create-admin.js --email admin@example.com --name "First Last"
```

The password is taken from `ADMIN_PASSWORD` (if you pass `-e ADMIN_PASSWORD=…`) or generated and printed once. On first login the administrator, like every user, enables two-factor authentication (TOTP) and saves the recovery codes.

> [!IMPORTANT]
> While the database is empty, the app shows a first-administrator wizard at `/welcome` and closes it for good once the first account exists. The wizard can require a `SETUP_TOKEN`, but the current `docker-compose.prod.yml` **does not pass this variable** to the `api` container. So create the administrator with the command above right after startup, before sharing the address with anyone. If you prefer the wizard, add `SETUP_TOKEN: ${SETUP_TOKEN}` to the `environment` section of the `api` service and set a value of at least 8 characters in `.env.prod`.

Invite everyone else from the app: **Administracja → Użytkownicy** (Administration → Users), either by email invitation or as an account with a temporary password.

### 7. Verify

```bash
curl -fsS https://projects.example.com/api/v1/health          # liveness
curl -fsS https://projects.example.com/api/v1/health/ready    # readiness: {"database":true,"redis":true,...}
curl -sI http://projects.example.com | head -1                # expect a redirect to https
```

Then, in a browser: log in, set up TOTP, create a project and a task, and send a test invitation (check the spam folder too). The API reference should be available at `https://projects.example.com/api/v1/docs`.

Full pre-launch checklist (in Polish): [admin guide](docs/podrecznik-administratora.md#lista-kontrolna-uruchomienia).

## Configuration reference

`docker-compose.prod.yml` reads variables from `.env.prod` and passes them to the `api` and `worker` containers. Annotated template: [`.env.prod.example`](.env.prod.example).

### Application

| Variable                 | Default                                          | Required | Description                                                                                           |
| ------------------------ | ------------------------------------------------ | :------: | ----------------------------------------------------------------------------------------------------- |
| `DOMAIN`                 |                                                  |    ✅    | Domain; used for `WEB_ORIGIN=https://$DOMAIN` (CSRF protection) and the Caddy certificate             |
| `APP_VERSION`            | `1.0.0`                                          |          | Version reported in metrics, traces and GlitchTip                                                     |
| `POSTGRES_PASSWORD`      |                                                  |    ✅    | Password of the `ap` Postgres user                                                                    |
| `REDIS_PASSWORD`         |                                                  |    ✅    | Redis password                                                                                        |
| `API_KEY_PEPPER`         |                                                  |    ✅    | Min. 32 characters. HMAC for API keys and recovery codes; encryption key for webhook and TOTP secrets |
| `SMTP_URL`               |                                                  |    ✅    | `smtp://` or `smtps://user:password@host:port`                                                        |
| `MAIL_FROM`              | `Agents Project <no-reply@agents-project.local>` |          | Sender                                                                                                |
| `SESSION_TTL_DAYS`       | `14`                                             |          | Session expiry after inactivity (days)                                                                |
| `SESSION_MAX_DAYS`       | `30`                                             |          | Absolute session lifetime from login (days)                                                           |
| `AGENT_RATE_LIMIT`       | `120`                                            |          | Requests per minute per API key                                                                       |
| `AGENT_WRITE_RATE_LIMIT` | `30`                                             |          | Writes per minute per API key                                                                         |
| `AGENT_IP_RATE_LIMIT`    | `3000`                                           |          | Requests per minute across all keys from a single IP address                                          |

### File storage

| Variable                         | Default          | Description                                                          |
| -------------------------------- | ---------------- | -------------------------------------------------------------------- |
| `STORAGE_DRIVER`                 | `fs`             | `fs`: the `uploads` volume; `s3`: any S3 (AWS, R2, MinIO, SeaweedFS) |
| `S3_ENDPOINT`                    |                  | e.g. `https://<account>.r2.cloudflarestorage.com`                    |
| `S3_BUCKET`                      | `agents-project` |                                                                      |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` |                  | Bucket credentials                                                   |

### Backups (`scripts/backup.sh`)

| Variable                                                     | Default | Description                                                          |
| ------------------------------------------------------------ | ------- | -------------------------------------------------------------------- |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET` |         | A separate bucket, ideally with a different provider than the server |
| `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`               |         |                                                                      |
| `BACKUP_S3_FORCE_PATH_STYLE`                                 | `false` | `true` for MinIO and some S3 providers                               |
| `BACKUP_PASSPHRASE`                                          |         | AES-256-GCM encryption passphrase. **Keep a copy in a vault.**       |
| `BACKUP_RETENTION_DAYS`                                      | `30`    | The newest backup is never deleted                                   |

### Monitoring (empty = disabled)

| Variable                                                                  | Value for `docker-compose.observability.yml` | Description                                |
| ------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------ |
| `METRICS_PORT`                                                            | `9464`                                       | Prometheus metrics from `api` and `worker` |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                             | `http://jaeger:4318`                         | OpenTelemetry traces                       |
| `SENTRY_DSN`                                                              | `http://<key>@glitchtip:8000/<id>`           | Errors to GlitchTip (Sentry SDK)           |
| `GRAFANA_ADMIN_PASSWORD`, `GLITCHTIP_DB_PASSWORD`, `GLITCHTIP_SECRET_KEY` |                                              | Monitoring stack secrets                   |

### Advanced variables

These have safe defaults in code ([`apps/api/src/config.ts`](apps/api/src/config.ts)). `docker-compose.prod.yml` does not pass them; to change them, add them to the `environment` of the `api` and `worker` services.

| Variable                 | Default                            | Description                                                           |
| ------------------------ | ---------------------------------- | --------------------------------------------------------------------- |
| `SETUP_TOKEN`            | none                               | Token required by the `/welcome` wizard (min. 8 characters)           |
| `AUTH_RATE_LIMIT`        | `10`                               | Login, reset and invitation attempts per minute from one IP           |
| `LOGIN_LOCKOUT_ATTEMPTS` | `10`                               | Failed logins before a 15-minute account lockout                      |
| `TRUST_PROXY`            | `loopback, linklocal, uniquelocal` | Which proxies to trust when reading the client IP (`X-Forwarded-For`) |
| `WEBHOOK_ALLOW_PRIVATE`  | `false` in production              | Allows webhooks to private addresses (trusted networks only)          |
| `REDIS_PREFIX`           | `ap`                               | Redis key prefix (multiple instances on one Redis)                    |
| `WEBHOOK_TIMEOUT_MS`     | `10000`                            | Timeout for a single webhook delivery                                 |

## File storage: disk or S3

- **`fs` (default)**: files live on the `uploads` volume shared by `api` and `worker`. Simplest option; `scripts/backup.sh` archives the volume together with the database.
- **`s3`**: any S3-compatible service. Set `STORAGE_DRIVER=s3` and the `S3_*` variables. **Enable versioning** on the bucket plus a lifecycle rule that expires old versions (e.g. after 30 days): that is your file backup, because with S3 `backup.sh` only backs up the database.

Files are always served through the API after a permission check; the bucket does not need to (and should not) be public. Maximum file size: 25 MB.

## Email

The app sends: invitations (link valid for 72 h), password resets (1 h), digests of unread notifications, and reminders about expiring API keys. Requirements:

- `SMTP_URL` with TLS (`smtps://…:465`, or `smtp://…:587` with STARTTLS at your provider).
- A sender domain with correct **SPF, DKIM and DMARC** records, otherwise messages end up in spam.
- Test: invite yourself on a second address and check that the link works.

## Reverse proxy and networking

By default the bundled Caddy terminates TLS and is the only entry point. If you already run your own proxy (Nginx, Traefik, a load balancer), remove the `caddy` service and route traffic to `web:3000`, and directly to `api:4000` for the streaming paths. Requirements:

| Path                                   | Target     | Requirement                                                   |
| -------------------------------------- | ---------- | ------------------------------------------------------------- |
| `/api/v1/stream`                       | `api:4000` | SSE: buffering and compression off, long read timeout (≥ 1 h) |
| `/api/v1/mcp`                          | `api:4000` | Streamable HTTP: buffering off                                |
| `/*` (everything else, incl. `/api/*`) | `web:3000` | Plain proxy; Next.js forwards `/api/*` to the API             |

Nginx example:

```nginx
location ~ ^/api/v1/(stream|mcp)$ {
    proxy_pass http://api:4000;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
    gzip off;
}
location / {
    proxy_pass http://web:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 30m;
}
```

Further notes:

- Set a `Strict-Transport-Security` header and redirect HTTP → HTTPS. Session cookies carry the `Secure` flag (`COOKIE_SECURE=true`).
- The client IP is read from `X-Forwarded-For` only when the request comes from a trusted proxy (`TRUST_PROXY`). Add proxies outside private networks there, otherwise login rate limits and API-key IP allowlists will see the proxy's address.
- State-changing requests must carry an `Origin` header matching `https://$DOMAIN`. The app will not work under a domain or path other than `DOMAIN`.

## Push relay (optional)

Push notifications reach Apple either directly from the server (the .p8 key saved in the panel, the default) or through the app publisher's push relay, `agents-project-push-api` (ADR-031). The publisher (Pakumi) runs the relay. Another organization's server only gets a URL and an `ap_rly_` key from the publisher and enters them in **Administration → Mobile app → Notifications → Via push relay**.

On the publisher's server the relay runs in the same `docker-compose.prod.yml` under the `push` profile, with no published ports (`http://push-api:4100` on the Docker network). A plain `dc up -d --build` neither builds nor starts it.

| Variable (`.env.prod`) | Description                                                         |
| ---------------------- | ------------------------------------------------------------------- |
| `PUSH_APNS_KEY_ID`     | Key ID of the publisher's .p8 key                                   |
| `PUSH_APNS_TEAM_ID`    | Team ID of the publisher's Apple Developer account                  |
| `PUSH_APNS_BUNDLE_ID`  | App Bundle ID (APNs topic; relay clients cannot choose it)          |
| `PUSH_KEY_PEPPER`      | `openssl rand -base64 48`; changing it invalidates every client key |

Files in `deploy/push/` (kept out of git, `chown 1000:1000`, `chmod 600`): `apns-key.p8` and `clients.json`. Rollout, client keys and switching step by step: [runbook, section 11](docs/runbook.md#przekaznik-push) (Polish).

## Monitoring and observability

The whole stack runs on the server with no external services:

| Tool         | Purpose                                                                      | URL (through SSH tunnel) |
| ------------ | ---------------------------------------------------------------------------- | ------------------------ |
| Grafana      | "Agents Project" dashboard: p95, traffic, errors, outbox, webhooks, Postgres | http://localhost:3001    |
| Prometheus   | Metrics and 12 alert rules ([`alerts.yml`](deploy/observability/alerts.yml)) | http://localhost:9090    |
| Alertmanager | Alert emails and silences                                                    | http://localhost:9093    |
| Jaeger       | Request traces (API → Postgres/Redis)                                        | http://localhost:16686   |
| GlitchTip    | HTTP 500 errors and failed worker jobs with stack traces                     | http://localhost:8001    |

Setup:

1. Alertmanager: copy the template and fill in SMTP and the recipient:

   ```bash
   cp deploy/observability/alertmanager.example.yml deploy/observability/alertmanager.yml
   printf '%s' 'smtp-password' > deploy/observability/smtp_password && chmod 600 deploy/observability/smtp_password
   sudo mkdir -p /var/lib/node_exporter/textfile    # backup status metrics
   ```

2. In `.env.prod` set `METRICS_PORT=9464`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318` and the Grafana and GlitchTip secrets.
3. Start with both Compose files:

   ```bash
   docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod up -d --build
   ```

4. Tunnel to the dashboards (all of them listen on the server's `127.0.0.1` only):

   ```bash
   ssh -L 3001:localhost:3001 -L 8001:localhost:8001 -L 9090:localhost:9090 -L 9093:localhost:9093 -L 16686:localhost:16686 admin@server
   ```

5. GlitchTip: create an admin (`dc exec glitchtip ./manage.py createsuperuser`), an organization and a Node project, then set the DSN as `SENTRY_DSN=http://<key>@glitchtip:8000/<id>` and run `dc up -d api worker`.
6. Test alerting: `dc exec alertmanager amtool alert add test severity=warning --alertmanager.url=http://localhost:9093`.

Cookies, `Authorization` headers, request bodies and SQL parameter values are never sent to GlitchTip or traces. What to do for each alert: [runbook, Alerts section](docs/runbook.md#alerty) (in Polish).

Health endpoints for external uptime monitoring (e.g. Uptime Kuma, Better Stack):

| Endpoint                   | Meaning                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `GET /api/v1/health`       | The API process is alive (used by the image `HEALTHCHECK`)          |
| `GET /api/v1/health/ready` | Readiness: database and Redis; 503 with a `checks` field on failure |

## Backups and restore

Targets: **RPO 24 h** (daily backup), **RTO 4 h** (full server restore).

[`scripts/backup.sh`](scripts/backup.sh) runs `pg_dump` (a consistent snapshot) and, with `STORAGE_DRIVER=fs`, archives the files; it encrypts them with AES-256-GCM, uploads them to `BACKUP_S3_BUCKET`, applies retention and writes metrics for the `BrakSwiezegoBackupu` (no fresh backup) and `BackupNieudany` (backup failed) alerts.

```bash
# root crontab, daily at 02:15
15 2 * * * cd /opt/agents-project && ./scripts/backup.sh >> /var/log/ap-backup.log 2>&1
```

Run the first backup by hand and **immediately do a restore test**:

```bash
./scripts/backup.sh
./scripts/restore.sh            # latest backup into a temporary database, checks, cleanup
```

| Command                                                    | Effect                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `./scripts/restore.sh`                                     | Test: restore into `ap_restore_<date>`, row-count checks, drop   |
| `./scripts/restore.sh --keep`                              | Test, keeping the test database                                  |
| `./scripts/restore.sh --replace`                           | Disaster: stops the app and **replaces the production database** |
| `./scripts/restore.sh --key db/<timestamp>.dump --replace` | Restore a specific backup                                        |

Measured times (1.4 GB database, 2 million events): backup 7 s, restore with checks 21 s. Run the restore test monthly and a full server recovery drill every six months. Step-by-step disaster recovery: [runbook, section 7](docs/runbook.md#odtworzenie-serwera) (in Polish).

## Upgrades and rollback

```bash
cd /opt/agents-project
./scripts/backup.sh                             # fresh backup before migrations
git fetch --tags && git checkout v1.0.1
APP_VERSION=1.0.1 dc up -d --build              # migrate runs before api and worker
curl -fsS https://$DOMAIN/api/v1/health/ready
docker image prune -f                           # old images
```

Watch the Grafana dashboard (5xx errors, p95) and GlitchTip for 15 minutes after a release. A short interruption while containers are swapped (a few seconds) is expected; browsers and agents reconnect SSE on their own, and `Last-Event-ID` replays missed events.

**Rollback.** Database migrations are forward-only:

- release **without schema changes**: `git checkout <previous-tag> && dc up -d --build`;
- release **with schema changes**: the previous code version plus a restore of the pre-release backup (`./scripts/restore.sh --key db/<timestamp>.dump --replace`). Changes made since the backup are lost; the product owner makes the call.

## Scaling and performance

- One 2 vCPU / 4 GB server handles the target load (25 agents, p95 45.6 ms). The first step when you grow is a bigger machine.
- `api` is stateless (sessions in Postgres, pub/sub in Redis), so you can run several replicas behind a load balancer. Run `worker` as a **single** instance (the outbox dispatcher and scheduled jobs).
- Control agent traffic with per-key limits (`AGENT_*_RATE_LIMIT`) and the statistics in **Administracja → Agenci** (Administration → Agents).
- Postgres: for larger databases tune `shared_buffers` and `work_mem` (e.g. `command: postgres -c shared_buffers=1GB`) and consider a managed database or WAL archiving (lower RPO).
- Files on S3 take load off the server's disk and make moving to another machine easier.

## Hardening checklist

- [ ] A tagged release is deployed, not the `main` branch.
- [ ] `.env.prod` has mode `600`; secrets are random; `API_KEY_PEPPER` and `BACKUP_PASSPHRASE` are in a password vault.
- [ ] Firewall: only 22, 80, 443; SSH key-only.
- [ ] First administrator created via the CLI right after startup (the `/welcome` wizard is closed).
- [ ] HTTPS with a valid certificate, HTTP redirects to HTTPS, HSTS active.
- [ ] Email has SPF/DKIM/DMARC; a test invitation arrives.
- [ ] Backup in cron, restore test done and recorded in the [restore log](docs/podrecznik-administratora.md#dziennik-testów-odtworzenia).
- [ ] Monitoring works, a test alert arrived by email.
- [ ] Agents have minimal permissions, the right scope, and keys with an expiry date.
- [ ] Monthly updates of base images and dependencies (`pnpm audit`).

Security mechanisms in detail and the OWASP ASVS L2 review (in Polish): [docs/bezpieczenstwo.md](docs/bezpieczenstwo.md).

## Troubleshooting

| Symptom                                                 | Cause and fix                                                                                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ustaw POSTGRES_PASSWORD` (or another variable) on `up` | A required variable is missing from `.env.prod`, or `--env-file .env.prod` was omitted                                                                                              |
| Caddy does not obtain a certificate                     | DNS does not point to the server yet, or port 80 is blocked. `dc logs caddy`                                                                                                        |
| `migrate` fails, `api` does not start                   | `dc logs migrate`. Usually a wrong database password after changing `POSTGRES_PASSWORD` on an existing volume (change it in psql, see [rotation](docs/runbook.md#rotacja-sekretow)) |
| `API_KEY_PEPPER musi mieć co najmniej 32 znaki`         | Generate a longer secret: `openssl rand -hex 32`                                                                                                                                    |
| Login works but saving data returns 403                 | The `Origin` header does not match `https://$DOMAIN`: the app is opened under another address or the proxy rewrites it                                                              |
| The board does not update live                          | The proxy buffers `/api/v1/stream`; see [Reverse proxy](#reverse-proxy-and-networking). Also check that `worker` is running                                                         |
| Webhooks are not sent                                   | `dc logs worker`; the receiver must have a public `https://` address (private addresses are blocked)                                                                                |
| `/api/v1/health/ready` returns 503                      | The `checks` field points to the database or Redis; procedures in the [runbook](docs/runbook.md#alerty)                                                                             |
| Emails do not arrive                                    | `dc logs api \| grep -i mail`, check `SMTP_URL`, SPF/DKIM records                                                                                                                   |
| Disk is full                                            | `docker system df`, `docker image prune -a`, `docker builder prune`. Never delete the `pgdata`, `uploads` or `redisdata` volumes                                                    |

## Appendix: Docker images

Images are built from the repository root (pnpm + Turborepo monorepo):

```bash
docker build -f apps/api/Dockerfile -t agents-project/api:1.0.0 .
docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=http://api:4000 -t agents-project/web:1.0.0 .
```

- Multi-stage builds on `node:22-alpine`, running as the `node` user (not root).
- `api` contains only production dependencies (`pnpm deploy --prod`) and a `HEALTHCHECK` on `/api/v1/health`; the same image runs the `worker` (`node dist/worker.js`) and migrations.
- `web` is a Next.js `standalone` build. **`API_INTERNAL_URL` is baked into the image at build time** (rewrites), so changing the API address requires a rebuild.
- Images are built on the server during `dc up -d --build`. To deploy prebuilt images from a registry, build and push them yourself, replace the `build:` sections in `docker-compose.prod.yml` with `image:` fields (e.g. `ghcr.io/<org>/agents-project-api:1.0.0`), and run `dc pull && dc up -d`.

The repository has no CI/CD (ADR-021 in [docs/architektura.html](docs/architektura.html)). Before a release, run `pnpm lint`, `pnpm build`, `pnpm typecheck` and `pnpm test` locally (the API tests use a real Postgres via Testcontainers and require Docker).
