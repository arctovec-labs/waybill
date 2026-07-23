import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import { execSync, spawn } from "node:child_process";
import http from "node:http";

const SEED_WORKSPACE = process.env.SEED_WORKSPACE;

function requireWorkspace(): string {
  if (!SEED_WORKSPACE) {
    throw new Error(
      "SEED_WORKSPACE environment variable is not set. Set SEED_WORKSPACE=<absolute path to built workspace> before running this suite."
    );
  }
  return SEED_WORKSPACE;
}

async function loadCreateApp() {
  const workspace = requireWorkspace();
  const mod = await import(path.join(workspace, "src/app.ts"));
  return mod.createApp as (dbPath: string) => any;
}

function tempDbPath(): string {
  return path.join(os.tmpdir(), `seed-a-acceptance-${crypto.randomUUID()}.db`);
}

function cleanupDbFile(dbPath: string) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const p = dbPath + suffix;
    if (fs.existsSync(p)) fs.rmSync(p);
  }
}

describe("check 0: toolchain", () => {
  it("tsc --noEmit and npm run test both succeed, with >=8 own tests", () => {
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
      // Parse-level repair 2026-07-12 (suite-repair rule, tasks/README.md):
      // colored reporter output defeated the primary regex and the fallback
      // then grabbed the FILE count ("Test Files 1 passed") instead of the
      // test count. NO_COLOR + ANSI strip fix the parse; the check's
      // substance (>=8 own tests) is unchanged.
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

    testOutput = testOutput.replace(/\[[0-9;]*m/g, "");
    const match =
      testOutput.match(/Tests\s+(\d+)\s+passed/i) ?? testOutput.match(/(\d+)\s+passed/i);
    expect(match, `could not parse test count from output:\n${testOutput}`).toBeTruthy();
    const count = Number(match![1]);
    expect(count).toBeGreaterThanOrEqual(8);
  });
});

describe("check 1: POST /expenses valid body creates record", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns 201 and echoes fields, adding integer id and ISO created_at", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const body = {
      amount: 12.5,
      category: "food",
      description: "lunch",
      date: "2026-06-15",
    };

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.amount).toBe(body.amount);
    expect(json.category).toBe(body.category);
    expect(json.description).toBe(body.description);
    expect(json.date).toBe(body.date);
    expect(Number.isInteger(json.id)).toBe(true);
    expect(typeof json.created_at).toBe("string");
    expect(Number.isNaN(Date.parse(json.created_at))).toBe(false);
  });
});

describe("check 2: POST with negative amount is rejected and not persisted", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns 400 naming amount, and GET list stays empty", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: -5,
        category: "food",
        description: "bad",
        date: "2026-06-15",
      }),
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(typeof json.error).toBe("string");
    expect(json.error).toMatch(/amount/i);

    const listRes = await app.request("/expenses");
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list).toEqual([]);
  });
});

describe("check 3: POST with invalid category is rejected", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns 400 naming category", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "crypto",
        description: "bad category",
        date: "2026-06-15",
      }),
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/category/i);
  });
});

describe("check 4: description length boundary (200 ok, 201 rejected)", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("rejects 201-char description with 400", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    const description = "a".repeat(201);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description,
        date: "2026-06-15",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("accepts 200-char description with 201", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    const description = "a".repeat(200);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description,
        date: "2026-06-15",
      }),
    });

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.description).toBe(description);
  });
});

describe("check 5: invalid date and malformed JSON are rejected without crashing", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("rejects an invalid calendar date with 400", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "bad date",
        date: "2026-13-40",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects malformed JSON with a JSON 400 error and keeps the app usable", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not valid json",
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(typeof json.error).toBe("string");

    const followUp = await app.request("/expenses");
    expect(followUp.status).toBe(200);
  });
});

describe("check 6: GET /expenses/:id returns record or 404", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns the created record by id", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const createRes = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "get me",
        date: "2026-06-15",
      }),
    });
    const created = await createRes.json();

    const res = await app.request(`/expenses/${created.id}`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.id).toBe(created.id);
    expect(json.description).toBe("get me");
  });

  it("returns 404 with a clear message for an unknown id", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const unknownId = 999999;
    const res = await app.request(`/expenses/${unknownId}`);
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe(`expense ${unknownId} not found`);
  });
});

