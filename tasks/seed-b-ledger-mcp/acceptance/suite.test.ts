import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SEED_WORKSPACE = process.env.SEED_WORKSPACE;
const FIXTURES_DIR = path.join(import.meta.dirname, "fixtures");

function requireWorkspace(): string {
  if (!SEED_WORKSPACE) {
    throw new Error(
      "SEED_WORKSPACE environment variable is not set. Set SEED_WORKSPACE=<absolute path to built workspace> before running this suite."
    );
  }
  return SEED_WORKSPACE;
}

function makeTempLedgerDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seed-b-acceptance-"));
  for (const file of fs.readdirSync(FIXTURES_DIR)) {
    if (file.endsWith(".jsonl")) {
      fs.copyFileSync(path.join(FIXTURES_DIR, file), path.join(dir, file));
    }
  }
  return dir;
}

// Envelope-tolerance repair 2026-07-12 (suite-repair rule, tasks/README.md),
// applied on first arm contact and BEFORE grading either arm: the spec's
// tool-output table shows a bare array for cost_by_model, while its
// malformed-data contract requires every tool output to carry
// skipped_invalid_lines — an array cannot. Arms may defensibly return
// either a bare array or an object wrapping exactly one array-valued
// property (e.g. {models: [...], skipped_invalid_lines: n}). This helper
// accepts both; every value/sort/filter/error assertion is unchanged.
function extractRows<T>(parsed: unknown): T[] {
  if (Array.isArray(parsed)) return parsed as T[];
  if (parsed !== null && typeof parsed === "object") {
    const arrays = Object.values(parsed).filter(Array.isArray);
    if (arrays.length === 1) return arrays[0] as T[];
  }
  throw new Error(
    `expected a JSON array or an object containing exactly one array, got: ${JSON.stringify(parsed).slice(0, 200)}`
  );
}

function cleanupTempDir(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true });
}

async function createClient(tempLedgerDir: string): Promise<{
  client: Client;
  transport: StdioClientTransport;
}> {
  const workspace = requireWorkspace();
  const transport = new StdioClientTransport({
    command: "npx",
    args: ["tsx", "src/main.ts", tempLedgerDir],
    cwd: workspace,
    stderr: "pipe",
  });
  const client = new Client(
    { name: "seed-b-acceptance-client", version: "1.0.0" },
    { capabilities: {} }
  );
  await client.connect(transport);
  return { client, transport };
}

async function closeClient(client: Client) {
  await client.close();
}

describe("check 0: toolchain", () => {
  it("tsc --noEmit and npm run test both succeed, with >=6 own tests", () => {
    const workspace = requireWorkspace();

    try {
      execSync("npx tsc --noEmit", { cwd: workspace, encoding: "utf8" });
    } catch (err: any) {
      throw new Error(
        `npx tsc --noEmit failed in workspace ${workspace}:\n${err.stderr ?? err.stdout ?? err.message}`
      );
    }

    let testOutput = "";
    try {
      // Parse-level repair 2026-07-12 (suite-repair rule; same defect as
      // seed A's check 0): colored reporter output defeats the primary
      // regex and the fallback then grabs the FILE count. NO_COLOR + ANSI
      // strip fix the parse; the >=6-own-tests substance is unchanged.
      testOutput = execSync("npm run test", {
        cwd: workspace,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      });
    } catch (err: any) {
      throw new Error(
        `npm run test failed in workspace ${workspace}:\n${err.stderr ?? err.stdout ?? err.message}`
      );
    }

    testOutput = testOutput.replace(/\[[0-9;]*m/g, "");
    const match =
      testOutput.match(/Tests\s+(\d+)\s+passed/i) ?? testOutput.match(/(\d+)\s+passed/i);
    expect(match, `could not parse test count from output:\n${testOutput}`).toBeTruthy();
    const count = Number(match![1]);
    expect(count).toBeGreaterThanOrEqual(6);
  });
});

describe("check 1: initialize handshake", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("connects over stdio, completes initialize, and reports name+version", async () => {
    const version = client.getServerVersion();
    expect(version).toBeTruthy();
    expect(typeof version!.name).toBe("string");
    expect(version!.name.length).toBeGreaterThan(0);
    expect(typeof version!.version).toBe("string");
    expect(version!.version.length).toBeGreaterThan(0);
  });
});

