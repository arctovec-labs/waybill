import { DatabaseSync } from "node:sqlite";
import { appendFileSync } from "node:fs";
import { LedgerRecordSchema, type LedgerRecord } from "./types.js";
import { z } from "zod";

/** Acceptance info keyed by session id: boolean shorthand or full object form. */
export const AcceptedMapSchema = z.record(
  z.string(),
  z.union([
    z.boolean(),
    z.object({
      accepted: z.boolean(),
      escalated_to: z.string().nullable().optional(),
      note: z.string().optional(),
    }),
  ])
);
export type AcceptedMap = z.infer<typeof AcceptedMapSchema>;

export interface SessionRow {
  id: string;
  parent_id: string | null;
  agent: string | null;
  model: string; // raw JSON text from the DB column
  cost: number;
  tokens_input: number;
  tokens_output: number;
  tokens_reasoning: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  time_created: number; // ms epoch
  time_updated: number; // ms epoch
  title: string;
}

export interface SessionUsage {
  main: SessionRow;
  children: SessionRow[];
}

const AGENT_TO_TASK_CLASS: Record<string, LedgerRecord["task_class"]> = {
  "local-coder": "code",
  coder: "code",
  scribe: "draft",
  summarize: "summarize",
  triage: "classify",
  review: "review",
  general: "verify",
  explore: "research",
};

