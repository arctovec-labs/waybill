# Ledgers

One JSONL file per run: `<utc-date>-<arm>-<task>-<seq>.jsonl`. Committed
raw, never edited. One record per subtask attempt:

```json
{
  "run_id": "2026-07-12-hybrid-hono-001",
  "arm": "hybrid-v1",
  "seq": 14,
  "task_class": "summarize",
  "task_ref": "read src/router/*.ts before edit planning",
  "provider": "lmstudio",
  "model": "gpt-oss-20b",
  "tokens": { "input_fresh": 18240, "cache_read": 0, "output": 412 },
  "cost_usd": 0.0,
  "cost_basis": "local",
  "wall_ms": 21384,
  "accepted": true,
  "escalated_to": null,
  "notes": ""
}
```

Field notes:

- `cost_usd` for API calls is computed from the provider's live pricing at
  run time, split by token category (fresh input, cache read/write, output);
  the pricing snapshot used is recorded once per run in a `_meta` record.
- `cost_basis` is `api` or `local`. Local runs carry `cost_usd: 0.0` in the
  ledger; amortization and power are applied at analysis time, not per
  record, and reported separately.
- `accepted: false` + `escalated_to` on the same record means the output was
  rejected at the verify seam and re-run on the stronger model — the re-run
  is its own record with the same `seq` lineage in `notes`.
