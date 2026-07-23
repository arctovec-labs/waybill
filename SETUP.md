# Rig setup

Reproduces the Layer-1 environment on macOS (Apple Silicon). Reference
hardware: M1 Max, 64 GB unified memory.

## 1. LM Studio

1. Install LM Studio and the `lms` CLI.
2. **Disable Auto-Evict** (Developer tab → Server Settings). By default LM
   Studio keeps at most one JIT-loaded model resident; the routing setup
   needs the triage and coder models loaded simultaneously.
3. Download the lineup (see README table). Missing from a typical library:
   `Qwen3.6-35B-A3B` (Q4_K_XL dynamic) — and re-fetch `Qwen3.5-9B` at 8-bit;
   small models pay a measurable quality tax at 4-bit.
4. Pin the resident set with no TTL (models loaded via `lms load` have no
   TTL by default):

   ```sh
   lms server start
   lms load nemotron-3-nano-4b
   lms load qwen3.6-35b-a3b
   ```

   The summarizer (`gpt-oss-20b`) and scribe (`qwen3.5-9b`) can JIT-load on
   demand; they fit alongside the pinned pair in 64 GB.

## 2. opencode

```sh
npm i -g opencode-ai@latest   # or: brew install anomalyco/tap/opencode
```

Then, from this repo:

0. Cloud models route through OpenRouter (`openrouter/anthropic/...`):
   export `OPENROUTER_API_KEY` (a dedicated, credit-capped key). Note
   OpenRouter version dialect uses dots (`claude-haiku-4.5`) where the
   native Anthropic API uses dashes (`claude-haiku-4-5`). Without a key,
   runs on the default build agent die with an opaque "Unexpected server
   error" — verified 2026-07-10/11.
1. Run `lms ls` and confirm the model keys under `provider.lmstudio.models`
   in `opencode.json` exactly match LM Studio's model IDs — opencode does
   not auto-discover them, and a mismatch fails at request time, not startup.
2. Run `opencode models` and confirm the Anthropic model IDs
   (`anthropic/claude-sonnet-5` etc.) match what your account exposes;
   adjust `opencode.json` if the IDs have moved.
3. Smoke-test each local subagent from the opencode TUI:
   `@summarize`, `@triage`, `@scribe`, `@local-coder`.

## 3. Known traps (verified July 2026)

- **Prompt caching silently breaks if the system prompt varies between
  calls.** opencode renders an `<available_skills>` block; with the same
  skills installed in two discovery roots (e.g. `~/.claude/skills` and
  `~/.agents/skills`) the surviving `<location>` path is chosen
  non-deterministically per process — one flipped line = whole-prefix cache
  miss = ~12× per-turn overpay on Anthropic-family models, while token
  counts still look plausible (writes present). This repo sets
  `"permission": {"skill": "deny"}` to remove the block (we don't use
  skills; it also saves ~2.6k tokens/call). If you need skills, ensure they
  live in exactly one root. Verify caching after ANY harness change: turn 2
  of a `opencode run --continue` must show `tokens.cache.read > 0` in
  opencode.db.
- OpenRouter load-balances Anthropic models across backends (Anthropic,
  Bedrock, Vertex) and caches don't span them — this repo pins
  `provider: {"order": ["anthropic"], "allow_fallbacks": false}` per cloud
  model in opencode.json.
- **Headless `opencode run` intermittently hangs at startup without
  `--print-logs`** (before any API call or session row; the process looks
  alive, spends nothing). Same invocation with `--print-logs` runs
  immediately — observed 3-for-3 on one prompt, ~12 launches total
  (2026-07-11). Suspected non-TTY output race. Until fixed upstream, pass
  `--print-logs` on every unattended run, and treat "no opencode.db
  session row within a minute" as hung.
- **Headless `opencode run` deadlocks silently on any permission that
  evaluates to "ask"** — no TTY, no answer, no timeout, and the process
  looks busy while spending nothing (flat billing is the tell). Verified
  twice (2026-07-11): (a) agent-level `permission.bash` pattern maps are
  not honored (agent-level `edit` is) — bash fell back to ask; (b) even
  with a top-level pattern map ending in `"*": "deny"`, a PIPELINE like
  `npx tsc | head -40` evaluates segments separately and mixed verdicts
  escalate to ask. Before any unattended run, ensure every reachable
  permission is a hard allow or deny, and know that pattern fallbacks do
  not cover pipeline arbitration. Bonus dollar cost: a hang >5 min expires
  the Anthropic prompt cache, so the resumed session pays a full-context
  cache re-write.
- opencode's system prompt + tool definitions run ~9.6–10.3k input tokens,
  and LM Studio JIT-loads unlisted models at its default 4096 context — so a
  model that isn't pre-loaded at ≥16k fails instantly
  (`n_keep >= n_ctx`). Pre-load every subagent model:
  `lms load <key> --context-length 16384`.
- A failed JIT load can leave a stale 4096-ctx instance **with a TTL**;
  a later `lms load` then creates a `:2` instance while the base identifier
  still routes to the stale one. `lms ps`, unload both, reload clean.
- `opencode run --agent <subagent>` refuses subagents ("not a primary
  agent") and silently falls back to the default build agent. To exercise a
  subagent's model non-interactively, use `-m <provider/model>`; the true
  subagent path only runs via a primary agent's task tool.
- Small local models may emit malformed tool calls that LM Studio's
  OpenAI-compat layer can't parse. The `summarize`/`triage`/`scribe`
  subagents have tools denied for exactly this reason — they take input and
  return text.
- A known LM Studio regression breaks tool calls with `stream: true` in
  multi-turn tool conversations; if `local-coder` stalls mid-task, disable
  streaming for the local provider and retest.
- The opencode TUI's token counter does **not** include subagent usage.
  Per-agent token/cost accounting comes from opencode's persisted per-step
  usage data (see `docs/experiment-design.md` § measurement).