/** Parse model JSON from a session row into structured form. */
function parseModelField(text: string): { id: string; providerID: string } {
  try {
    return JSON.parse(text) as { id: string; providerID: string };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed model JSON in session row: ${reason}`);
  }
}

/** Normalize a parsed model ref into provider/model-id form. */
function normalizeModelRef(parsed: { id: string; providerID: string }): string {
  return parsed.id.includes("/") ? parsed.id : `${parsed.providerID}/${parsed.id}`;
}

/** Load a main session row and its ordered child session rows from opencode.db. */
export function readSessionUsage(dbPath: string, sessionId: string): SessionUsage {
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const mainRow = db.prepare(
      "SELECT * FROM session WHERE id = ?"
    ).get(sessionId) as Record<string, unknown> | undefined;

    if (mainRow === undefined || mainRow === null) {
      throw new Error(`session not found: ${sessionId}`);
    }

    const main: SessionRow = {
      id: String(mainRow.id),
      parent_id: mainRow.parent_id == null ? null : String(mainRow.parent_id),
      agent: mainRow.agent == null ? null : String(mainRow.agent),
      model: String(mainRow.model),
      cost: Number(mainRow.cost),
      tokens_input: Number(mainRow.tokens_input),
      tokens_output: Number(mainRow.tokens_output),
      tokens_reasoning: Number(mainRow.tokens_reasoning),
      tokens_cache_read: Number(mainRow.tokens_cache_read),
      tokens_cache_write: Number(mainRow.tokens_cache_write),
      time_created: Number(mainRow.time_created),
      time_updated: Number(mainRow.time_updated),
      title: String(mainRow.title),
    };

    if (main.parent_id !== null) {
      throw new Error(
        `session ${sessionId} is a child session (parent: ${main.parent_id}); pass the orchestrator session id`
      );
    }

    const childRows = db.prepare(
      "SELECT * FROM session WHERE parent_id = ? ORDER BY time_created ASC"
    ).all(sessionId) as Record<string, unknown>[];

    const children: SessionRow[] = childRows.map((row) => ({
      id: String(row.id),
      parent_id: row.parent_id == null ? null : String(row.parent_id),
      agent: row.agent == null ? null : String(row.agent),
      model: String(row.model),
      cost: Number(row.cost),
      tokens_input: Number(row.tokens_input),
      tokens_output: Number(row.tokens_output),
      tokens_reasoning: Number(row.tokens_reasoning),
      tokens_cache_read: Number(row.tokens_cache_read),
      tokens_cache_write: Number(row.tokens_cache_write),
      time_created: Number(row.time_created),
      time_updated: Number(row.time_updated),
      title: String(row.title),
    }));

    return { main, children };
  } finally {
    db.close();
  }
}

/** Convert a SessionUsage into a schema-validated array of LedgerRecords, main first then children in time order. */
export function sessionToLedgerRecords(
  usage: SessionUsage,
  opts: {
    runId: string;
    arm: string;
    taskRef?: string;
    notes?: string;
    acceptedMap?: AcceptedMap;
  }
): LedgerRecord[] {
  if (opts.acceptedMap) {
    const validIds = new Set([usage.main.id, ...usage.children.map((c) => c.id)]);
    for (const key of Object.keys(opts.acceptedMap)) {
      if (!validIds.has(key)) {
        throw new Error(`acceptedMap key does not match any session id in usage: ${key}`);
      }
    }
  }

  const mainModel = parseModelField(usage.main.model);
  const normalizedMain = normalizeModelRef(mainModel);

  function buildNotes(sessionId: string, reasoning: number, cacheWrite: number): string {
    return `source: opencode.db ${sessionId}; reasoning ${reasoning}; cache_write ${cacheWrite}`;
  }

  function resolveAcceptance(
    sessionId: string,
  ): { accepted: boolean; escalated_to: string | null; note?: string } | undefined {
    const entry = opts.acceptedMap?.[sessionId];
    if (entry === undefined) return undefined;
    if (typeof entry === "boolean") {
      return { accepted: entry, escalated_to: null };
    }
    return { accepted: entry.accepted, escalated_to: entry.escalated_to ?? null, note: entry.note };
  }

  // Main session record (seq 0)
  const mainAcceptance = resolveAcceptance(usage.main.id);
  let mainNotes = opts.notes !== undefined
    ? buildNotes(usage.main.id, usage.main.tokens_reasoning, usage.main.tokens_cache_write) + `; ${opts.notes}`
    : buildNotes(usage.main.id, usage.main.tokens_reasoning, usage.main.tokens_cache_write);
  if (mainAcceptance?.note !== undefined) {
    mainNotes += `; ${mainAcceptance.note}`;
  }

  const mainRecord: LedgerRecord = {
    run_id: opts.runId,
    arm: opts.arm,
    seq: 0,
    task_class: "orchestrate",
    task_ref: opts.taskRef ?? "",
    provider: mainModel.providerID,
    model: normalizedMain,
    tokens: {
      input_fresh: usage.main.tokens_input,
      cache_read: usage.main.tokens_cache_read,
      output: usage.main.tokens_output + usage.main.tokens_reasoning,
    },
    cost_usd: usage.main.cost,
    cost_basis: mainModel.providerID === "lmstudio" ? "local" : "api",
    wall_ms: usage.main.time_updated - usage.main.time_created,
    accepted: mainAcceptance?.accepted ?? true,
    escalated_to: mainAcceptance?.escalated_to ?? null,
    notes: mainNotes,
  };

  // Child session records (seq 1..n)
  const childRecords: LedgerRecord[] = usage.children.map((child, index) => {
    const taskClass = AGENT_TO_TASK_CLASS[child.agent ?? ""];
    if (taskClass === undefined) {
      throw new Error(`unknown agent: ${child.agent}`);
    }

    const childModel = parseModelField(child.model);
    const normalizedChild = normalizeModelRef(childModel);

    const childAcceptance = resolveAcceptance(child.id);
    let childNotes = buildNotes(child.id, child.tokens_reasoning, child.tokens_cache_write);
    if (childAcceptance?.note !== undefined) {
      childNotes += `; ${childAcceptance.note}`;
    }

    return {
      run_id: opts.runId,
      arm: opts.arm,
      seq: index + 1,
      task_class: taskClass,
      task_ref: child.title,
      provider: childModel.providerID,
      model: normalizedChild,
      tokens: {
        input_fresh: child.tokens_input,
        cache_read: child.tokens_cache_read,
        output: child.tokens_output + child.tokens_reasoning,
      },
      cost_usd: child.cost,
      cost_basis: childModel.providerID === "lmstudio" ? "local" : "api",
      wall_ms: child.time_updated - child.time_created,
      accepted: childAcceptance?.accepted ?? true,
      escalated_to: childAcceptance?.escalated_to ?? null,
      notes: childNotes,
    };
  });

  // Validate all records before returning (throws on first failure)
  const validatedMain = LedgerRecordSchema.parse(mainRecord);
  const validatedChildren = childRecords.map((record) => LedgerRecordSchema.parse(record));

  return [validatedMain, ...validatedChildren];
}

/** Validate every record, then append them as JSON lines to filePath; never truncates. */
export function appendLedgerRecords(filePath: string, records: LedgerRecord[]): void {
  // Validate ALL records before touching the filesystem — no partial writes.
  const validated = records.map((record) => LedgerRecordSchema.parse(record));

  // Append one JSON line per record.
  const lines = validated.map((record) => JSON.stringify(record) + "\n");
  appendFileSync(filePath, lines.join(""), { flag: "a" });
}
