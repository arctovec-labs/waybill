# Seed A acceptance suite

Grades a built workspace's `src/app.ts` / `src/server.ts` against
`tasks/seed-a-expenses-api/spec.md` via the 16 checks enumerated in
`tasks/seed-a-expenses-api/acceptance.md`.

Run: `SEED_WORKSPACE=<absolute path to built workspace> npm test`

This suite is pre-registered: committed before any experiment arm runs
against it, and never tuned afterward based on an arm's output.
