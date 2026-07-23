# Experiment design

## Question

How much of an AI-driven development workflow's volume can move from a
frontier API to local models before end-task quality degrades — and what
does that actually save, measured against the honest baseline?

## Arms

| Arm | Orchestration | Workers |
|---|---|---|
| A — all-cloud (control) | Claude | Claude (tiered: Haiku for cheap classes) |
| B — hybrid | Claude, with local decompose-assist | Local per routing policy; escalation to Claude |

The arms are the two files in `policies/`. Nothing else differs.

## Workloads

1. **Micro-bench (`bench/`):** graded tasks against pinned checkouts of OSS
   repos (hono primary, gin secondary), sourced from real merged PRs with
   linked issues. The merged PR is ground truth; the repo's test suite is
   the grader. Tasks use PRs merged after the driving models' training
   cutoffs.
2. **Project builds (`tasks/`):** waybill builds a new project from a
   prompt, once per arm, identical spec, fresh workspace.

## Pre-registration

Acceptance tests for every task are written and committed **before either
arm runs**. Grading is mechanical: tests pass or they don't. Where an
output is judged rather than executed (summaries, docs), the judging
procedure is written down first, judged by a model not participating in
either arm, and spot-checked by hand — the write-up discloses which
gradings were mechanical and which were judged.

## Metrics (per arm, per run)

- **Dollars** — computed against *prompt-cached* API pricing, since ~84% of
  agentic-session input tokens are cache reads at 0.1× list price in
  published measurements. Comparing local against list price overstates
  savings 4–8× and we decline to do it.
- **Tokens by source** — API fresh input / cache read / output vs local.
- **Acceptance / escalation rate per task class** — the delegation
  frontier: the smallest model that clears the bar per class.
- **End-task pass rate** — did the build's acceptance tests pass.
- **Wall-clock** — local models trade per-token speed for zero network
  round-trip and no rate-limit queueing; measure, don't assume.

## Variance

Agent runs are stochastic. Arms run N≥3 times where budget allows;
single-run results are labeled single-run and treated as anecdote, not
finding.

## Measurement plumbing

- opencode persists per-step usage (fresh input, cache read/write, output,
  cost) per child session; per-agent breakdowns via that data
  (`opencode-tokenscope` or waybill's own ledger reader).
- Local-side token counts come from LM Studio's server logs/API responses.
- Every run emits `ledgers/<run-id>.jsonl` — see `ledgers/README.md` for the
  record schema. Ledgers are committed raw.

## Threats to validity (tracked, not hidden)

- Harness prompts are tuned for frontier models; local underperformance may
  be scaffold mismatch, not capability. (Mitigation: report per-class, note
  known tool-calling issues; vendor-vs-independent benchmark gaps run 10–40
  points, so scaffold effects are first-order.)
- Model-as-judge gradings inherit judge bias; disclosed per task.
- Single machine (M1 Max 64 GB); throughput conclusions don't generalize to
  other hardware without re-measurement.
