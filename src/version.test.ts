import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { readVersion } from "./version.js";

describe("readVersion", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "waybill-version-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns the version string from a valid package.json", () => {
    const filePath = join(tmpDir, "valid-package.json");
    writeFileSync(filePath, JSON.stringify({ name: "x", version: "1.2.3" }));

    expect(readVersion(filePath)).toBe("1.2.3");
  });

  it("throws when the file does not exist", () => {
    const filePath = join(tmpDir, "does-not-exist.json");

    expect(() => readVersion(filePath)).toThrow(filePath);
  });

  it("throws when the file contains invalid JSON", () => {
    const filePath = join(tmpDir, "malformed.json");
    writeFileSync(filePath, "{ not valid json }");

    expect(() => readVersion(filePath)).toThrow(filePath);
  });

  it("throws when version field is missing from package.json", () => {
    const filePath = join(tmpDir, "no-version.json");
    writeFileSync(filePath, JSON.stringify({ name: "x" }));

    expect(() => readVersion(filePath)).toThrow(filePath);
  });

  it("throws when version field is not a string", () => {
    const filePath = join(tmpDir, "bad-version-type.json");
    writeFileSync(filePath, JSON.stringify({ name: "x", version: 123 }));

    expect(() => readVersion(filePath)).toThrow(filePath);
  });

  it("works with no argument against the real repo package.json", () => {
    const version = readVersion();
    expect(typeof version).toBe("string");
    expect(version.split(".").length).toBeGreaterThanOrEqual(2);
  });
});