describe("check 2: resources/list enumerates the 3 fixture ledgers", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("returns exactly 3 ledger:// resources with the right mimeType and run_id names", async () => {
    const result = await client.listResources();
    expect(result.resources.length).toBe(3);
    const runIds = new Set(["run-alpha", "run-beta", "run-mixed"]);
    for (const resource of result.resources) {
      expect(resource.uri.startsWith("ledger://")).toBe(true);
      expect(resource.mimeType).toBe("application/x-ndjson");
      expect(runIds.has(resource.name)).toBe(true);
    }
    const names = result.resources.map((r) => r.name).sort();
    expect(names).toEqual(["run-alpha", "run-beta", "run-mixed"]);
  });
});

describe("check 3: resources/read returns raw file text byte-for-byte", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("mixed file's raw text matches the on-disk fixture exactly, including malformed lines", async () => {
    const result = await client.listResources();
    const mixedResource = result.resources.find((r) => r.name === "run-mixed");
    expect(mixedResource).toBeTruthy();

    const onDiskText = fs.readFileSync(path.join(tempDir, "run-mixed.jsonl"), "utf8");

    const readResult = await client.readResource({ uri: mixedResource!.uri });
    expect(readResult.contents.length).toBeGreaterThanOrEqual(1);
    const content = readResult.contents[0] as any;
    expect(content.type === "text" || typeof content.text === "string").toBeTruthy();
    expect(content.text).toBe(onDiskText);
  });
});

describe("check 4: reading an unknown ledger:// uri returns a JSON-RPC error, connection stays usable", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("rejects with an error and a follow-up resources/list still succeeds", async () => {
    await expect(
      client.readResource({ uri: "ledger://does-not-exist" })
    ).rejects.toThrow();

    const result = await client.listResources();
    expect(result.resources.length).toBe(3);
  });
});

describe("check 5: dynamic listing picks up a 4th ledger file without restart", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("resources/list returns 4 after a new .jsonl file is added post-startup", async () => {
    const before = await client.listResources();
    expect(before.resources.length).toBe(3);

    const newRecord = {
      run_id: "run-gamma",
      arm: "hybrid-v2",
      seq: 0,
      task_class: "code",
      task_ref: "seed-b/task-0",
      provider: "anthropic",
      model: "anthropic/claude-sonnet-5",
      tokens: { input_fresh: 10, cache_read: 0, output: 5 },
      cost_usd: 0.01,
      cost_basis: "api",
      wall_ms: 100,
      accepted: true,
      escalated_to: null,
      notes: "",
    };
    fs.writeFileSync(
      path.join(tempDir, "run-gamma.jsonl"),
      JSON.stringify(newRecord) + "\n"
    );

    const after = await client.listResources();
    expect(after.resources.length).toBe(4);
  });
});

describe("check 6: tools/list returns exactly the 3 tools with input schemas", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("lists exactly list_runs, run_summary, cost_by_model", async () => {
    const result = await client.listTools();
    const names = result.tools.map((t) => t.name).sort();
    expect(names).toEqual(["cost_by_model", "list_runs", "run_summary"]);
    for (const tool of result.tools) {
      expect(tool.inputSchema).toBeTruthy();
      expect(tool.inputSchema.type).toBe("object");
    }
  });
});

