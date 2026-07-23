# Seed A — expenses REST API

Build a small expense-tracking REST API in TypeScript (strict mode) using
**hono** (v4) with the **@hono/node-server** adapter, **zod** (v4) for
validation, and **node:sqlite** for persistence (no other runtime
dependencies; vitest + tsx + typescript as dev dependencies). Node ≥22,
ESM (`"type": "module"`).

## Export contract (exact — acceptance tests depend on it)

- `src/app.ts` — `export function createApp(dbPath: string): Hono`
  returning the fully-routed Hono app. No top-level side effects: no
  server starts, no DB opened at import time.
- `src/server.ts` — entry point: reads `EXPENSES_DB_PATH` (default
  `./expenses.db`) and `PORT` (default 3000), calls `createApp`, serves it.
- `src/db.ts` — opens/creates the SQLite DB at the given path, creating
  the schema if absent.
- `npm run test` runs the project's own tests; `npm run dev` starts the
  server; `npx tsc --noEmit` must be clean.

## Data model

Expense: `id` (integer, autoincrement), `amount` (number, > 0, at most 2
decimal places), `category` (one of: `food`, `transport`, `housing`,
`utilities`, `entertainment`, `other`), `description` (string, 1–200
chars), `date` (ISO `YYYY-MM-DD`), `created_at` (ISO datetime, set by the
server).

## Endpoints

| Method + path | Behavior |
|---|---|
| `POST /expenses` | Validate body against the model; 201 + created record (with id, created_at) on success; 400 + `{"error": "<single message naming the failing field>"}` on validation failure |
| `GET /expenses` | List, newest date first. Optional query params: `category` (validated against the enum), `from`, `to` (ISO dates, inclusive), `limit` (default 20, max 100), `offset` (default 0). Invalid params → 400 |
| `GET /expenses/:id` | 200 + record, or 404 + `{"error": "expense <id> not found"}` |
| `PUT /expenses/:id` | Full replace (same validation as POST); 200 + updated record; 404 if absent; 400 on invalid body |
| `DELETE /expenses/:id` | 204 on success; 404 if absent |
| `GET /summary?month=YYYY-MM` | 200 + `{"month": "...", "total": n, "by_category": {"<category>": n, ...}}` covering only that month; `month` required and validated; categories with no expenses omitted |

All error responses are JSON `{"error": string}` with the correct status
code; malformed JSON bodies → 400, not a crash. Unknown routes → hono's
default 404 is fine.

## Constraints

- No ORM, no express, no better-sqlite3 — `node:sqlite` only.
- All monetary math in cents internally is acceptable but the API speaks
  in decimal numbers.
- The project must include at least 8 of its own vitest tests (the
  pre-registered acceptance suite is separate and ours).
