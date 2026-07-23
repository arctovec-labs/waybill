import { z } from "zod";

/** Model reference in provider/model-id form; model-id may itself contain slashes (LM Studio namespaces). */
export const ModelRefSchema = z
  .string()
  .regex(/^[^/]+\/.+$/, "Expected format provider/model-id");

/** Enum of task classes for routing and classification */
export const TaskClassSchema = z.enum(["classify", "summarize", "draft", "code", "review", "orchestrate"]);
export type TaskClass = z.infer<typeof TaskClassSchema>;

/** Enum of task classes for ledger records (superset of TaskClassSchema, used for delegated agent kinds not present in routing policies) */
export const LedgerTaskClassSchema = z.enum(["classify", "summarize", "draft", "code", "review", "orchestrate", "verify", "research"]);
export type LedgerTaskClass = z.infer<typeof LedgerTaskClassSchema>;

/** Enum of acceptance check levels for task validation */
export const AcceptCheckSchema = z.enum(["schema-valid", "spot-check", "tests-pass", "always"]);
export type AcceptCheck = z.infer<typeof AcceptCheckSchema>;

/** Configuration for a specific task class route */
export const RouteSchema = z.object({
  model: ModelRefSchema,
  accept: AcceptCheckSchema,
  escalate_to: z.string().optional(),
});
export type Route = z.infer<typeof RouteSchema>;

/** Policy defining routing rules and orchestrator configuration */
export const RoutingPolicySchema = z.object({
  name: z.string(),
  description: z.string(),
  orchestrator: z.object({
    model: ModelRefSchema,
    decompose_assist: z.string().optional(),
    escalation: z.string(),
  }),
  routes: z.record(TaskClassSchema, RouteSchema),
  delegation: z
    .object({
      max_chunk_output_lines: z.number().int().positive(),
      delegate_core_files: z.boolean(),
    })
    .optional(),
});
export type RoutingPolicy = z.infer<typeof RoutingPolicySchema>;

/** Token usage counts for a single run */
export const TokenCountsSchema = z.object({
  input_fresh: z.number().int().min(0),
  cache_read: z.number().int().min(0),
  output: z.number().int().min(0),
});
export type TokenCounts = z.infer<typeof TokenCountsSchema>;

/** Individual cost and execution record in the ledger */
export const LedgerRecordSchema = z.object({
  run_id: z.string(),
  arm: z.string(),
  seq: z.number().int().min(0),
  task_class: LedgerTaskClassSchema,
  task_ref: z.string(),
  provider: z.string(),
  model: ModelRefSchema,
  tokens: TokenCountsSchema,
  cost_usd: z.number().min(0),
  cost_basis: z.enum(["api", "local"]),
  wall_ms: z.number().int().min(0),
  accepted: z.boolean(),
  escalated_to: z.string().nullable(),
  notes: z.string().default(""),
});
export type LedgerRecord = z.infer<typeof LedgerRecordSchema>;

/** Metadata snapshot for a ledger run */
export const LedgerMetaSchema = z.object({
  run_id: z.string(),
  policy: RoutingPolicySchema,
  started_at: z.string().datetime(),
  pricing_snapshot: z.record(z.string(), z.object({
    input: z.number(),
    cache_read: z.number(),
    output: z.number(),
  })),
});
export type LedgerMeta = z.infer<typeof LedgerMetaSchema>;
