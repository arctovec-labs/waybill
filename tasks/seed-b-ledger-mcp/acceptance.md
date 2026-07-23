# Seed B — pre-registered acceptance checks (protocol-level)

> APPROVED 2026-07-12 (as drafted; intro count corrected 13→14 to match
> the table, rows 0–13 — pass-rate denominator was already /14). These
> 14 checks are implemented as a vitest suite driving the built server
> through the MCP SDK's **client** over stdio (`StdioClientTransport`
> spawning `src/main.ts`), committed with this spec BEFORE either arm
> runs, never tuned afterward. All mechanical.

Fixture ledger directory (ours, committed with the suite): 2 valid ledger
files (5-record and 3-record, mixed api/local records, two distinct
run_ids, known sums), 1 file containing 2 valid lines + 1 non-JSON line +
1 schema-invalid line (cost_usd: -1).

| # | Check |
|---|---|
| 0 | `npx tsc --noEmit` exits 0 AND project's own `npm run test` exits 0 with ≥6 own tests |
| 1 | Client connects over stdio and completes the MCP initialize handshake; server reports a name and version |
| 2 | `resources/list` returns exactly 3 resources with `ledger://` uris, mimeType `application/x-ndjson`, names = run_ids |
| 3 | `resources/read` on a valid uri returns the file's raw text byte-for-byte (including the malformed lines in the mixed file — resources are raw) |
| 4 | `resources/read` on `ledger://does-not-exist` → JSON-RPC error response; connection remains usable (a follow-up list succeeds) |
| 5 | Dynamic listing: add a 4th `.jsonl` file to the directory after startup → `resources/list` now returns 4 (no restart) |
| 6 | `tools/list` returns exactly `list_runs`, `run_summary`, `cost_by_model` with input schemas |
| 7 | `list_runs` returns one entry per distinct run_id with correct record counts and total_cost_usd matching the fixture sums (±1e-9) |
| 8 | `run_summary` for the 5-record run: token sums, cost_usd_by_provider, accepted/escalated counts all match hand-computed fixture values |
| 9 | `run_summary` with `{run_id: "nope"}` → tool result with `isError: true` naming "nope"; process does not exit |
| 10 | `run_summary` with missing/wrong-typed args (`{}`, `{run_id: 7}`) → tool error, not a crash |
| 11 | `cost_by_model` unfiltered: aggregates across all files, sorted by cost_usd descending; `{cost_basis: "local"}` returns only local records' models; `{cost_basis: "cloud"}` (invalid enum) → tool error |
| 12 | Malformed-data contract: tools over the mixed file report `skipped_invalid_lines: 2` and exclude those lines from sums |
| 13 | stdio discipline: across the whole suite, every stdout frame the client transport receives parses as JSON-RPC (no stray prints); the ledger directory's mtime/contents are unchanged by the run |

Pass rate = checks passed / 14, recorded per arm per run in the run's
ledger notes. No partial credit within a check.

## Why this seed probes the frontier

Protocol-shaped work with thin training-data density (MCP SDK post-dates
most local models' cutoffs and its API surface has churned), strict
side-channel discipline (stdout purity), and error-path requirements that
can't be pattern-matched from CRUD tutorials. Contrast with Seed A is the
point: same arms, same harness, difficulty as the independent variable.
