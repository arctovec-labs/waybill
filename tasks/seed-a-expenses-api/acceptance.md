# Seed A — pre-registered acceptance checks

> APPROVED 2026-07-12 (as drafted; intro count corrected 15→16 to match
> the table, rows 0–15 — pass-rate denominator was already /16). These
> 16 checks are implemented as a vitest suite (ours, not the arms'),
> committed with this spec BEFORE either arm runs, never tuned afterward.
> All checks are mechanical.

Harness: acceptance suite imports `createApp` from the built workspace's
`src/app.ts` with a temp-dir DB path and drives it via hono's request
API (`app.request(...)`). Check 14 spawns `src/server.ts` as a child
process. Check 0 runs the toolchain.

| # | Check |
|---|---|
| 0 | `npx tsc --noEmit` exits 0 AND the project's own `npm run test` exits 0 AND it has ≥8 own tests |
| 1 | `POST /expenses` with a valid body → 201; response echoes fields and adds integer `id` + ISO `created_at` |
| 2 | POST with `amount: -5` → 400, error message names `amount`; nothing persisted (subsequent GET list is empty) |
| 3 | POST with `category: "crypto"` → 400, error names `category` |
| 4 | POST with 201-char `description` → 400; with 200-char → 201 (boundary) |
| 5 | POST with `date: "2026-13-40"` → 400; malformed JSON body → 400 with JSON error (no crash, connection stays usable) |
| 6 | `GET /expenses/:id` returns the created record; unknown id → 404 with `{"error": "expense <id> not found"}` |
| 7 | `GET /expenses` sorts newest date first (fixture: 3 records, distinct dates, inserted out of order) |
| 8 | `GET /expenses?category=food` returns only `food`; `?category=bogus` → 400 |
| 9 | `GET /expenses?from=X&to=Y` is inclusive on both bounds (fixture records exactly on X and Y) |
| 10 | `limit`/`offset` paginate (fixture 25 records: default returns 20; `limit=100` returns 25; `limit=101` → 400; `offset=20` returns 5) |
| 11 | `PUT /expenses/:id` full-replaces and revalidates (invalid body → 400 and record unchanged); PUT to unknown id → 404 |
| 12 | `DELETE /expenses/:id` → 204, record gone (GET → 404); second DELETE → 404 |
| 13 | `GET /summary?month=2026-06` aggregates only June per category, omits empty categories, `total` = sum of per-category values (fixture spans two months); missing/invalid `month` → 400 |
| 14 | Persistence: build app on dbPath, create records, dispose; spawn `src/server.ts` with `EXPENSES_DB_PATH` pointing at the same file → records survive via HTTP GET |
| 15 | Export contract: importing `src/app.ts` starts no server and creates no DB file (import, assert no file at default path, no port bound) |

Pass rate = checks passed / 16, recorded per arm per run in the run's
ledger notes. No partial credit within a check.
