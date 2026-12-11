<div align="center">

**English** · [Polski](README_PL.md)

# Agents Project

**A Jira-style project manager where people and AI agents work on the same data.**

Kanban boards, notes, diagrams and reports for your team; REST, MCP, SSE and webhooks for agents, with API keys, permissions, a draft mode and one-click undo for every change.

![Version](https://img.shields.io/badge/version-1.0-0c66e4)
![Node.js](https://img.shields.io/badge/Node.js-22+-5fa04e?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e?logo=nestjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-8f7ee7)
![OWASP ASVS](https://img.shields.io/badge/OWASP%20ASVS-L2-22a06b)
![WCAG](https://img.shields.io/badge/WCAG%202.1-AA-22a06b)

[Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [AI agents](#connecting-an-ai-agent) · [Deployment](DEPLOY.md) · [Documentation](#documentation)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img alt="My Day dashboard: deadlines for the week, tasks to do, agent proposals awaiting approval and changes since the last visit" src="docs/screenshots/dashboard.png" width="900">
</picture>

</div>

> [!NOTE]
> The user interface, user-facing messages and most of the in-depth documentation in `docs/` are in Polish. This README and [DEPLOY.md](DEPLOY.md) are the English entry points; Polish versions: [README_PL.md](README_PL.md), [DEPLOY_PL.md](DEPLOY_PL.md).

## Table of contents

- [Why Agents Project](#why-agents-project)
- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Connecting an AI agent](#connecting-an-ai-agent)
- [Production deployment](#production-deployment)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [Commands](#commands)
- [Quality and testing](#quality-and-testing)
- [Security](#security)
- [Contributing](#contributing)

## Why Agents Project

AI agents increasingly do real work: triaging tickets, writing reports, updating statuses. Usually, though, they do it outside the team's tool or through integrations where nobody can see who changed what. Agents Project treats an agent as a full team member, but one that people stay in control of:

- **One data model, one set of services** for people and agents: REST, MCP and the UI all go through the same permission layer.
- **Full transparency**: every change is written to the event log in the same transaction and shows up in Activity with its author.
- **Control**: a permission matrix, project scope, a draft mode that requires human approval, and an **Undo** button next to every agent change.
- **Self-hosted**: a single server with Docker Compose, no SaaS dependencies, with monitoring, backups and a runbook included.

## Features

### For the team

- **My Day**: a start page with a 7-day deadline strip, tasks for today and this week, agent proposals awaiting your decision, and changes since your last visit.
- **Projects and tasks**: a drag-and-drop Kanban board, a filterable list with saved views, priorities, due dates, labels, subtasks, attachments and description history.
- **Notes**: a WYSIWYG editor backed by Markdown, pinning, project and standalone notes.
- **Diagrams**: an editor for flows and architecture with automatic layout (ELK), Mermaid import and export, PNG/SVG export, nodes linked to tasks, version history and change preview.
- **Artifacts**: HTML pages produced by agents (reports, summaries, prototypes) rendered in a secure sandbox, with versions and a phone-width preview.
- **Collaboration**: comments with `@mentions` of people and agents, in-app notifications and email digests.
- **Search and shortcuts**: a ⌘K command palette with typo tolerance (pg_trgm), Jira-style keyboard shortcuts, light and dark themes.
- **Trash** with restore for 30 days.

### For AI agents

- **API keys** `ap_live_…` with expiry, rotation with a grace period, IP allowlists and instant revocation.
- **Permission matrix** (resource × action) with presets, plus **scope** (all projects, selected projects, or projects led by a given person).
- **Draft mode**: agent changes wait as proposals until the agent owner, the project lead or an admin approves them.
- **Undo** any agent change from Activity with one click, without overwriting later edits made by people.
- **MCP server** (Streamable HTTP) with tools matching the agent's permissions: tasks, notes, diagrams, artifacts, changes since a cursor.
- **REST with OpenAPI 3.1** (`/api/v1/docs`), `Idempotency-Key`, RFC 9457 errors, per-key rate limits.
- **Real time**: an SSE stream with resume (`Last-Event-ID`) and signed webhooks (HMAC-SHA256) retried for about 24 hours.
- **Starter kit**: an agent skill (Agent Skills format), `mcp.json` and a starter prompt downloadable from the admin panel; the skill updates itself when the app version or the agent's permissions change.
- **Agent dashboard**: a connection checklist, call and error statistics, and a webhook delivery log.

### For administrators

- **Viewer / Member / Admin** roles, email invitations, accounts with temporary passwords, account blocking.
- **Mandatory two-factor authentication** (TOTP) with recovery codes for every person.
- **First-run wizard** in the browser, or create the first admin from the CLI.
- **Observability without external services**: Prometheus, Grafana, Alertmanager, Jaeger (OpenTelemetry) and GlitchTip.
- **Backups** encrypted with AES-256-GCM to S3, with retention and an automated restore test.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/board.png" alt="Project Kanban board with status columns, labels, due dates and a marker on tasks created by an agent"><br><sub><b>Project board.</b> Drag-and-drop Kanban; tasks created by agents carry an AGENT badge.</sub></td>
    <td width="50%"><img src="docs/screenshots/task.png" alt="Task drawer with a Markdown description, subtasks, attachments and an agent comment"><br><sub><b>Task details.</b> Description, subtasks, files, and comments from people and agents.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/diagram.png" alt="Diagram editor showing a publishing flow, the shape toolbar and the inspector"><br><sub><b>Diagrams.</b> Editor with auto-layout, Mermaid code and version history.</sub></td>
    <td><img src="docs/screenshots/artifact.png" alt="Artifact preview: a weekly report prepared by an agent, with a chart and a list of risks"><br><sub><b>Artifacts.</b> An agent's HTML report in an isolated sandbox.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/proposals.png" alt="Draft-mode agent proposals with a before/after field comparison and Accept and Reject buttons"><br><sub><b>Agent proposals.</b> Draft mode: before/after comparison and approval.</sub></td>
    <td><img src="docs/screenshots/activity.png" alt="Activity log with entries by people and agents and an Undo button on agent changes"><br><sub><b>Activity.</b> The complete change log, with undo for agent changes.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/agent.png" alt="Agent dashboard with a connection checklist, permissions, starter kit and API usage statistics"><br><sub><b>Agent dashboard.</b> Connection, permissions, starter kit and statistics.</sub></td>
    <td><img src="docs/screenshots/board-dark.png" alt="Kanban board in dark theme"><br><sub><b>Dark theme.</b> Light, dark or system; WCAG 2.1 AA in both.</sub></td>
  </tr>
</table>

## Architecture

```mermaid
flowchart LR
  U[People<br/>browser] --> C[Caddy<br/>TLS]
  AG[AI agents<br/>REST · MCP · SSE] --> C
  C --> W[web<br/>Next.js 15]
  C -->|SSE, MCP| A[api<br/>NestJS 11]
  W -->|/api/*| A
  A --> PG[(PostgreSQL 17<br/>data + events log)]
  A --> R[(Redis<br/>queues, pub/sub, limits)]
  WK[worker<br/>outbox, webhooks, cron] --> PG
  WK --> R
  WK -->|webhooks| EXT[Agent systems]
```

- **A single event log.** Every data change writes an event to the `events` table in the same transaction. Activity, `GET /events`, SSE, webhooks and undo are all built on it.
- **Outbox.** The worker reads events (LISTEN/NOTIFY plus a cursor) and enqueues webhook deliveries in BullMQ; a restart never loses events.
- **Permissions are enforced in services**, not only in controllers: REST, MCP and the UI share the same rules.

Architecture decision records (ADRs), the data model and the phase plan (in Polish): [docs/architektura.html](docs/architektura.html), [docs/fazy.html](docs/fazy.html), [docs/diagramy.html](docs/diagramy.html).

## Tech stack

| Layer      | Technologies                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------- |
| UI         | Next.js 15 (App Router), React 19, Tailwind CSS 4, TanStack Query, Radix UI, Tiptap, React Flow |
| API        | NestJS 11, Zod (schemas shared with the UI), OpenAPI 3.1 + Scalar, MCP SDK, BullMQ              |
| Data       | PostgreSQL 17 + Drizzle ORM (tsvector, pg_trgm), Redis 7, S3 or local disk for files            |
| Security   | Argon2id, TOTP (RFC 6238), AES-256-GCM, HMAC-SHA256, nonce-based CSP                            |
| Operations | Docker Compose, Caddy, OpenTelemetry, Prometheus, Grafana, Alertmanager, Jaeger, GlitchTip      |
| Tooling    | pnpm workspaces, Turborepo, Biome, Vitest, Testcontainers, k6                                   |

## Quick start

A development environment on your own machine.

**Requirements:** Node.js 22+, Docker, pnpm (via corepack).

```bash
corepack enable
```

```bash
pnpm install
```

```bash
cp .env.example .env
```

```bash
pnpm dev
```

`pnpm dev` starts the containers from `docker-compose.yml` (Postgres, Redis, SeaweedFS S3, Mailpit), builds the shared packages, runs migrations, and starts the API and web app in watch mode.

| Service                | URL                               |
| ---------------------- | --------------------------------- |
| App                    | http://localhost:3000             |
| API                    | http://localhost:4000/api/v1      |
| API reference (Scalar) | http://localhost:3000/api/v1/docs |
| Mail (Mailpit)         | http://localhost:8025             |

**First administrator.** On an empty database the app opens the `/welcome` wizard: name, email, password, then two-factor setup. Or use the CLI:

```bash
pnpm admin:create --email anna@example.com --name "Anna Nowak"
```

**Sample data.** Put the wizard account's credentials in `.env` (`DEV_ADMIN_EMAIL`, `DEV_ADMIN_PASSWORD`, and the TOTP key as `DEV_ADMIN_TOTP_SECRET`, shown under "Wpisz klucz ręcznie" during 2FA setup), then:

```bash
pnpm seed:dev
```

**Reset to a fresh install** (deletes the database, files, queues and mail; stop `pnpm dev` first):

```bash
pnpm dev:reset
```

## Connecting an AI agent

1. **Administracja → Agenci i klucze API → Nowy agent** (Administration → Agents and API keys → New agent): name, owner, permissions, scope and mode (full or draft).
2. Copy the `ap_live_…` key (shown only once) or download the **starter kit** with the skill, `mcp.json` and a prompt.
3. Connect the agent over MCP or REST.

**MCP** (any client that supports `mcpServers` with the HTTP transport):

```json
{
  "mcpServers": {
    "agents-project": {
      "type": "http",
      "url": "https://projects.example.com/api/v1/mcp",
      "headers": { "Authorization": "Bearer ${AGENTS_PROJECT_KEY}" }
    }
  }
}
```

**REST:**

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" https://projects.example.com/api/v1/me
```

```bash
curl -X POST https://projects.example.com/api/v1/tasks \
  -H "Authorization: Bearer $AGENTS_PROJECT_KEY" \
  -H "Idempotency-Key: changelog-24" \
  -H "Content-Type: application/json" \
  -d '{"title":"Changelog 2.4","projectKey":"WEB"}'
```

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" "https://projects.example.com/api/v1/events?after=0"
```

| Mechanism  | Endpoint                                                 | Description                                                  |
| ---------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| REST       | `/api/v1/*`                                              | Projects, tasks, notes, diagrams, artifacts, files, comments |
| MCP        | `POST /api/v1/mcp`                                       | Tools matching the agent's permissions                       |
| Changes    | `GET /api/v1/events?after=<cursor>`                      | Every change since the cursor (including people's)           |
| Live       | `GET /api/v1/stream`                                     | Server-Sent Events with resume                               |
| Webhooks   | `/api/v1/webhooks`                                       | `X-AP-Signature` signature, retries, delivery log            |
| Self-check | `GET /api/v1/health/agent`, `GET /api/v1/me/permissions` | Whether the key works and whether the agent may do an action |

The full guide with configuration, the list of MCP tools and test scenarios (in Polish): [docs/hermes.md](docs/hermes.md). API conventions (errors, pagination, idempotency, limits): [docs/api.md](docs/api.md).

## Production deployment

Production runs on a single server with Docker Compose: Caddy (automatic TLS), web, api, worker, Postgres and Redis, plus an optional monitoring stack.

```bash
cp .env.prod.example .env.prod   # fill in the domain and secrets
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

**➡️ Full deployment guide: [DEPLOY.md](DEPLOY.md)**: requirements, step-by-step setup, every environment variable, reverse proxy, email, S3 file storage, monitoring, backups, upgrades, scaling, hardening and troubleshooting.

## Documentation

| Document                                                                                                                            | Audience          | Contents                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------- |
| [DEPLOY.md](DEPLOY.md) ([PL](DEPLOY_PL.md))                                                                                         | DevOps            | Installation, configuration, monitoring, backups, upgrades                |
| [Runbook](docs/runbook.md) (PL)                                                                                                     | On-call           | Procedures for every alert, disaster recovery, secret rotation, incidents |
| [User guide](docs/podrecznik-uzytkownika.md) (PL)                                                                                   | Team              | Tasks, notes, diagrams, artifacts, working with agents, shortcuts         |
| [Admin guide](docs/podrecznik-administratora.md) (PL)                                                                               | Administrators    | Users, agents and keys, configuration, launch checklist                   |
| [Hermes and MCP](docs/hermes.md) (PL)                                                                                               | Agent integrators | Connecting an agent, MCP tools, webhooks, scenarios                       |
| [API](docs/api.md) (PL)                                                                                                             | Developers        | API-wide conventions; full specification at `/api/v1/docs`                |
| [Security](docs/bezpieczenstwo.md) (PL)                                                                                             | Auditors          | OWASP ASVS L2 review and protection mechanisms                            |
| [Load testing](docs/testy-obciazeniowe.md) (PL)                                                                                     | Engineers         | k6 methodology and results                                                |
| [Architecture](docs/architektura.html), [Diagrams](docs/diagramy.html), [Phases](docs/fazy.html), [Mockups](docs/mockupy.html) (PL) | Project team      | ADRs, data model, phase plan, UI design                                   |

## Repository layout

```text
apps/
  api/            NestJS 11: REST /api/v1, MCP, SSE, worker, CLI (create-admin, backup-s3)
  web/            Next.js 15 + Tailwind 4: the UI; /api/* is proxied to the API
packages/
  db/             Drizzle ORM: schema, SQL migrations, Postgres client
  shared/         Zod schemas and DTO types shared by the API and the UI
deploy/
  observability/  Prometheus, alert rules, Alertmanager, Grafana
docs/             Documentation (Markdown) and design (HTML), screenshots
scripts/          Backup and restore, k6 load tests, dev data
docker-compose.yml                  Development services
docker-compose.prod.yml             Single-server production
docker-compose.observability.yml    Monitoring
Caddyfile                           TLS and routing
```

## Commands

| Command                     | What it does                                                           |
| --------------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`                  | Containers and migrations, then the API and web app in watch mode      |
| `pnpm dev:reset`            | Deletes local data and volumes, recreates services and migrates        |
| `pnpm build`                | Builds all packages (Turborepo)                                        |
| `pnpm typecheck`            | TypeScript without emitting                                            |
| `pnpm test`                 | Vitest: schemas and API e2e tests on a real Postgres (requires Docker) |
| `pnpm lint` / `pnpm format` | Biome: check / auto-fix                                                |
| `pnpm db:generate`          | New migration after changing `packages/db/src/schema.ts`               |
| `pnpm db:migrate`           | Runs migrations                                                        |
| `pnpm admin:create`         | Creates an administrator account from the command line                 |
| `pnpm seed:dev`             | Sample data through the API                                            |

## Quality and testing

- **API e2e tests** on a real PostgreSQL via Testcontainers, including security regression tests (`apps/api/test/security.test.ts`) and scenarios run by a real MCP client (`apps/api/test/mcp.test.ts`).
- **Pre-commit checks** run locally: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (the repository has no CI, see ADR-021 in [docs/architektura.html](docs/architektura.html)).
- **Performance:** 25 concurrent agents, p95 **45.6 ms** against a 200 ms target, 0 errors ([report](docs/testy-obciazeniowe.md)).
- **Accessibility:** an axe-core audit of every view in both themes, 0 WCAG 2.1 A/AA violations; fully keyboard-operable.
- **Restore:** a 1.4 GB database with 2 million events restores from backup in 21 s.

## Security

The application has been reviewed against **OWASP ASVS L2** ([findings](docs/bezpieczenstwo.md)). Key mechanisms:

- Argon2id password hashing, mandatory TOTP, `HttpOnly`/`Secure`/`SameSite=Lax` session cookies stored only as hashes, account lockout after failed logins.
- API keys stored only as HMACs, with expiry, IP allowlists and instant revocation.
- Nonce-based CSP, CSRF protection via the `Origin` header, files served only through the API after a permission check, artifacts sandboxed without access to the session or the network.
- Webhooks only to public `https://` addresses (SSRF and DNS-rebinding protection), secrets encrypted with AES-256-GCM.
- A complete audit log of every data change.

Report vulnerabilities privately to the repository maintainer, not in a public issue.

## Contributing

1. Branch off `main`.
2. Follow the stack and phase order described in `docs/`; record deviations as an ADR in `docs/architektura.html`.
3. Before committing, these must pass: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`.
4. After changing the database schema run `pnpm db:generate`; never edit generated migrations by hand.
5. Commit messages in Polish or English, imperative mood, first line up to 72 characters (e.g. `Add user invitations`).

Code rules (permissions checked in services, an event in `events` in the same transaction, validation through `@ap/shared`, user-facing messages in Polish) are described in [AGENTS.md](AGENTS.md).

---

<div align="center"><sub>Agents Project · by Jakub Wawak</sub></div>
