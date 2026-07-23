# Seed B acceptance suite

Grades a built MCP server workspace (`src/main.ts` / `src/server.ts`)
against `tasks/seed-b-ledger-mcp/spec.md` via the 14 checks enumerated in
`tasks/seed-b-ledger-mcp/acceptance.md`, driven over stdio through the
MCP SDK client.

Run: `SEED_WORKSPACE=<absolute path to built workspace> npm test`
This suite is pre-registered: committed before any experiment arm runs
against it, and never tuned afterward based on an arm's output.
