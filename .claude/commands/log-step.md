---
description: Document the steps just taken into the build notes (sessions/, model-outcomes, costs)
---

Update the build notes at `docs/build-notes/` in this repo:

1. Append to today's `sessions/YYYY-MM-DD-session-NN.md` (create with the
   next NN if none exists): what was built or attempted since the last
   entry, what failed and why, which models/agents did the work. Never
   rewrite prior entries.
2. Add a row to `model-outcomes.md` for every task delegated to a model
   since the last entry: task class, model, accepted/escalated/failed, note.
3. Add rows to `costs.md` for any new token/cost figures — every number
   with its source (ledger file, tokenscope output, dashboard, or
   "estimated").
4. If a decision was made that shapes the experiment, add it to
   `decisions.md` with rationale and rejected alternatives.

$ARGUMENTS
