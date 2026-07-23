# tasks/ — Layer-3 seed projects (pre-registered)

> **STATUS: APPROVED by Andy 2026-07-12, as drafted. Specs + runnable
> acceptance suites committed together at approval, per pre-registration
> order. No arm has run yet; nothing here changes after arms run.**
>
> Suite-repair rule (declared at approval, before any arm run): if an
> acceptance-suite DEFECT (crash, wrong import, harness bug) surfaces
> when first pointed at a real workspace, it may be repaired only where
> the fix does not alter any check's substance or bounds, and every such
> repair is documented in the session notes. Check substance is frozen.

A seed is a project waybill builds from a prompt, once per arm (A:
all-cloud, B: hybrid), identical spec, fresh workspace per run. The two
seeds are complexity-graded — the difficulty gradient is itself an axis
of the delegation-frontier table:

| Seed | Domain | Why this difficulty band |
|---|---|---|
| A — expenses REST API (hono) | CRUD + validation + SQLite: the most training-data-dense genre that still has real failure modes (validation edges, aggregation, persistence) | Floor: if a hybrid arm can't clear well-trodden CRUD, the frontier is below "boring backend work" |
| B — MCP server over waybill's ledgers | Protocol implementation against a spec that post-dates most local models' training-data density; structured errors; self-referential dogfood (waybill's own ledgers become the data source) | Ceiling probe: protocol-shaped work with thin training-data support |

## Conventions (both seeds)

- Spec (`spec.md`) is the exact prompt both arms receive — no arm-specific
  wording, ever.
- `acceptance.md` enumerates the pre-registered checks. All checks for
  both seeds are **mechanical** (tests pass or they don't); no
  model-judged gradings in either seed.
- Each spec pins an **export contract** (module shapes, env vars, file
  paths) so acceptance tests can drive the built artifact without
  arm-specific knowledge.
- Acceptance tests run against the built project in its fresh workspace;
  they are written by us (not by either arm) and never tuned after an arm
  runs. A failing check stays failed in the ledger.
- Grading: end-task pass rate = fraction of pre-registered checks passing
  at "arm declares done." Escalations, repairs, and invalid tool calls
  are counted from opencode.db + ledgers as in Layer 2.