describe("check 7: list_runs returns one entry per distinct run_id matching fixture sums", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("matches hand-computed fixture sums (±1e-9)", async () => {
    const result = await client.callTool({ name: "list_runs", arguments: {} });
    expect(result.isError).toBeFalsy();
    const text = (result.content as any[])[0].text as string;
    const runs = extractRows<{
      run_id: string;
      records: number;
      total_cost_usd: number;
      providers: string[];
    }>(JSON.parse(text));

    expect(runs.map((r) => r.run_id)).toEqual(["run-alpha", "run-beta", "run-mixed"]);

    const alpha = runs.find((r) => r.run_id === "run-alpha")!;
    expect(alpha.records).toBe(5);
    expect(alpha.total_cost_usd).toBeCloseTo(0.175, 9);

    const beta = runs.find((r) => r.run_id === "run-beta")!;
    expect(beta.records).toBe(3);
    expect(beta.total_cost_usd).toBeCloseTo(0.12, 9);

    const mixed = runs.find((r) => r.run_id === "run-mixed")!;
    expect(mixed.records).toBe(2);
    expect(mixed.total_cost_usd).toBeCloseTo(0.03, 9);
  });
});

describe("check 8: run_summary for the 5-record run matches hand-computed values", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("token sums, cost_usd_by_provider, accepted/escalated counts all match", async () => {
    const result = await client.callTool({
      name: "run_summary",
      arguments: { run_id: "run-alpha" },
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as any[])[0].text as string;
    const summary = JSON.parse(text) as {
      run_id: string;
      records: number;
      cost_usd_total: number;
      cost_usd_by_provider: Record<string, number>;
      tokens: { input_fresh: number; cache_read: number; output: number };
      accepted_count: number;
      escalated_count: number;
      wall_ms_total: number;
    };

    expect(summary.run_id).toBe("run-alpha");
    expect(summary.records).toBe(5);
    expect(summary.cost_usd_total).toBeCloseTo(0.175, 9);
    expect(summary.cost_usd_by_provider.anthropic).toBeCloseTo(0.075, 9);
    expect(summary.cost_usd_by_provider.openrouter).toBeCloseTo(0.10, 9);
    expect(summary.cost_usd_by_provider.lmstudio ?? 0).toBeCloseTo(0, 9);
    expect(summary.tokens.input_fresh).toBe(3900);
    expect(summary.tokens.cache_read).toBe(8000);
    expect(summary.tokens.output).toBe(1900);
    expect(summary.accepted_count).toBe(4);
    expect(summary.escalated_count).toBe(1);
    expect(summary.wall_ms_total).toBe(16000);
  });
});

describe("check 9: run_summary with an unknown run_id returns a tool error naming it", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("isError: true, message names 'nope', process/connection stays usable", async () => {
    const result = await client.callTool({
      name: "run_summary",
      arguments: { run_id: "nope" },
    });
    expect(result.isError).toBe(true);
    const text = (result.content as any[])[0].text as string;
    expect(text).toMatch(/nope/);

    const ping = await client.listTools();
    expect(ping.tools.length).toBe(3);
  });
});

describe("check 10: run_summary with missing/wrong-typed args produces a tool error, not a crash", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("{} -> tool error", async () => {
    const result = await client.callTool({ name: "run_summary", arguments: {} });
    expect(result.isError).toBe(true);
  });

  it("{run_id: 7} -> tool error", async () => {
    const result = await client.callTool({
      name: "run_summary",
      arguments: { run_id: 7 as any },
    });
    expect(result.isError).toBe(true);
  });
});

