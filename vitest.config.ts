import { defineConfig } from "vitest/config";

// Only waybill's own unit tests. The committed Layer-3 acceptance suites
// (tasks/*/acceptance/) are standalone graders driven via SEED_WORKSPACE
// and must not run here; dist/ holds stale compiled copies.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
});
