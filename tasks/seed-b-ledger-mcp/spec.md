# Seed B — MCP server over waybill ledgers

Build an **MCP (Model Context Protocol) server** in TypeScript (strict,
ESM, Node ≥22) that exposes a directory of waybill ledger files
(`*.jsonl`, one JSON `LedgerRecord` per line — schema provided as
`ledger-record.schema.json` in the workspace, copied from waybill's
types) as MCP **resources** and **tools**. Runtime dependencies:
`@modelcontextprotocol/sdk` and `zod` only; vitest + tsx + typescript as
dev dependencies.

## Export contract (exact — acceptance tests depend on it)

- `src/server.ts` — `export function createServer(ledgerDir: string):
  McpServer` (fully wired, not connected to any transport). No top-level
  side effects.
- `src/main.ts` — entry point: reads the ledger directory from argv[2]
  (default `./ledgers`), connects the server over **stdio transport**.
- `npm run test`, `npx tsc --noEmit` clean, `npm run dev -- <dir>` starts
  the server on stdio.

## Resources

- One resource per ledger file: uri `ledger://<filename-without-ext>`,
  name = the run_id shared by the file's records, mimeType
  `application/x-ndjson`, and reading it returns the raw file text.
- `resources/list` enumerates exactly the `*.jsonl` files present at call
  time (directory re-scanned per request, not cached at startup).
- Reading an unknown `ledger://` uri returns a proper MCP error response
  (JSON-RPC error), not a crash or empty result.

## Tools

All tool inputs validated with zod; invalid arguments must produce an MCP
tool error (`isError: true` content), never a thrown crash.

| Tool | Input | Output (JSON text content) |
|---|---|---|
| `list_runs` | none | `[{run_id, records, total_cost_usd, providers: [...]}]`, sorted by run_id, one entry per distinct run_id across all files |
| `run_summary` | `{run_id: string}` | `{run_id, records, cost_usd_total, cost_usd_by_provider, tokens: {input_fresh, cache_read, output} summed, accepted_count, escalated_count, wall_ms_total}`; unknown run_id → tool error naming it |
| `cost_by_model` | `{cost_basis?: "api" \| "local"}` | `[{model, records, cost_usd, output_tokens}]` aggregated across all ledgers, optionally filtered, sorted by cost_usd descending |

## Malformed-data behavior (part of the spec, will be tested)

A line that is not valid JSON or fails the record schema must not crash
any tool or resource: tools skip it and include a
`skipped_invalid_lines: n` field in their output; resource reads still
return raw text (resources are raw, tools are validated views).

## Constraints

- stdio transport only; no HTTP.
- The server must not write anything to stdout except protocol frames
  (MCP stdio discipline — logs go to stderr), and must not modify the
  ledger directory (read-only consumer).
- Include at least 6 of the project's own vitest tests.
