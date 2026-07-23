# waybill

**An agent orchestrator that treats model choice like a scheduler treats CPU — and shows you the bill.**

Give it a task. It decomposes the task into subtasks, routes each subtask to a
worker model according to an explicit, declarative routing policy — local
models served by [LM Studio](https://lmstudio.ai), or cloud models from
Anthropic and OpenAI — verifies results at the seams, and emits a **ledger**:
every subtask, which model ran it, tokens in and out, dollars, and whether the
output was accepted or escalated to a stronger model.

A waybill is the freight document that records a shipment's route and charges.
That's the product: no learned router, no hidden state. If a subtask went to a
4B model on your laptop, the ledger says so, and the policy file says why.

## Why this exists

Per-query model routing is well-trodden ground — FrugalGPT, RouteLLM,
RouterBench, and a shelf of products. The hobbyist version of "frontier model
thinks, local model grunts" has been rediscovered a dozen times. What nobody
has published is **rigorous measurements of the frontier-orchestrator +
local-worker loop**: how many tokens actually move off the API, what it does
to task success, and what it costs in wall-clock time — measured against the
honest baseline (prompt-cached API pricing, not list price).

This repo is both the instrument and the experiment.

## The bootstrap (built in public, in three layers)

1. **Layer 1 — the agent tooling in this repo.** Shared agent definitions,
   commands, and harness configs (`.claude/`, `opencode.json`)
   that route work between local models and Claude by task class. This layer
   is hand-built. Everything after it is not.
2. **Layer 2 — those agents build waybill.** The orchestrator CLI in `src/`
   is developed by the Layer-1 routing setup, with every session's token
   usage recorded. The build log is itself a dataset.
3. **Layer 3 — waybill builds new projects.** Give waybill a project prompt;
   it runs the decompose → route → execute → verify loop, choosing local or
   Claude per task class, and emits the ledger.

## Architecture (v1)

```
task spec ──> decompose ──> route ──> execute ──> verify ──> ledger
                 │             │          │           │
            (orchestrator  (routing   (workers:   (acceptance
              model, per    policy,    local via    checks; failed
              policy)       JSON)      LM Studio,   output escalates
                                       cloud APIs,  per policy)
                                       opencode for
                                       coding tasks)
```

- **CLI, not a platform.** `waybill validate policies/hybrid.json` reads an
  arm's routing table; `waybill ledger` meters a completed run. (The `run`
  execution loop is a v1 stub today — see [Getting started](#getting-started).)
- **Routing policies are JSON config**, versioned in-repo. A policy maps task
  classes (classify, summarize, draft, code, review, orchestrate) to models
  with escalation rules. The experiment arms are literally these files.
- **Coding subtasks shell out to [opencode](https://opencode.ai)** with
  per-subagent model pinning. waybill's job is decomposition, routing, and
  metering — not being another coding agent.
- **Stack:** TypeScript, AI SDK for provider plumbing (Anthropic, OpenAI, and
  OpenAI-compatible local endpoints).

## Getting started

Reference platform: macOS on Apple Silicon (M1 Max / 64 GB), Node ≥ 22. Local
worker models are served by LM Studio, coding subtasks shell out to opencode,
and cloud roles route through OpenRouter. The full rig setup — the model
lineup, the LM Studio and opencode configuration, and a hard-won list of
headless-agent traps — is in [SETUP.md](SETUP.md). Read it before your first
run.

Install and build the CLI:

```sh
npm install
npm run build
waybill --help          # or, without building: npm run dev -- --help
npm test                # run the vitest suite
```

Three commands, and the README is honest about which ones do real work today:

- `waybill validate policies/hybrid.json` — validates a routing policy and
  prints its `task class -> model -> accept -> escalate_to` table. The
  fastest way to read what an arm actually does.
- `waybill ledger <sessionId> --run-id <id> --arm <A|B>` — reads a delegated
  run's per-step token usage from opencode's `opencode.db` and emits
  append-only `LedgerRecord` JSONL: the tokens-and-dollars record every
  figure in the write-up cites. See `waybill ledger --help` for the
  `--accepted-map`, `--out`, and `--db` options.
- `waybill run <taskfile> --policy <policy>` — **v1 stub.** It loads the
  policy and prints the routing table, then stops. The decompose → route →
  execute loop is not wired into the CLI yet. For now the arm builds are
  driven through opencode with the policy's models pinned per subagent, in a
  fresh sandboxed workspace per run, then metered with `waybill ledger`. The
  CLI's job so far is the policy and the ledger, not the execution.

## The experiment

waybill builds real projects under two arms with **identical task specs and
fresh workspaces**:

- **Arm A — all-cloud:** orchestration and every worker on Claude.
- **Arm B — hybrid:** the same spec, with a routing policy that sends
  delegable task classes (and their share of orchestration) to local models
  on an M1 Max / 64 GB running LM Studio.

**Acceptance tests are written before either arm runs.** Grading is
mechanical: the tests pass or they don't. Each build produces two ledgers and
two pass rates. Stochastic variance is acknowledged — arms are run N times
where budget allows, and single-run results are labeled as such.

Metrics per arm: dollars (against *cached* API pricing — the honest
baseline), tokens by source, subtask acceptance/escalation rate, end-task
pass rate, wall-clock time.

See [docs/experiment-design.md](docs/experiment-design.md) for the full
methodology and [SETUP.md](SETUP.md) to reproduce the rig.

### Local model lineup (July 2026)

| Role | Model | Quant |
|---|---|---|
| Classify / triage | Nemotron-3-Nano-4B | Q4_K_M |
| Structured output / light code | Qwen3.5-9B | 8-bit |
| Summarize / context compression | gpt-oss-20b | MXFP4 |
| Coding workhorse | Qwen3.6-35B-A3B | Q4_K_XL |
| Agentic-coding comparison arm | Devstral-Small-2-24B | 4-bit MLX |
| Ceiling (optional) | Qwen3-Coder-Next 80B-A3B | Q4_K_S |

Quant choices follow published degradation data: 8-bit for small models and
the summarizer role (long-context is the most fragile axis under 4-bit),
dynamic 4-bit only for the big MoEs.

## Reproduce the experiment

Everything the write-up measures is in this repo:

- **The arms** are the policy files in [`policies/`](policies/):
  `all-cloud.json` (Arm A) and `hybrid.json` / `hybrid-v2.json` /
  `hybrid-v3.json` (Arm B and its tuned variants). The only difference
  between two arms is which file the run uses.
- **The seeds** are in [`tasks/`](tasks/): `seed-a-expenses-api` (the CRUD
  floor) and `seed-b-ledger-mcp` (the protocol-shaped ceiling probe). Each
  seed has a frozen `spec.md` — the exact prompt both arms receive — and a
  pre-registered `acceptance/` suite. [tasks/README.md](tasks/README.md)
  records the pre-registration order and the suite-repair rule.
- **The results** are in [`ledgers/`](ledgers/): raw per-run JSONL, committed
  as produced, one file per run. Nothing is edited after a run.
- **The methodology** — grading, the cached-pricing baseline, and how cost is
  read from `opencode.db` — is in
  [docs/experiment-design.md](docs/experiment-design.md).

To reproduce a run: set up the rig per [SETUP.md](SETUP.md), point opencode at
a seed's `spec.md` with the arm policy's models pinned per subagent, run that
seed's pre-registered acceptance suite against the built workspace, and
extract the ledger with `waybill ledger`. Grade only on the mechanical
acceptance checks. Expect stochastic variance run to run — the central finding
is that within-arm spread is wider than the gap between arms, so a single run
of each arm will not reproduce the reported means. Run each arm several times.

## Repo layout

```
src/            orchestrator CLI (built in Layer 2)
policies/       routing policies — the experiment arms
tasks/          task specs + pre-registered acceptance tests
ledgers/        raw run ledgers, committed as produced (JSONL)
docs/           experiment design, methodology notes, findings
opencode.json   opencode agent + model config (Layer 1)
.claude/        Claude Code agents and commands (Layer 1)
```

## Status

Pre-alpha, built in public. The first full experiment is complete: ten arm
runs across two seeds, every run passing its pre-registered acceptance suite.
The ledgers are in [`ledgers/`](ledgers/). The CLI does policy validation and
ledger extraction today; the decompose → route → execute loop is still the v1
stub noted above. The write-up will be published at
[arctovec.tech](https://arctovec.tech).

## License

This project is licensed under the GNU General Public License v3.0. See
[LICENSE](LICENSE).