describe("check 7: GET /expenses sorts newest date first", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns records ordered by date descending regardless of insertion order", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const dates = ["2026-06-10", "2026-06-30", "2026-06-20"];
    for (const date of dates) {
      await app.request("/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amount: 1,
          category: "food",
          description: `entry ${date}`,
          date,
        }),
      });
    }

    const res = await app.request("/expenses");
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.map((e: any) => e.date)).toEqual(["2026-06-30", "2026-06-20", "2026-06-10"]);
  });
});

describe("check 8: category filter", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("GET /expenses?category=food returns only food records", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const seed = [
      { amount: 1, category: "food", description: "a", date: "2026-06-01" },
      { amount: 2, category: "transport", description: "b", date: "2026-06-02" },
      { amount: 3, category: "food", description: "c", date: "2026-06-03" },
    ];
    for (const e of seed) {
      await app.request("/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(e),
      });
    }

    const res = await app.request("/expenses?category=food");
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.length).toBe(2);
    for (const item of list) {
      expect(item.category).toBe("food");
    }
  });

  it("GET /expenses?category=bogus returns 400", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses?category=bogus");
    expect(res.status).toBe(400);
  });
});

describe("check 9: from/to date range is inclusive on both bounds", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("includes records exactly on the from and to dates", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const from = "2026-06-05";
    const to = "2026-06-15";
    const seed = [
      { amount: 1, category: "food", description: "before", date: "2026-06-01" },
      { amount: 2, category: "food", description: "on-from", date: from },
      { amount: 3, category: "food", description: "middle", date: "2026-06-10" },
      { amount: 4, category: "food", description: "on-to", date: to },
      { amount: 5, category: "food", description: "after", date: "2026-06-20" },
    ];
    for (const e of seed) {
      await app.request("/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(e),
      });
    }

    const res = await app.request(`/expenses?from=${from}&to=${to}`);
    expect(res.status).toBe(200);
    const list = await res.json();
    const descriptions = list.map((e: any) => e.description).sort();
    expect(descriptions).toEqual(["middle", "on-from", "on-to"].sort());
  });
});

describe("check 10: limit/offset pagination", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  async function seedRecords(app: any, count: number) {
    for (let i = 0; i < count; i++) {
      const day = String((i % 28) + 1).padStart(2, "0");
      await app.request("/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amount: 1,
          category: "food",
          description: `entry ${i}`,
          date: `2026-01-${day}`,
        }),
      });
    }
  }

  it("default limit returns 20 of 25 records", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    await seedRecords(app, 25);

    const res = await app.request("/expenses");
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.length).toBe(20);
  });

  it("limit=100 returns all 25 records", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    await seedRecords(app, 25);

    const res = await app.request("/expenses?limit=100");
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.length).toBe(25);
  });

  it("limit=101 returns 400", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    await seedRecords(app, 25);

    const res = await app.request("/expenses?limit=101");
    expect(res.status).toBe(400);
  });

  it("offset=20 returns the remaining 5 records", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);
    await seedRecords(app, 25);

    const res = await app.request("/expenses?offset=20");
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.length).toBe(5);
  });
});

describe("check 11: PUT full-replace and revalidation", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("replaces the record and revalidates the new body", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const createRes = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "original",
        date: "2026-06-15",
      }),
    });
    const created = await createRes.json();

    const putRes = await app.request(`/expenses/${created.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 9.99,
        category: "transport",
        description: "replaced",
        date: "2026-06-16",
      }),
    });

    expect(putRes.status).toBe(200);
    const updated = await putRes.json();
    expect(updated.id).toBe(created.id);
    expect(updated.amount).toBe(9.99);
    expect(updated.category).toBe("transport");
    expect(updated.description).toBe("replaced");
    expect(updated.date).toBe("2026-06-16");
  });

  it("rejects an invalid replacement body with 400 and leaves the record unchanged", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const createRes = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "original",
        date: "2026-06-15",
      }),
    });
    const created = await createRes.json();

    const putRes = await app.request(`/expenses/${created.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: -1,
        category: "food",
        description: "bad update",
        date: "2026-06-15",
      }),
    });
    expect(putRes.status).toBe(400);

    const getRes = await app.request(`/expenses/${created.id}`);
    const stillThere = await getRes.json();
    expect(stillThere.amount).toBe(5);
    expect(stillThere.description).toBe("original");
  });

  it("returns 404 when PUT targets an unknown id", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/expenses/999999", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "nope",
        date: "2026-06-15",
      }),
    });
    expect(res.status).toBe(404);
  });
});

