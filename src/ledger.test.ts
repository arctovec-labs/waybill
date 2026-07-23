import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AcceptedMapSchema, appendLedgerRecords, readSessionUsage, sessionToLedgerRecords, type SessionUsage } from "./ledger.js";
import { LedgerRecordSchema, type LedgerRecord } from "./types.js";

const MAIN_ID = "ses_main1";
const CHILD_A_ID = "ses_childA"; // local-coder, later time_created, inserted first
const CHILD_B_ID = "ses_childB"; // scribe, earlier time_created, inserted second

describe("ledger", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "waybill-ledger-test-"));
    dbPath = join(tmpDir, "fixture.db");

    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        agent TEXT,
        model TEXT,
        cost REAL,
        tokens_input INTEGER,
        tokens_output INTEGER,
        tokens_reasoning INTEGER,
        tokens_cache_read INTEGER,
        tokens_cache_write INTEGER,
        time_created INTEGER,
        time_updated INTEGER,
        title TEXT
      )
    `);

    const insert = db.prepare(`
      INSERT INTO session (
        id, parent_id, agent, model, cost, tokens_input, tokens_output,
        tokens_reasoning, tokens_cache_read, tokens_cache_write,
        time_created, time_updated, title
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Main session: openrouter, slashed model id (already provider/model form).
    insert.run(
      MAIN_ID,
      null,
      null,
      JSON.stringify({ id: "anthropic/claude-sonnet-5", providerID: "openrouter" }),
      0.42,
      1000,
      500,
      50,
      200,
      10,
      1000000,
      1005000,
      "main task title",
    );

    // Child A inserted FIRST but has the LATER time_created (out-of-order insert).
    insert.run(
      CHILD_A_ID,
      MAIN_ID,
      "local-coder",
      JSON.stringify({ id: "qwen3.6-35b-a3b", providerID: "lmstudio" }),
      0.0,
      300,
      150,
      5,
      20,
      2,
      1002000,
      1002500,
      "child A title",
    );

    // Child B inserted SECOND but has the EARLIER time_created.
    insert.run(
      CHILD_B_ID,
      MAIN_ID,
      "scribe",
      JSON.stringify({ id: "qwen/qwen3.5-9b", providerID: "lmstudio" }),
      0.0,
      100,
      80,
      1,
      10,
      1,
      1001000,
      1001800,
      "child B title",
    );

    db.close();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("field mapping correct on the main record", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, {
      runId: "run-1",
      arm: "hybrid-v2",
      taskRef: "task-abc",
    });

    const main = records[0]!;
    expect(main.seq).toBe(0);
    expect(main.task_class).toBe("orchestrate");
    expect(main.task_ref).toBe("task-abc");
    expect(main.provider).toBe("openrouter");
    // model id already contains a slash, so it must pass through unchanged.
    expect(main.model).toBe("anthropic/claude-sonnet-5");
    expect(main.tokens.input_fresh).toBe(1000);
    expect(main.tokens.cache_read).toBe(200);
    expect(main.tokens.output).toBe(500 + 50); // tokens_output + tokens_reasoning
    expect(main.cost_usd).toBe(0.42);
    expect(main.cost_basis).toBe("api");
    expect(main.wall_ms).toBe(1005000 - 1000000);
    expect(main.accepted).toBe(true);
    expect(main.escalated_to).toBeNull();
    expect(main.notes).toContain(`source: opencode.db ${MAIN_ID}`);
    expect(main.notes).toContain("reasoning 50");
    expect(main.notes).toContain("cache_write 10");
  });

  it("children ordered by time_created regardless of insert order", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });

    expect(records).toHaveLength(3);

    const first = records[1]!;
    const second = records[2]!;

    // Child B has the earlier time_created and was inserted second: it must
    // come first in the ordered output.
    expect(first.seq).toBe(1);
    expect(first.task_ref).toBe("child B title");

    expect(second.seq).toBe(2);
    expect(second.task_ref).toBe("child A title");
  });

  it("task_class inference (code, draft) and unknown agent throws", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });

    const childB = records.find((r) => r.task_ref === "child B title")!;
    const childA = records.find((r) => r.task_ref === "child A title")!;

    expect(childA.task_class).toBe("code"); // local-coder
    expect(childB.task_class).toBe("draft"); // scribe

    const badUsage: SessionUsage = {
      main: usage.main,
      children: [
        {
          id: "ses_bad",
          parent_id: MAIN_ID,
          agent: "mystery-agent",
          model: JSON.stringify({ id: "some-model", providerID: "openrouter" }),
          cost: 0,
          tokens_input: 1,
          tokens_output: 1,
          tokens_reasoning: 0,
          tokens_cache_read: 0,
          tokens_cache_write: 0,
          time_created: 1003000,
          time_updated: 1003100,
          title: "bad child title",
        },
      ],
    };

    expect(() => sessionToLedgerRecords(badUsage, { runId: "run-1", arm: "hybrid-v2" })).toThrow(/mystery-agent/);
  });

  it("model normalization", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });

    const childA = records.find((r) => r.task_ref === "child A title")!;
    const childB = records.find((r) => r.task_ref === "child B title")!;

    // Bare id gets the provider prefix.
    expect(childA.model).toBe("lmstudio/qwen3.6-35b-a3b");
    // Already-slashed id passes through unchanged (provider NOT re-prepended).
    expect(childB.model).toBe("qwen/qwen3.5-9b");

    for (const record of records) {
      expect(LedgerRecordSchema.safeParse(record).success).toBe(true);
    }
  });

  it("cost_basis local for lmstudio children", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });

    const main = records[0]!;
    const childA = records.find((r) => r.task_ref === "child A title")!;
    const childB = records.find((r) => r.task_ref === "child B title")!;

    expect(main.cost_basis).toBe("api");
    expect(childA.cost_basis).toBe("local");
    expect(childB.cost_basis).toBe("local");
  });

  it("appendLedgerRecords: write once, write again", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });
    const ledgerPath = join(tmpDir, "ledger.jsonl");

    appendLedgerRecords(ledgerPath, records);

    const firstContent = readFileSync(ledgerPath, "utf-8");
    const firstLines = firstContent.trim().split("\n");
    expect(firstLines).toHaveLength(3);
    for (const line of firstLines) {
      const parsed = JSON.parse(line) as LedgerRecord;
      expect(LedgerRecordSchema.safeParse(parsed).success).toBe(true);
    }

    const secondBatch: LedgerRecord[] = [{ ...records[0]!, run_id: "run-2" }];
    appendLedgerRecords(ledgerPath, secondBatch);

    const secondContent = readFileSync(ledgerPath, "utf-8");
    const secondLines = secondContent.trim().split("\n");
    expect(secondLines).toHaveLength(4);

    // First batch's bytes must be untouched by the second append.
    expect(secondContent.startsWith(firstContent)).toBe(true);

    const lastRecord = JSON.parse(secondLines[3]!) as LedgerRecord;
    expect(lastRecord.run_id).toBe("run-2");
  });

  it("appendLedgerRecords with invalid record throws and does not write", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, { runId: "run-1", arm: "hybrid-v2" });
    const ledgerPath = join(tmpDir, "invalid-ledger.jsonl");

    const invalidRecord: LedgerRecord = { ...records[0]!, cost_usd: -1 };

    expect(() => appendLedgerRecords(ledgerPath, [invalidRecord])).toThrow();
    expect(existsSync(ledgerPath)).toBe(false);
  });

  it("readSessionUsage with unknown session id throws", () => {
    expect(() => readSessionUsage(dbPath, "ses_does_not_exist")).toThrow(/ses_does_not_exist/);
  });

  it("readSessionUsage with a child session id throws, naming child and parent", () => {
    expect(() => readSessionUsage(dbPath, CHILD_A_ID)).toThrow(
      new RegExp(`${CHILD_A_ID}.*${MAIN_ID}`)
    );
  });

  it("readSessionUsage with the main session id still succeeds", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    expect(usage.main.id).toBe(MAIN_ID);
    expect(usage.main.parent_id).toBeNull();
    expect(usage.children).toHaveLength(2);
  });

  it("agent 'general' maps to task_class 'verify'", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const generalUsage: SessionUsage = {
      main: usage.main,
      children: [
        {
          id: "ses_general1",
          parent_id: MAIN_ID,
          agent: "general",
          model: JSON.stringify({ id: "some-model", providerID: "openrouter" }),
          cost: 0,
          tokens_input: 1,
          tokens_output: 1,
          tokens_reasoning: 0,
          tokens_cache_read: 0,
          tokens_cache_write: 0,
          time_created: 1003000,
          time_updated: 1003100,
          title: "general child title",
        },
      ],
    };

    const records = sessionToLedgerRecords(generalUsage, { runId: "run-1", arm: "hybrid-v2" });
    const child = records.find((r) => r.task_ref === "general child title")!;
    expect(child.task_class).toBe("verify");
  });

  it("agent 'explore' maps to task_class 'research'", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const exploreUsage: SessionUsage = {
      main: usage.main,
      children: [
        {
          id: "ses_explore1",
          parent_id: MAIN_ID,
          agent: "explore",
          model: JSON.stringify({ id: "some-model", providerID: "openrouter" }),
          cost: 0,
          tokens_input: 1,
          tokens_output: 1,
          tokens_reasoning: 0,
          tokens_cache_read: 0,
          tokens_cache_write: 0,
          time_created: 1003000,
          time_updated: 1003100,
          title: "explore child title",
        },
      ],
    };

    const records = sessionToLedgerRecords(exploreUsage, { runId: "run-1", arm: "hybrid-v2" });
    const child = records.find((r) => r.task_ref === "explore child title")!;
    expect(child.task_class).toBe("research");
  });

  it("acceptedMap object form: targets one child, others keep accepted=true", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, {
      runId: "run-1",
      arm: "hybrid-v2",
      acceptedMap: {
        [CHILD_A_ID]: { accepted: false, escalated_to: "review", note: "needed escalation" },
      },
    });

    const main = records[0]!;
    const childA = records.find((r) => r.task_ref === "child A title")!;
    const childB = records.find((r) => r.task_ref === "child B title")!;

    expect(childA.accepted).toBe(false);
    expect(childA.escalated_to).toBe("review");
    expect(childA.notes.endsWith("; needed escalation")).toBe(true);

    expect(main.accepted).toBe(true);
    expect(main.escalated_to).toBeNull();
    expect(childB.accepted).toBe(true);
    expect(childB.escalated_to).toBeNull();
  });

  it("acceptedMap boolean shorthand: false yields accepted=false, escalated_to null", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    const records = sessionToLedgerRecords(usage, {
      runId: "run-1",
      arm: "hybrid-v2",
      acceptedMap: {
        [CHILD_B_ID]: false,
      },
    });

    const childB = records.find((r) => r.task_ref === "child B title")!;
    expect(childB.accepted).toBe(false);
    expect(childB.escalated_to).toBeNull();
  });

  it("acceptedMap key not matching any session id throws, naming the bad key", () => {
    const usage = readSessionUsage(dbPath, MAIN_ID);
    expect(() =>
      sessionToLedgerRecords(usage, {
        runId: "run-1",
        arm: "hybrid-v2",
        acceptedMap: {
          ses_totally_bogus: true,
        },
      })
    ).toThrow(/ses_totally_bogus/);
  });

  it("AcceptedMapSchema rejects a string value for a session entry", () => {
    const result = AcceptedMapSchema.safeParse({ x: "yes" });
    expect(result.success).toBe(false);
  });

  it("AcceptedMapSchema accepts boolean shorthand and object form", () => {
    const result = AcceptedMapSchema.safeParse({
      a: true,
      b: { accepted: false, escalated_to: "review", note: "needed escalation" },
    });
    expect(result.success).toBe(true);
  });
});