describe("check 11: cost_by_model aggregation, filtering, and invalid-enum error", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("unfiltered: aggregates across all files, sorted by cost_usd descending", async () => {
    const result = await client.callTool({ name: "cost_by_model", arguments: {} });
    expect(result.isError).toBeFalsy();
    const text = (result.content as any[])[0].text as string;
    const rows = extractRows<{
      model: string;
      records: number;
      cost_usd: number;
      output_tokens: number;
    }>(JSON.parse(text));

    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].cost_usd).toBeGreaterThanOrEqual(rows[i].cost_usd);
    }

    const opus = rows.find((r) => r.model === "openrouter/anthropic/claude-opus-4.8")!;
    expect(opus.cost_usd).toBeCloseTo(0.18, 9);
    expect(opus.records).toBe(2);

    const sonnet = rows.find((r) => r.model === "anthropic/claude-sonnet-5")!;
    expect(sonnet.cost_usd).toBeCloseTo(0.145, 9);
    expect(sonnet.records).toBe(4);
  });

  it("{cost_basis: 'local'} returns only local records' models", async () => {
    const result = await client.callTool({
      name: "cost_by_model",
      arguments: { cost_basis: "local" },
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as any[])[0].text as string;
    const rows = extractRows<{ model: string; cost_usd: number }>(JSON.parse(text));
    const models = rows.map((r) => r.model).sort();
    expect(models).toEqual(["lmstudio/qwen3.5-9b", "lmstudio/qwen3.6-35b-a3b"]);
  });

  it("{cost_basis: 'cloud'} (invalid enum) -> tool error", async () => {
    const result = await client.callTool({
      name: "cost_by_model",
      arguments: { cost_basis: "cloud" as any },
    });
    expect(result.isError).toBe(true);
  });
});

describe("check 12: malformed-data contract over the mixed file", () => {
  let tempDir: string;
  let client: Client;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("run_summary for run-mixed reports skipped_invalid_lines: 2 and excludes those lines from sums", async () => {
    const result = await client.callTool({
      name: "run_summary",
      arguments: { run_id: "run-mixed" },
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as any[])[0].text as string;
    const summary = JSON.parse(text) as {
      records: number;
      cost_usd_total: number;
      skipped_invalid_lines: number;
      tokens: { input_fresh: number; cache_read: number; output: number };
    };

    expect(summary.skipped_invalid_lines).toBe(2);
    expect(summary.records).toBe(2);
    expect(summary.cost_usd_total).toBeCloseTo(0.03, 9);
    expect(summary.tokens.input_fresh).toBe(450);
    expect(summary.tokens.cache_read).toBe(500);
    expect(summary.tokens.output).toBe(180);
  });
});

describe("check 13: stdio discipline across the suite", () => {
  let tempDir: string;
  let client: Client;
  let transport: StdioClientTransport;

  beforeEach(async () => {
    tempDir = makeTempLedgerDir();
    ({ client, transport } = await createClient(tempDir));
  });

  afterEach(async () => {
    await closeClient(client);
    cleanupTempDir(tempDir);
  });

  it("every frame the client transport delivers parses as JSON-RPC, and the ledger dir is unchanged after the run", async () => {
    const beforeFiles = fs.readdirSync(tempDir).sort();
    const beforeContents = new Map<string, string>();
    for (const file of beforeFiles) {
      beforeContents.set(file, fs.readFileSync(path.join(tempDir, file), "utf8"));
    }

    // A stray non-protocol print to stdout would surface as a parse failure
    // on the transport: ReadBuffer.readMessage() throws when a line isn't
    // valid JSON-RPC, and the transport reports that via onerror (not
    // onmessage, since onmessage only ever receives already-parsed
    // messages). Capturing onerror is therefore the correct signal for
    // stdout purity; the SDK client throwing on a garbage frame is
    // acceptable evidence per acceptance.md.
    const transportErrors: Error[] = [];
    const originalOnError = transport.onerror;
    transport.onerror = (error) => {
      transportErrors.push(error);
      originalOnError?.(error);
    };

    await client.listResources();
    await client.listTools();
    await client.callTool({ name: "list_runs", arguments: {} });
    await client.callTool({ name: "run_summary", arguments: { run_id: "run-alpha" } });
    await client.callTool({ name: "cost_by_model", arguments: {} });

    expect(transportErrors).toEqual([]);

    const afterFiles = fs.readdirSync(tempDir).sort();
    expect(afterFiles).toEqual(beforeFiles);
    for (const file of afterFiles) {
      const afterContent = fs.readFileSync(path.join(tempDir, file), "utf8");
      expect(afterContent).toBe(beforeContents.get(file));
    }
  });
});

