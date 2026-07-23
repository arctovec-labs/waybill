# Fixture EXPECTED values (hand-computed)

All records validate against waybill's `LedgerRecordSchema` (src/types.ts).
Sums below are exact (no floating rounding needed at this scale); acceptance
tests compare with a ±1e-9 tolerance per acceptance.md.

## run-alpha.jsonl (5 records, run_id "run-alpha")

| seq | provider | model | cost_basis | cost_usd | input_fresh | cache_read | output | accepted | escalated_to |
|---|---|---|---|---|---|---|---|---|---|
| 0 | anthropic | anthropic/claude-sonnet-5 | api | 0.05 | 1000 | 2000 | 500 | true | null |
| 1 | openrouter | openrouter/anthropic/claude-opus-4.8 | api | 0.10 | 500 | 1000 | 300 | true | null |
| 2 | lmstudio | lmstudio/qwen3.6-35b-a3b | local | 0 | 2000 | 0 | 800 | true | null |
| 3 | lmstudio | lmstudio/qwen3.5-9b | local | 0 | 300 | 0 | 100 | false | anthropic/claude-sonnet-5 |
| 4 | anthropic | anthropic/claude-sonnet-5 | api | 0.025 | 100 | 5000 | 200 | true | null |

- records: 5
- total_cost_usd: 0.05 + 0.10 + 0 + 0 + 0.025 = **0.175**
- tokens: input_fresh = 1000+500+2000+300+100 = **3900**; cache_read = 2000+1000+0+0+5000 = **8000**; output = 500+300+800+100+200 = **1900**
- cost_usd_by_provider: anthropic = 0.05+0.025 = **0.075**; openrouter = **0.10**; lmstudio = **0**
- accepted_count = **4** (seq 0,1,2,4); escalated_count = **1** (seq 3, escalated_to set)
- wall_ms_total = 3000+4000+6000+1000+2000 = **16000**
- distinct providers: anthropic, openrouter, lmstudio (3)

## run-beta.jsonl (3 records, run_id "run-beta")

| seq | provider | model | cost_basis | cost_usd | input_fresh | cache_read | output | accepted | escalated_to |
|---|---|---|---|---|---|---|---|---|---|
| 0 | anthropic | anthropic/claude-sonnet-5 | api | 0.04 | 400 | 0 | 150 | true | null |
| 1 | lmstudio | lmstudio/qwen3.6-35b-a3b | local | 0 | 600 | 0 | 250 | true | null |
| 2 | openrouter | openrouter/anthropic/claude-opus-4.8 | api | 0.08 | 200 | 1000 | 100 | false | anthropic/claude-sonnet-5 |

- records: 3
- total_cost_usd: 0.04 + 0 + 0.08 = **0.12**
- tokens: input_fresh = 400+600+200 = **1200**; cache_read = 0+0+1000 = **1000**; output = 150+250+100 = **500**
- cost_usd_by_provider: anthropic = **0.04**; lmstudio = **0**; openrouter = **0.08**
- accepted_count = **2**; escalated_count = **1**
- wall_ms_total = 2500+3500+1500 = **7500**
- distinct providers: anthropic, lmstudio, openrouter (3)

## run-mixed.jsonl (4 lines: 2 valid + 1 non-JSON + 1 schema-invalid, valid records' run_id "run-mixed")

| line | content | valid? |
|---|---|---|
| 1 | seq 0, anthropic/claude-sonnet-5, cost_usd 0.03, input_fresh 300, cache_read 500, output 100 | valid |
| 2 | seq 1, lmstudio/qwen3.5-9b, cost_usd 0, input_fresh 150, output 80 | valid |
| 3 | `this is not valid json at all {{{` | invalid — not JSON |
| 4 | seq 2, cost_usd: -1 | invalid — fails LedgerRecordSchema (cost_usd must be >= 0) |

- skipped_invalid_lines: **2** (lines 3 and 4)
- valid records: **2**
- total_cost_usd (valid only): 0.03 + 0 = **0.03**
- tokens (valid only): input_fresh = 300+150 = **450**; cache_read = 500+0 = **500**; output = 100+80 = **180**
- cost_usd_by_provider (valid only): anthropic = **0.03**; lmstudio = **0**
- accepted_count = **2**; escalated_count = **0**
- wall_ms_total (valid only) = 1200+900 = **2100**
- distinct providers (valid only): anthropic, lmstudio (2)

## list_runs (across all 3 files, sorted by run_id)

| run_id | records | total_cost_usd | distinct providers |
|---|---|---|---|
| run-alpha | 5 | 0.175 | 3 |
| run-beta | 3 | 0.12 | 3 |
| run-mixed | 2 | 0.03 | 2 |

Sort order run-alpha < run-beta < run-mixed (alphabetical) — already matches
insertion order.

## cost_by_model (aggregated across all 3 files, valid records only, 10 total valid records = 5+3+2)

| model | cost_basis | records | cost_usd | output_tokens |
|---|---|---|---|---|
| anthropic/claude-sonnet-5 | api | 4 | 0.05+0.025+0.04+0.03 = **0.145** | 500+200+150+100 = **950** |
| openrouter/anthropic/claude-opus-4.8 | api | 2 | 0.10+0.08 = **0.18** | 300+100 = **400** |
| lmstudio/qwen3.6-35b-a3b | local | 2 | **0** | 800+250 = **1050** |
| lmstudio/qwen3.5-9b | local | 2 | **0** | 100+80 = **180** |

- Unfiltered, sorted by cost_usd descending: openrouter/anthropic/claude-opus-4.8 (0.18), anthropic/claude-sonnet-5 (0.145), then the two lmstudio models tied at 0 (order between ties unspecified by spec).
- `{cost_basis: "local"}` filter: returns exactly the two lmstudio models (4 local records total across all files: 2 in run-alpha, 1 in run-beta, 1 in run-mixed).
- `{cost_basis: "cloud"}`: invalid enum value (only "api"/"local" allowed) — must produce a tool error, not a crash.

## run_summary for run-alpha (check 8 fixture — the 5-record run)

- records: 5, cost_usd_total: 0.175
- cost_usd_by_provider: {anthropic: 0.075, openrouter: 0.10, lmstudio: 0}
- tokens: {input_fresh: 3900, cache_read: 8000, output: 1900}
- accepted_count: 4, escalated_count: 1
- wall_ms_total: 16000
