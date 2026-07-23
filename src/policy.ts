import { readFileSync } from "node:fs";
import { RoutingPolicySchema, type RoutingPolicy, type TaskClass, type Route } from "./types.js";

export function loadPolicy(path: string): RoutingPolicy {
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read policy file ${path}: ${reason}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in policy file ${path}: ${reason}`);
  }

  const result = RoutingPolicySchema.safeParse(parsed);
  if (!result.success) {
    const issueLines: string[] = result.error.issues.map((issue) => {
      const issuePath = issue.path.length === 0 ? "(root)" : issue.path.join(".");
      return `${issuePath}: ${issue.message}`;
    });
    throw new Error(`Invalid policy file ${path}:\n${issueLines.join("\n")}`);
  }

  return result.data;
}

export function resolveRoute(policy: RoutingPolicy, taskClass: TaskClass): Route {
  const route = policy.routes[taskClass];
  if (route === undefined) {
    throw new Error(`No route defined for task class "${taskClass}" in policy "${policy.name}"`);
  }
  return route;
}
