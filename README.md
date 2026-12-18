<div align="center">

**English** · [Polski](README_PL.md)

# Agents Project

**A Jira-style project manager where people and AI agents work on the same data.**

Kanban boards, notes, diagrams, reports and team chat for people; REST, MCP, SSE and webhooks for agents; a built-in AI assistant and a native iPhone and iPad app. Every agent change runs through API keys, permissions, an optional draft mode and one-click undo.

![Version](https://img.shields.io/badge/version-1.0-0c66e4)
![Node.js](https://img.shields.io/badge/Node.js-22+-5fa04e?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e?logo=nestjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)
![iOS](https://img.shields.io/badge/iOS%20%26%20iPadOS-27-000?logo=apple&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-8f7ee7)
![OWASP ASVS](https://img.shields.io/badge/OWASP%20ASVS-L2-22a06b)
![WCAG](https://img.shields.io/badge/WCAG%202.1-AA-22a06b)

[Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [AI agents](#connecting-an-ai-agent) · [Deployment](#deployment) · [Documentation](#documentation)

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
  - [System context](#system-context)
  - [Containers and modules](#containers-and-modules)
  - [Event log, outbox and real time](#event-log-outbox-and-real-time)
  - [How an agent's change is applied](#how-an-agents-change-is-applied)
  - [Built-in AI assistant](#built-in-ai-assistant)
  - [iPhone and iPad app](#iphone-and-ipad-app)
  - [Data model](#data-model)
  - [Key decisions (ADRs)](#key-decisions-adrs)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Connecting an AI agent](#connecting-an-ai-agent)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [Commands](#commands)
- [Quality and testing](#quality-and-testing)
- [Security](#security)
- [Contributing](#contributing)

## Why Agents Project

AI agents increasingly do real work: triaging tickets, writing reports, updating statuses. Usually, though, they do it outside the team's tool or through integrations where nobody can see who changed what. Agents Project treats an agent as a full team member, but one that people stay in control of:

- **One data model, one set of services** for people and agents: the web UI, the iOS app, REST, MCP and the built-in assistant all go through the same permission layer.
- **Full transparency**: every change is written to the event log in the same transaction and shows up in Activity with its author ("Agent AI on behalf of Anna Nowak").
- **Control**: a permission matrix, project scope, a draft mode that requires human approval, and an **Undo** button next to every agent change.
- **Self-hosted**: a single server with Docker Compose, no SaaS dependencies, with monitoring, backups and a runbook included.

## Features

```mermaid
mindmap
  root((Agents Project))
    Team
      My Day dashboard
      Kanban boards and task lists
      Notes WYSIWYG to Markdown
      Diagrams with ELK auto-layout
      HTML artifacts in a sandbox
      Chat channels and the Wall
      Comments and mentions
      Search and shortcuts
      Trash with 30-day restore
    AI agents
      API keys with scope
      Permission matrix
      Draft mode and proposals
      One-click undo
      MCP server
      REST with OpenAPI 3.1
      SSE and signed webhooks
      Starter kit and skill
    Built-in assistant
      Agent tab with live replies
      Ask the agent on any object
      Mention Agent AI in comments and chat
      Claude OpenAI DeepSeek or compatible
      Budgets and usage log
    Mobile
      Native iPhone and iPad app
      Push with lock-screen actions
      Home and Lock Screen widgets
      Offline reads and queued writes
    Operations
      Mandatory TOTP 2FA
      Prometheus Grafana Jaeger GlitchTip
      Encrypted S3 backups
      Push relay for APNs
```

### For the team

- **My Day**: a start page with a 7-day deadline strip, tasks for today and this week, agent proposals awaiting your decision, and changes since your last visit.
- **Projects and tasks**: a drag-and-drop Kanban board with subtasks, a filterable list with saved views, priorities, due dates, labels, attachments and description history.
- **Notes**: a WYSIWYG editor (Tiptap) that stores Markdown, pinning, project and standalone notes.
- **Diagrams**: flows and architecture with automatic layout (ELK), Mermaid import and export, PNG/SVG export, nodes linked to tasks, version history and change preview.
- **Artifacts**: HTML pages produced by agents (reports, summaries, prototypes) rendered in a secure sandbox, with versions and a phone-width preview.
- **Chat and the Wall** (ADR-028): public channels and a team-wide Wall of posts, one-level threads, reactions, pinning, unread markers, and smart links such as `#WEB-12` or `#D-4` that show the current title and status of a task, note, diagram or artifact.
- **Collaboration**: comments with `@mentions` of people and agents, in-app notifications, email digests and push notifications.
- **Search and shortcuts**: a ⌘K command palette with typo tolerance (pg_trgm), Jira-style keyboard shortcuts, light and dark themes.
- **Trash** with restore for 30 days.

### For AI agents

- **API keys** `ap_live_…` with expiry, rotation with a grace period, IP allowlists and instant revocation.
- **Permission matrix** (resource × action) with presets, plus **scope** (all projects, selected projects, or projects led by a given person).
- **Draft mode**: agent changes wait as proposals until the agent owner, the project lead or an admin approves them.
- **Undo** any agent change from Activity with one click, without overwriting later edits made by people.
- **MCP server** (Streamable HTTP) with about 50 tools matching the agent's permissions: tasks, notes, diagrams, artifacts, chat, notifications, changes since a cursor.
- **REST with OpenAPI 3.1** (`/api/v1/docs`), `Idempotency-Key`, RFC 9457 errors, per-key rate limits.
- **Real time**: an SSE stream with resume (`Last-Event-ID`) and signed webhooks (HMAC-SHA256) retried for about 24 hours, including notification and chat events (ADR-024).
- **Starter kit**: an agent skill (Agent Skills format), `mcp.json` and a starter prompt downloadable from the admin panel; the skill updates itself when the app version or the agent's permissions change.
- **Agent dashboard**: a connection checklist, call and error statistics, and a webhook delivery log.

### Built-in AI assistant (Agent AI)

Every person gets an assistant that can do in the app what they can do themselves (ADR-029):

- An **Agent** tab with conversations, live streamed replies, tool steps (what it read and changed), cards for created objects, and confirmation before irreversible actions.
- **Ask the agent** on a task, project, note or diagram starts a conversation with that object in context.
- **`@Agent AI` mentions** in comments and chat: the assistant does the job and replies in the same thread for everyone to see.
- The assistant acts **with the permissions of the person who asked**; Activity shows "Agent AI on behalf of …".
- The admin picks the **provider**: Anthropic (Claude), OpenAI, DeepSeek or any OpenAI-compatible endpoint (OpenRouter, Mistral, Ollama, vLLM, Azure OpenAI), sets monthly budgets, daily per-person limits and step limits, and sees usage, cost and every run.

### iPhone and iPad app

A native SwiftUI app (iOS and iPadOS 27) in [`agents-project-ios`](agents-project-ios/README.md), built against the same REST API:

- My Day, tasks and boards, projects, notes, diagrams, artifacts, proposals, activity with undo, trash, chat, Agent AI and every admin panel.
- **Push notifications** with lock-screen actions, **Home and Lock Screen widgets** (ADR-030), offline reads and a queue of simple writes.
- On iPad: list and details side by side, multiple windows, drag and drop, keyboard shortcuts and menu-bar commands.
- Connecting a phone is a QR code from **Administration → Mobile app**; sessions are bound to a Secure Enclave key (DPoP) and optionally to App Attest.

### For administrators

- **Viewer / Member / Admin** roles, email invitations, accounts with temporary passwords, account blocking, self-service account deletion through anonymization (ADR-027).
- **Mandatory two-factor authentication** (TOTP) with recovery codes for every person; step-up for sensitive admin changes.
- **Panels** for users, agents and keys, the mobile app (app keys, policies, push), mail and notifications (SMTP, templates, suppressions), and Agent AI.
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

A **modular monolith** (ADR-001): one NestJS application with clearly separated modules, deployed as two processes from the same image (`api` serves HTTP, `worker` runs queues, the outbox and assistant runs). The Next.js UI is a thin client of the same REST API that agents and the iOS app use.

### System context

```mermaid
flowchart LR
  subgraph clients[Clients]
    P["People<br/>browser"]
    M["People<br/>iPhone and iPad app"]
    X["External AI agents<br/>REST · MCP · SSE"]
  end

  AP["Agents Project<br/>single self-hosted server"]

  subgraph ext[External services]
    LLM["LLM provider<br/>Claude · OpenAI · DeepSeek · compatible"]
    SMTP["SMTP server"]
    S3["S3-compatible storage<br/>files and backups"]
    RELAY["Push relay<br/>agents-project-push-api"]
    APNS["Apple Push<br/>Notification service"]
    HOOK["Agent systems<br/>webhook receivers"]
  end

  P -->|HTTPS| AP
  M -->|"HTTPS + DPoP"| AP
  X -->|"Bearer ap_live_…"| AP
  AP -->|Agent AI runs| LLM
  AP -->|invitations, digests| SMTP
  AP -.->|optional| S3
  AP -->|"signed webhooks (HMAC)"| HOOK
  AP -->|"direct (.p8 key)"| APNS
  AP -.->|"or via relay (ap_rly_ key)"| RELAY
  RELAY --> APNS
  APNS --> M
```

### Containers and modules

```mermaid
flowchart TB
  C["Caddy<br/>automatic TLS, HSTS"]

  subgraph webc[web · Next.js 15]
    UI["App Router UI<br/>React 19 · Tailwind 4 · TanStack Query"]
    PX["/api/* proxy"]
  end

  subgraph apic[api · NestJS 11]
    direction TB
    AUTH["auth · users · invitations<br/>sessions, TOTP, step-up"]
    WORK["work<br/>projects, tasks, notes,<br/>diagrams, artifacts, files"]
    COL["collab · chat<br/>comments, proposals, revisions,<br/>channels, Wall"]
    AGT["agents · self<br/>keys, permissions, scope, usage"]
    MCP["mcp<br/>Streamable HTTP server"]
    AST["assistant<br/>conversations, SSE runs"]
    MOB["mobile<br/>app keys, DPoP, App Attest, devices"]
    RT["realtime · events<br/>SSE stream, change feed"]
    ADM["mail · onboarding · audit<br/>dashboard · webhooks"]
  end

  subgraph wk[worker · same image]
    DSP["dispatcher<br/>LISTEN/NOTIFY + cursor"]
    Q["BullMQ processors<br/>webhooks · push · mail · maintenance"]
    RUN["assistant runner<br/>tool loop + LLM adapters"]
  end

  PG[("PostgreSQL 17<br/>data + events log")]
  RD[("Redis 7<br/>queues, pub/sub, rate limits")]
  FS[("Files<br/>volume or S3")]

  C --> UI
  C -->|"/api/v1/stream, /api/v1/mcp<br/>unbuffered"| apic
  UI --> PX --> apic
  apic --> PG
  apic --> RD
  apic --> FS
  DSP --> PG
  DSP --> RD
  Q --> RD
  RUN --> PG
  RUN --> RD
```

Permissions are enforced **in services**, not only in controllers, so the UI, REST, MCP, the iOS app and the built-in assistant share exactly the same rules. Input is validated with Zod schemas from `@ap/shared`, which the UI imports too.

### Event log, outbox and real time

Every data change writes a row to `events` **in the same transaction** (ADR-004, ADR-010). That one table feeds Activity, `GET /events`, SSE, webhooks, notifications, push, email digests and undo. The worker reads it as an outbox, so a restart never loses an event.

```mermaid
sequenceDiagram
  autonumber
  participant Cl as Client (UI, agent, app)
  participant API as api
  participant PG as PostgreSQL
  participant W as worker (dispatcher)
  participant R as Redis
  participant Ext as Webhooks / APNs / SMTP

  Cl->>API: PATCH /api/v1/tasks/WEB-12
  API->>API: permission check in the service
  API->>PG: BEGIN · UPDATE tasks · INSERT events · COMMIT
  PG-->>W: NOTIFY (after commit)
  API-->>Cl: 200 OK
  W->>PG: read events after the cursor
  W->>PG: notifications, delivery rows
  W->>R: publish to the SSE channel
  W->>R: enqueue webhook, push and mail jobs
  R-->>API: pub/sub message
  API-->>Cl: SSE event to every open stream
  R-->>W: BullMQ job
  W->>Ext: deliver (HMAC signature, retries for about 24 h)
```

### How an agent's change is applied

```mermaid
flowchart TD
  A["Request with Bearer ap_live_…<br/>REST or MCP tool"] --> K{"Key valid<br/>and not expired?"}
  K -- no --> E401["401 problem+json"]
  K -- yes --> IP{"Source IP<br/>on the allowlist?"}
  IP -- no --> E403a["403 problem+json"]
  IP -- yes --> L{"Rate limit<br/>per key and IP"}
  L -- exceeded --> E429["429 + Retry-After"]
  L -- ok --> P{"Permission matrix<br/>resource × action"}
  P -- denied --> E403["403 problem+json"]
  P -- ok --> S{"Project in<br/>agent's scope?"}
  S -- no --> E404["404, object stays invisible"]
  S -- yes --> D{"Agent mode"}
  D -- full --> W["Apply the change<br/>+ event in the same transaction"]
  D -- draft --> CR["Save a proposal<br/>(change_requests)"]
  CR --> H{"Owner, project lead<br/>or admin decides"}
  H -- accept --> W
  H -- reject --> X["Proposal closed"]
  W --> ACT["Activity entry with an Undo button"]
  ACT -.->|undo| U["Revert only the fields<br/>nobody has edited since"]
```

### Built-in AI assistant

The assistant is a built-in agent principal with no API keys. It always acts on behalf of a specific person, so the services see that person's role, permissions and project scope. Its tools come from the same registry as the MCP server, so a new tool works in both places at once.

```mermaid
sequenceDiagram
  autonumber
  actor U as Person
  participant API as api
  participant PG as PostgreSQL
  participant W as worker (assistant runner)
  participant LLM as LLM provider
  participant R as Redis

  U->>API: POST /assistant/conversations/{id}/messages
  API->>PG: message + assistant_run (queued), NOTIFY
  API-->>U: 202 + run id
  U->>API: GET /assistant/runs/{id}/stream (SSE)
  PG-->>W: NOTIFY wakes the runner
  loop up to 12 steps, within budget and write limits
    W->>LLM: messages + tools (JSON Schema from Zod)
    LLM-->>W: text deltas and tool calls
    W->>PG: run the tool as "Agent AI on behalf of the person"<br/>+ events + tool-call log
    W->>R: text.delta, tool.started, tool.finished
    R-->>API: pub/sub
    API-->>U: SSE events
  end
  alt irreversible action (delete, more than 5 objects, Wall post)
    W->>R: confirm.required
    API-->>U: card with Run / Cancel
  end
  W->>PG: usage and cost, run finished
  W->>R: run.finished
```

`@Agent AI` mentions in comments and chat go through the same queue; the reply lands in the same thread, mentioning the person who asked.

### iPhone and iPad app

The app uses the same REST `/api/v1` as the browser. The `/mobile` module adds only connecting, signing in, sessions, devices and push ([integration guide](docs/aplikacja-ios.md), contract at `GET /api/v1/mobile/openapi.json`, ADR-022 and ADR-025).

```mermaid
sequenceDiagram
  autonumber
  actor Adm as Admin
  participant App as iOS app
  participant API as api
  participant Apple as App Attest / APNs

  Adm->>App: QR code agentsproject://connect?server=…&key=ap_app_…
  App->>API: GET /mobile/server (instance id, versions, clock)
  App->>API: POST /mobile/handshake (X-App-Key)
  App->>App: P-256 key in the Secure Enclave
  App->>API: POST /mobile/attest/challenge
  App->>Apple: attestKey(challenge + DPoP key thumbprint)
  App->>API: POST /mobile/auth/login (email, password, TOTP, attestation, DPoP)
  API-->>App: access + refresh tokens bound to the device key
  App->>API: REST /api/v1/* and /stream with DPoP proofs
  API->>Apple: push (directly or via the publisher's relay)
  Apple-->>App: notification with lock-screen actions
```

The **push relay** [`agents-project-push-api`](agents-project-push-api/README.md) (ADR-031) holds the publisher's APNs `.p8` key, so other organizations' servers can send push notifications with only a relay URL and an `ap_rly_…` client key. It never logs notification content or full device tokens.

### Data model

A simplified view of the main tables in [`packages/db/src/schema.ts`](packages/db/src/schema.ts) (Drizzle ORM, about 50 tables):

```mermaid
erDiagram
  principals ||--o| users : "is a person"
  principals ||--o| agents : "is an agent"
  agents ||--o{ api_keys : has
  agents ||--o{ agent_projects : "scope"
  projects ||--o{ project_members : has
  principals ||--o{ project_members : "member of"
  projects ||--o{ tasks : contains
  tasks ||--o{ tasks : "subtasks"
  tasks ||--o{ task_labels : tagged
  labels ||--o{ task_labels : ""
  projects ||--o{ notes : ""
  projects ||--o{ diagrams : ""
  projects ||--o{ artifacts : ""
  artifacts ||--o{ artifact_versions : ""
  tasks ||--o{ comments : ""
  tasks ||--o{ attachments : ""
  principals ||--o{ change_requests : "proposes (draft)"
  principals ||--o{ events : "actor"
  events ||--o{ notifications : "fans out to"
  agents ||--o{ webhooks : "subscribes"
  webhooks ||--o{ webhook_deliveries : ""
  chat_channels ||--o{ chat_messages : ""
  chat_messages ||--o{ chat_messages : "thread"
  chat_messages ||--o{ chat_reactions : ""
  users ||--o{ assistant_conversations : ""
  assistant_conversations ||--o{ assistant_runs : ""
  assistant_runs ||--o{ assistant_tool_calls : ""
  users ||--o{ mobile_devices : ""
  mobile_devices ||--o{ push_deliveries : ""

  events {
    bigint id PK "cursor for feed, SSE, outbox"
    uuid actor_id
    text type "task.updated, chat_message.created, ..."
    jsonb data "diff, onBehalfOf"
  }
```

People and agents share the `principals` table (ADR-003), so assignments, comments, mentions and audit work the same for both.

### Key decisions (ADRs)

The full list with justifications is in [docs/architektura.html](docs/architektura.html) (Polish). Highlights:

| ADR     | Decision                                                                          |
| ------- | --------------------------------------------------------------------------------- |
| 001     | Modular monolith instead of microservices                                         |
| 002     | REST + MCP instead of GraphQL                                                     |
| 003     | An agent is a principal, like a person                                            |
| 004/010 | The `events` table is the outbox; BullMQ worker; MCP inside the API               |
| 005     | PostgreSQL full-text search (tsvector, pg_trgm) instead of Elasticsearch          |
| 009     | Permissions live on the agent, keys inherit them                                  |
| 012     | Self-hosted observability, no SaaS                                                |
| 014     | Mandatory TOTP and accounts created by an admin                                   |
| 017/019 | Diagrams as JSON documents with server-side layout; HTML artifacts in a sandbox   |
| 021     | No CI/CD in the repository: checks run locally before each commit                 |
| 022/025 | Mobile API: app keys, DPoP sessions, APNs; one OpenAPI contract for native client |
| 028     | Chat and the Wall for people and agents                                           |
| 029     | Built-in AI assistant with an admin-chosen LLM provider                           |
| 030     | iOS widgets read a snapshot from the app group, never the network                 |
| 031     | Publisher's push relay holds the APNs key                                         |

## Tech stack

| Layer      | Technologies                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| UI         | Next.js 15 (App Router), React 19, Tailwind CSS 4, TanStack Query, Radix UI, Tiptap, React Flow, ELK |
| API        | NestJS 11, Zod (schemas shared with the UI), OpenAPI 3.1 + Scalar, MCP SDK, BullMQ                   |
| AI         | `@anthropic-ai/sdk` (prompt caching), `openai` (OpenAI, DeepSeek and compatible), own tool loop      |
| Data       | PostgreSQL 17 + Drizzle ORM (tsvector, pg_trgm), Redis 7, S3 or local disk for files                 |
| Mobile     | SwiftUI (iOS 27), swift-openapi-generator, WidgetKit, Secure Enclave, App Attest, APNs               |
| Security   | Argon2id, TOTP (RFC 6238), DPoP (RFC 9449), AES-256-GCM, HMAC-SHA256, nonce-based CSP                |
| Operations | Docker Compose, Caddy, OpenTelemetry, Prometheus, Grafana, Alertmanager, Jaeger, GlitchTip           |
| Tooling    | pnpm workspaces, Turborepo, Biome, Vitest, Testcontainers, k6                                        |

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

`pnpm dev` starts the containers from `docker-compose.yml`, builds the shared packages, runs migrations, and starts the API and web app in watch mode:

```mermaid
flowchart LR
  D["pnpm dev"] --> DC["docker compose up --wait<br/>Postgres :5433 · Redis :6380<br/>SeaweedFS S3 :8333 · Mailpit :8025"]
  DC --> B["build @ap/shared, @ap/db"]
  B --> MG["db:migrate"]
  MG --> T["turbo run dev"]
  T --> API["api :4000<br/>(also runs the worker)"]
  T --> WEB["web :3000"]
```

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

**iOS app against the local server:** see [`agents-project-ios/README.md`](agents-project-ios/README.md) (create an app key in Administration → Mobile app, then scan the QR code).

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

| Mechanism  | Endpoint                                                 | Description                                                        |
| ---------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| REST       | `/api/v1/*`                                              | Projects, tasks, notes, diagrams, artifacts, files, comments, chat |
| MCP        | `POST /api/v1/mcp`                                       | Tools matching the agent's permissions                             |
| Changes    | `GET /api/v1/events?after=<cursor>`                      | Every change since the cursor (including people's)                 |
| Live       | `GET /api/v1/stream`                                     | Server-Sent Events with resume                                     |
| Webhooks   | `/api/v1/webhooks`                                       | `X-AP-Signature` signature, retries, delivery log                  |
| Self-check | `GET /api/v1/health/agent`, `GET /api/v1/me/permissions` | Whether the key works and whether the agent may do an action       |

The full guide with configuration, the list of MCP tools and test scenarios (in Polish): [docs/hermes.md](docs/hermes.md). API conventions (errors, pagination, idempotency, limits): [docs/api.md](docs/api.md).

## Deployment

Production runs on **a single server with Docker Compose** (ADR-006, ADR-013): Caddy with automatic TLS, `web`, `api`, `worker`, a one-shot `migrate` job, PostgreSQL and Redis. The monitoring stack and the push relay are optional add-ons.

```mermaid
flowchart TB
  NET(("Internet<br/>:80 / :443"))

  subgraph host[Server · docker-compose.prod.yml]
    direction TB
    CAD["caddy<br/>TLS (Let's Encrypt), HSTS"]
    WEB["web<br/>Next.js standalone :3000"]
    API["api<br/>NestJS :4000<br/>RUN_WORKER=false"]
    WRK["worker<br/>node dist/worker.js"]
    MIG["migrate<br/>one-shot, before api and worker"]
    PG[("postgres:17<br/>volume pgdata")]
    RD[("redis:7 · AOF<br/>volume redisdata")]
    UP[("uploads volume<br/>or S3")]
    PUSH["push-api :4100<br/>profile push, Docker network only"]
  end

  subgraph obs[Optional · docker-compose.observability.yml]
    PROM["Prometheus + 12 alert rules"]
    AM["Alertmanager"]
    GRAF["Grafana"]
    JAE["Jaeger (OTLP)"]
    GT["GlitchTip"]
    EXP["postgres, redis and node exporters"]
  end

  BK["scripts/backup.sh (cron)<br/>pg_dump + files, AES-256-GCM"]
  S3B[("S3 bucket<br/>encrypted backups")]

  NET --> CAD
  CAD -->|"/"| WEB
  CAD -->|"/api/v1/stream, /api/v1/mcp"| API
  WEB -->|"/api/*"| API
  MIG --> PG
  API --> PG
  API --> RD
  API --> UP
  WRK --> PG
  WRK --> RD
  WRK -.->|push via relay| PUSH
  PROM -.-> API
  PROM -.-> WRK
  PROM -.-> EXP
  PROM --> AM
  GRAF --> PROM
  API -.->|traces| JAE
  API -.->|errors| GT
  BK --> PG
  BK --> S3B
```

```bash
cp .env.prod.example .env.prod   # fill in the domain and secrets
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Release flow, from a local commit to a running server:

```mermaid
flowchart LR
  C["Local checks<br/>lint · build · typecheck · test"] --> T["tag a release<br/>e.g. v1.0.1"]
  T --> BK["backup.sh on the server"]
  BK --> CO["git fetch --tags<br/>git checkout v1.0.1"]
  CO --> UPD["docker compose up -d --build"]
  UPD --> M["migrate runs before api and worker"]
  M --> H{"/api/v1/health/ready"}
  H -- ok --> W["watch Grafana and GlitchTip<br/>for 15 minutes"]
  H -- fails --> RB["previous tag;<br/>restore the backup if the schema changed"]
```

| Topic          | Summary                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| Minimum server | 2 vCPU, 4 GB RAM (more with the monitoring stack)                             |
| Files          | Docker volume by default; `STORAGE_DRIVER=s3` for S3, R2 or SeaweedFS         |
| Backups        | RPO 24 h, RTO 4 h; a 1.4 GB database with 2 million events restores in 21 s   |
| Monitoring     | Grafana, Prometheus, Alertmanager, Jaeger and GlitchTip through an SSH tunnel |
| Push           | Directly with a `.p8` key, or through the publisher's relay (`push` profile)  |
| Scaling        | Vertical first; `api` is stateless and can scale out, `worker` stays single   |

**➡️ Full deployment guide: [DEPLOY.md](DEPLOY.md)**: requirements, step-by-step setup, every environment variable, reverse proxy, email, S3 file storage, push relay, monitoring, backups, upgrades, scaling, hardening and troubleshooting. On-call procedures for every alert: [runbook](docs/runbook.md) (Polish). Demo instance for App Review: [docs/instancja-demo.md](docs/instancja-demo.md) (Polish).

## Documentation

| Document                                                                                                                            | Audience          | Contents                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------- |
| [DEPLOY.md](DEPLOY.md) ([PL](DEPLOY_PL.md))                                                                                         | DevOps            | Installation, configuration, monitoring, backups, upgrades                |
| [Runbook](docs/runbook.md) (PL)                                                                                                     | On-call           | Procedures for every alert, disaster recovery, secret rotation, incidents |
| [User guide](docs/podrecznik-uzytkownika.md) (PL)                                                                                   | Team              | Tasks, notes, diagrams, artifacts, chat, Agent AI, iOS app, shortcuts     |
| [Admin guide](docs/podrecznik-administratora.md) (PL)                                                                               | Administrators    | Users, agents and keys, mobile app, mail, Agent AI, launch checklist      |
| [Hermes and MCP](docs/hermes.md) (PL)                                                                                               | Agent integrators | Connecting an agent, MCP tools, webhooks, scenarios                       |
| [API](docs/api.md) (PL)                                                                                                             | Developers        | API-wide conventions; full specification at `/api/v1/docs`                |
| [Chat and the Wall](docs/czat.md) (PL)                                                                                              | Project team      | Scope, data model, permissions and API of chat (ADR-028)                  |
| [Agent AI](docs/agent-ai.md) (PL)                                                                                                   | Project team      | Built-in assistant: decisions, phases, providers, limits (ADR-029)        |
| [iOS app integration](docs/aplikacja-ios.md) (PL)                                                                                   | iOS developers    | Connecting, DPoP, App Attest, sessions, push                              |
| [Demo instance](docs/instancja-demo.md) (PL)                                                                                        | Release owners    | Server for App Review: accounts, daily reset, app keys                    |
| [Security](docs/bezpieczenstwo.md) (PL)                                                                                             | Auditors          | OWASP ASVS L2 review and protection mechanisms                            |
| [Load testing](docs/testy-obciazeniowe.md) (PL)                                                                                     | Engineers         | k6 methodology and results                                                |
| [Architecture](docs/architektura.html), [Diagrams](docs/diagramy.html), [Phases](docs/fazy.html), [Mockups](docs/mockupy.html) (PL) | Project team      | ADRs, data model, phase plan, UI design                                   |

## Repository layout

```mermaid
flowchart LR
  shared["packages/shared<br/>Zod schemas, DTO types"]
  db["packages/db<br/>Drizzle schema, migrations"]
  api["apps/api<br/>NestJS: REST, MCP, SSE, worker, CLI"]
  web["apps/web<br/>Next.js UI"]
  ios["agents-project-ios<br/>SwiftUI app (separate project)"]
  relay["agents-project-push-api<br/>push relay (separate project)"]

  shared --> db
  shared --> api
  shared --> web
  db --> api
  api -.->|"mobile OpenAPI contract"| ios
  api -.->|"copy of the APNs client"| relay
```

```text
apps/
  api/                       NestJS 11: REST /api/v1, MCP, SSE, worker, CLI (create-admin, backup-s3)
  web/                       Next.js 15 + Tailwind 4: the UI; /api/* is proxied to the API
packages/
  db/                        Drizzle ORM: schema, SQL migrations, Postgres client
  shared/                    Zod schemas and DTO types shared by the API and the UI
agents-project-ios/          Native iPhone and iPad app (Xcode project, APKit package, widgets)
agents-project-push-api/     APNs push relay for the app publisher (own package.json)
deploy/
  observability/             Prometheus, alert rules, Alertmanager, Grafana
  push/                      Relay key and client list (kept out of git)
docs/                        Documentation (Markdown) and design (HTML), screenshots
scripts/                     Backup and restore, k6 load tests, dev data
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

- **API e2e tests** on a real PostgreSQL via Testcontainers, including security regression tests (`apps/api/test/security.test.ts`), scenarios run by a real MCP client (`apps/api/test/mcp.test.ts`), chat, the assistant tool loop against a stub provider, and the mobile OpenAPI contract.
- **iOS**: APKit unit and snapshot tests, UI tests with an accessibility audit, and end-to-end tests against a server built from this monorepo (`agents-project-ios/scripts/e2e.sh`).
- **Pre-commit checks** run locally: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (the repository has no CI, see ADR-021 in [docs/architektura.html](docs/architektura.html)).
- **Performance:** 25 concurrent agents, p95 **45.6 ms** against a 200 ms target, 0 errors ([report](docs/testy-obciazeniowe.md)).
- **Accessibility:** an axe-core audit of every view in both themes, 0 WCAG 2.1 A/AA violations; fully keyboard-operable. Dynamic Type, VoiceOver labels and high-contrast variants in the iOS app.
- **Restore:** a 1.4 GB database with 2 million events restores from backup in 21 s.

## Security

The application has been reviewed against **OWASP ASVS L2** ([findings](docs/bezpieczenstwo.md)). Key mechanisms:

- Argon2id password hashing, mandatory TOTP, step-up for sensitive changes, `HttpOnly`/`Secure`/`SameSite=Lax` session cookies stored only as hashes, account lockout after failed logins.
- API keys, app keys and relay keys stored only as HMACs, with expiry, IP allowlists and instant revocation.
- Mobile sessions bound to a Secure Enclave key with DPoP, optional App Attest, instance pinning by `instanceId`.
- Nonce-based CSP, CSRF protection via the `Origin` header, files served only through the API after a permission check, artifacts sandboxed without access to the session or the network.
- Webhooks only to public `https://` addresses (SSRF and DNS-rebinding protection); SMTP passwords and LLM provider keys encrypted with AES-256-GCM, never returned by the API.
- The built-in assistant can never exceed the permissions of the person it acts for, and has no admin tools.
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
