# waybill — agent instructions

waybill is an agent orchestrator with a cost ledger: decompose → route →
execute → verify → ledger. Read README.md for the architecture and
docs/experiment-design.md for the experiment. This project is itself the
experiment: it is being built by agent routing (Claude + local models via
LM Studio), and the build process is measured and published.

## Documentation protocol (mandatory)

**Document every step taken and every model outcome, as you work — not
after.** The build process is itself measured; an undocumented step is a
lost data point.

All documentation goes to `docs/build-notes/` in this repo.

- **Session narrative** → `docs/build-notes/sessions/YYYY-MM-DD-session-NN.md`,
  append only. What was built or attempted, what failed and why, which models
  did the work. Dead ends are material — record them with the same care as
  successes.
- **Every delegated task with an observable outcome** → row in
  `docs/build-notes/model-outcomes.md`: task class, model,
  accepted/escalated/failed, one-line note.
- **Decisions** that shape the experiment → row in
  `docs/build-notes/decisions.md` with rationale and rejected alternatives.
- **Costs and token counts** → `docs/build-notes/costs.md`. Every number
  carries a source (ledger file, tokenscope output, provider dashboard, or
  "estimated"). No unsourced numbers, ever.

## Working conventions

- Routing policies (`policies/*.json`) are the experiment arms. Do not
  change them casually; a policy change mid-experiment invalidates
  cross-run comparison. Propose changes as new policy versions
  (`hybrid-v2`), never edits to a version that has ledgers against it.
- `ledgers/` is append-only, committed raw, never edited.
- Acceptance tests in `tasks/` are pre-registered: written and
  committed before any arm runs against them. Do not tune a test after
  seeing an arm's output.
- Delegate per the routing intent: summarization, classification, and
  drafting go to the local subagents (`@summarize`, `@triage`, `@scribe`,
  `@local-coder` in opencode) rather than being done inline by the primary
  model, unless the task genuinely needs frontier judgment. When a local
  output is unusable, escalate — and record the escalation.
- Before declaring a coding task done, send the completed artifact plus its
  spec to `@review` (strongest available model). Mechanical checks (tsc,
  tests) catch what they catch; the review pass exists for what they can't:
  API misuse that typechecks, silent spec drift, missing failure handling.
  Record the verdict — review catches are delegation-frontier data.
- TypeScript, strict mode. Keep the CLI boring: no hidden state, no learned
  routing, everything explainable from the policy file and the ledger.
- Do not push to any remote or publish anything without Andy's explicit go.
