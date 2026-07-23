import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
import { loadPolicy, resolveRoute } from "./policy.js";

// Complete valid policy fixture used across tests. The RoutingPolicySchema
// record over the task-class enum is exhaustive: every class needs a route.
const MINIMAL_POLICY_JSON = JSON.stringify({
  name: "test-policy",
  description: "Minimal complete test policy.",
  orchestrator: {
    model: "anthropic/claude-sonnet-5",
    escalation: "anthropic/claude-opus-4-8",
  },
  routes: {
    classify: { model: "lmstudio/nvidia/nemotron-3-nano-4b", accept: "schema-valid" as const },
    summarize: { model: "lmstudio/openai/gpt-oss-20b", accept: "spot-check" as const },
    draft: { model: "lmstudio/qwen/qwen3.5-9b", accept: "spot-check" as const },
    code: {
      model: "lmstudio/qwen3.6-35b-a3b",
      accept: "tests-pass" as const,
      escalate_to: "anthropic/claude-sonnet-5",
    },
    review: { model: "anthropic/claude-sonnet-5", accept: "always" as const },
    orchestrate: { model: "anthropic/claude-sonnet-5", accept: "always" as const },
  },
});

describe("policy", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "waybill-policy-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("loads a valid policy file with expected name", () => {
    const filePath = join(tmpDir, "valid.json");
    writeFileSync(filePath, MINIMAL_POLICY_JSON);

    const result = loadPolicy(filePath);

    expect(result.name).toBe("test-policy");
    expect(result.routes.code?.model).toBe("lmstudio/qwen3.6-35b-a3b");
  });

  it("rejects a schema-invalid policy and includes the issue path in the message", () => {
    const filePath = join(tmpDir, "invalid.json");
    writeFileSync(
      filePath,
      JSON.stringify({
        name: "broken-policy",
        // missing required "description" field
        orchestrator: {
          model: "anthropic/claude-sonnet-5",
          escalation: "anthropic/claude-opus-4-8",
        },
        routes: {
          code: {
            model: "lmstudio/qwen3.6-35b-a3b",
            accept: "tests-pass" as const,
          },
        },
      }),
    );

    expect(() => loadPolicy(filePath)).toThrow(/description/);
  });

  it("throws a clear error for a missing file", () => {
    const filePath = join(tmpDir, "does-not-exist.json");

    expect(() => loadPolicy(filePath)).toThrow(filePath);
  });

  it("throws a clear error for malformed JSON", () => {
    const filePath = join(tmpDir, "malformed.json");
    writeFileSync(filePath, "{ not valid json");

    expect(() => loadPolicy(filePath)).toThrow(/Malformed JSON/);
  });

  it("resolveRoute returns the right route and throws on a class with no route", () => {
    const filePath = join(tmpDir, "complete.json");
    writeFileSync(filePath, MINIMAL_POLICY_JSON);

    const policy = loadPolicy(filePath);

    const codeRoute = resolveRoute(policy, "code");
    expect(codeRoute).toEqual({
      model: "lmstudio/qwen3.6-35b-a3b",
      accept: "tests-pass",
      escalate_to: "anthropic/claude-sonnet-5",
    });

    // A loaded policy is always exhaustive (schema-enforced); the no-route
    // branch is defensive. Exercise it with a hand-built object.
    const { summarize: _dropped, ...partialRoutes } = policy.routes;
    const partialPolicy = { ...policy, routes: partialRoutes } as typeof policy;
    expect(() => resolveRoute(partialPolicy, "summarize")).toThrow(/summarize/);
  });

  it("loads the real hybrid-v2 policy from policies/hybrid-v2.json as a real-world check", () => {
    const filePath = join(
      __dirname,
      "..",
      "policies",
      "hybrid-v2.json",
    );

    const policy = loadPolicy(filePath);

    expect(policy.name).toBe("hybrid-v2");
    expect(typeof policy.routes.classify).toBe("object");
    expect(typeof policy.routes.summarize).toBe("object");
    expect(typeof policy.routes.draft).toBe("object");
    expect(typeof policy.routes.code).toBe("object");
    expect(typeof policy.routes.review).toBe("object");
    expect(typeof policy.routes.orchestrate).toBe("object");
  });

  it("RoutingPolicySchema parses hybrid-v3.json and carries delegation config", () => {
    const filePath = join(__dirname, "..", "policies", "hybrid-v3.json");
    const policy = loadPolicy(filePath);

    expect(policy.delegation?.max_chunk_output_lines).toBe(300);
    expect(policy.delegation?.delegate_core_files).toBe(true);
  });

  it("RoutingPolicySchema still accepts a policy without a delegation field", () => {
    const filePath = join(__dirname, "..", "policies", "hybrid-v2.json");
    const policy = loadPolicy(filePath);

    expect(policy.delegation).toBeUndefined();
  });
});