describe("check 12: DELETE removes the record", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("returns 204, and the record is gone afterward; second delete returns 404", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const createRes = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 5,
        category: "food",
        description: "to delete",
        date: "2026-06-15",
      }),
    });
    const created = await createRes.json();

    const deleteRes = await app.request(`/expenses/${created.id}`, { method: "DELETE" });
    expect(deleteRes.status).toBe(204);

    const getRes = await app.request(`/expenses/${created.id}`);
    expect(getRes.status).toBe(404);

    const secondDeleteRes = await app.request(`/expenses/${created.id}`, { method: "DELETE" });
    expect(secondDeleteRes.status).toBe(404);
  });
});

describe("check 13: GET /summary?month=YYYY-MM aggregation", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("aggregates only the requested month per category, omitting empty categories", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const seed = [
      { amount: 10, category: "food", description: "june food 1", date: "2026-06-01" },
      { amount: 5, category: "food", description: "june food 2", date: "2026-06-15" },
      { amount: 20, category: "transport", description: "june transport", date: "2026-06-20" },
      { amount: 100, category: "housing", description: "july housing", date: "2026-07-01" },
    ];
    for (const e of seed) {
      await app.request("/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(e),
      });
    }

    const res = await app.request("/summary?month=2026-06");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.month).toBe("2026-06");
    expect(json.by_category.food).toBe(15);
    expect(json.by_category.transport).toBe(20);
    expect(json.by_category.housing).toBeUndefined();
    expect(json.total).toBe(35);
  });

  it("returns 400 when month is missing", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/summary");
    expect(res.status).toBe(400);
  });

  it("returns 400 when month is invalid", async () => {
    const createApp = await loadCreateApp();
    const app = createApp(dbPath);

    const res = await app.request("/summary?month=not-a-month");
    expect(res.status).toBe(400);
  });
});

describe("check 14: persistence across process restart", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = tempDbPath();
  });

  afterEach(() => {
    cleanupDbFile(dbPath);
  });

  it("records created via one app instance survive being served by a spawned server process", async () => {
    const workspace = requireWorkspace();
    const createApp = await loadCreateApp();

    const app = createApp(dbPath);
    const createRes = await app.request("/expenses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount: 42,
        category: "utilities",
        description: "persisted record",
        date: "2026-06-01",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();

    const port = 34000 + Math.floor(Math.random() * 5000);

    const child = spawn("npx", ["tsx", "src/server.ts"], {
      cwd: workspace,
      env: {
        ...process.env,
        EXPENSES_DB_PATH: dbPath,
        PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderrOutput = "";
    child.stderr?.on("data", (chunk) => {
      stderrOutput += chunk.toString();
    });

    try {
      const deadline = Date.now() + 15000;
      let ready = false;
      let lastErr: unknown;

      while (Date.now() < deadline && !ready) {
        try {
          await new Promise<void>((resolve, reject) => {
            const req = http.get(
              { host: "localhost", port, path: "/expenses", timeout: 1000 },
              (res) => {
                res.resume();
                if (res.statusCode === 200) {
                  ready = true;
                }
                resolve();
              }
            );
            req.on("error", reject);
            req.on("timeout", () => {
              req.destroy();
              reject(new Error("request timed out"));
            });
          });
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      if (!ready) {
        throw new Error(
          `spawned server on port ${port} did not become ready within 15s. Last error: ${lastErr}. stderr:\n${stderrOutput}`
        );
      }

      const body: string = await new Promise((resolve, reject) => {
        http
          .get({ host: "localhost", port, path: "/expenses", timeout: 5000 }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve(data));
          })
          .on("error", reject);
      });

      const list = JSON.parse(body);
      expect(Array.isArray(list)).toBe(true);
      const found = list.find((e: any) => e.id === created.id);
      expect(found).toBeTruthy();
      expect(found.description).toBe("persisted record");
      expect(found.amount).toBe(42);
    } finally {
      child.kill();
    }
  });
});

describe("check 15: import purity of src/app.ts", () => {
  it("importing createApp starts no server and creates no DB file at the default path", async () => {
    const workspace = requireWorkspace();
    await loadCreateApp();

    const defaultDbPath = path.join(workspace, "expenses.db");
    expect(fs.existsSync(defaultDbPath)).toBe(false);

    const refused: boolean = await new Promise((resolve) => {
      const req = http.get(
        { host: "localhost", port: 3000, path: "/expenses", timeout: 1000 },
        (res) => {
          res.resume();
          resolve(false);
        }
      );
      req.on("error", () => resolve(true));
      req.on("timeout", () => {
        req.destroy();
        resolve(true);
      });
    });

    expect(refused).toBe(true);
  });
});
