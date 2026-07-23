import { existsSync } from "node:fs";
import { homedir } from "node:os";

import { Command } from "commander";

import { AcceptedMapSchema, appendLedgerRecords, readSessionUsage, sessionToLedgerRecords } from "./ledger.js";
import { loadPolicy } from "./policy.js";
import type { RoutingPolicy } from "./types.js";
import { readVersion } from "./version.js";

function defaultDbPath(): string {
  return `${homedir()}/.local/share/opencode/opencode.db`;
}

function printRoutingTable(policy: RoutingPolicy): void {
  console.log(`Policy: ${policy.name}`);
  console.log(`Description: ${policy.description}`);
  console.log("task class -> model -> accept -> escalate_to");
  for (const [taskClass, route] of Object.entries(policy.routes)) {
    const escalateTo = route.escalate_to ?? "-";
    console.log(`${taskClass} -> ${route.model} -> ${route.accept} -> ${escalateTo}`);
  }
}

async function main(): Promise<void> {
  const program = new Command();

  try {
    program.name("waybill").version(readVersion());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`waybill: ${message}`);
    process.exit(1);
  }

  program
    .command("validate <policyfile>")
    .description("Validate a policy file and print its routing table")
    .action((policyfile: string) => {
      try {
        const policy = loadPolicy(policyfile);
        printRoutingTable(policy);
        process.exitCode = 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(message);
        process.exitCode = 1;
      }
    });

  program
    .command("run <taskfile>")
    .description("Load a policy and prepare to run a task file")
    .requiredOption("--policy <path>", "Path to the routing policy JSON file")
    .action((taskfile: string, opts: { policy: string }) => {
      if (!existsSync(taskfile)) {
        console.error(`Task file not found: ${taskfile}`);
        process.exitCode = 1;
        return;
      }

      try {
        const policy = loadPolicy(opts.policy);
        printRoutingTable(policy);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(message);
        process.exitCode = 1;
        return;
      }

      console.log("execution not implemented (v1 stub)");
      process.exitCode = 0;
    });

  program
    .command("ledger <sessionId>")
    .description("Read a delegated run's session usage from opencode.db and emit LedgerRecord JSONL")
    .requiredOption("--run-id <id>", "Run id to stamp on every emitted record")
    .requiredOption("--arm <arm>", "Experiment arm to stamp on every emitted record")
    .option("--task-ref <s>", "Task reference for the main (seq 0) record")
    .option("--notes <s>", "Extra notes appended to the main (seq 0) record")
    .option("--accepted-map <json>", 'JSON object mapping session id to accepted boolean or {accepted, escalated_to, note}')
    .option("--db <path>", "Path to opencode.db", defaultDbPath())
    .option("--out <file>", "Ledger file to append records to (dry run to stdout if omitted)")
    .action((sessionId: string, opts: { runId: string; arm: string; taskRef?: string; notes?: string; db: string; out?: string; acceptedMap?: string }) => {
      try {
        const usage = readSessionUsage(opts.db, sessionId);
        const acceptedMap = opts.acceptedMap !== undefined
          ? (() => {
              let parsed: unknown;
              try {
                parsed = JSON.parse(opts.acceptedMap!);
              } catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                throw new Error(`invalid --accepted-map JSON: ${reason}`);
              }

              const result = AcceptedMapSchema.safeParse(parsed);
              if (!result.success) {
                const issue = result.error.issues[0];
                const issuePath = issue !== undefined && issue.path.length > 0 ? issue.path.join(".") : "(root)";
                const issueMessage = issue !== undefined ? issue.message : "unknown validation error";
                throw new Error(`invalid --accepted-map shape: ${issuePath}: ${issueMessage}`);
              }

              return result.data;
            })()
          : undefined;

        const records = sessionToLedgerRecords(usage, {
          runId: opts.runId,
          arm: opts.arm,
          taskRef: opts.taskRef,
          notes: opts.notes,
          acceptedMap,
        });

        if (opts.out === undefined) {
          for (const record of records) {
            console.log(JSON.stringify(record));
          }
          process.exitCode = 0;
        } else {
          appendLedgerRecords(opts.out, records);
          console.log(`appended ${records.length} record(s) to ${opts.out}`);
          process.exitCode = 0;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`waybill: ${message}`);
        process.exitCode = 1;
      }
    });

  program.parse(process.argv);
}

main();
