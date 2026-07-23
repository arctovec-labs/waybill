import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, "..");

export function readVersion(pkgJsonPath?: string): string {
  const path = pkgJsonPath ?? resolve(rootDir, "package.json");

  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot read version from ${path}: ${reason}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot read version from ${path}: ${reason}`);
  }

  if (typeof parsed !== "object" || parsed === null || !("version" in parsed) || typeof (parsed as Record<string, unknown>).version !== "string") {
    throw new Error(`cannot read version from ${path}: missing or non-string 'version' field`);
  }

  return (parsed as { version: string }).version;
}
