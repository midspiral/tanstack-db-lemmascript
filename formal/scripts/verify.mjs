#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DB_ROOT, resolveLscCli, resolveLsqCli } from "./tooling.mjs";

// Real shipping TypeScript files verified in-place (annotations-only `//@`, zero runtime edits)
const INPLACE_DAFNY_TARGETS = [
  {
    ts: "packages/db-ivm/src/operators/fractional-index.ts",
    dfy: "formal/dafny/packages/db-ivm/src/operators/fractional-index.dfy",
  },
  {
    ts: "packages/db-ivm/src/utils.ts",
    dfy: "formal/dafny/packages/db-ivm/src/utils.dfy",
  },
  {
    ts: "packages/db-ivm/src/operators/reduce.ts",
    dfy: "formal/dafny/packages/db-ivm/src/operators/reduce.dfy",
  },
  {
    ts: "packages/db/src/utils/array-utils.ts",
    dfy: "formal/dafny/packages/db/src/utils/array-utils.dfy",
  },
  {
    ts: "packages/db/src/SortedMap.ts",
    dfy: "formal/dafny/packages/db/src/SortedMap.dfy",
  },
  {
    ts: "packages/db/src/utils/btree.ts",
    dfy: "formal/dafny/packages/db/src/utils/btree.dfy",
  },
  {
    ts: "packages/db/src/live-query-primitives.ts",
    dfy: "formal/dafny/packages/db/src/live-query-primitives.dfy",
  },
  {
    ts: "packages/db/src/virtual-props.ts",
    dfy: "formal/dafny/packages/db/src/virtual-props.dfy",
  },
  {
    ts: "packages/db/src/query/ir.ts",
    dfy: "formal/dafny/packages/db/src/query/ir.dfy",
  },
  {
    ts: "packages/db/src/query/compiler/evaluators.ts",
    dfy: "formal/dafny/packages/db/src/query/compiler/evaluators.dfy",
  },
  {
    ts: "packages/db/src/collection/health-tree.ts",
    dfy: "formal/dafny/packages/db/src/collection/health-tree.dfy",
    stdLib: true,
  },
  {
    ts: "packages/supabase-db-collection/src/postgrest-filters/split-load-subset-options.ts",
    dfy: "formal/dafny/packages/supabase-db-collection/src/postgrest-filters/split-load-subset-options.dfy",
  },
];

// Minimal gap models kept only for algorithms/contracts currently blocked in-place
// by `lsc v0.6.22` / `lemmascript-quint v0.1.2` (each tied to `LS_ISSUES.md`)
const GAP_DAFNY_TARGETS = [
  {
    ts: "formal/core/fractional_index.ts",
    dfy: "formal/dafny/formal/core/fractional_index.dfy",
  },
  {
    ts: "formal/core/topk_window.ts",
    dfy: "formal/dafny/formal/core/topk_window.dfy",
  },
  {
    ts: "formal/core/ivm_contracts.ts",
    dfy: "formal/dafny/formal/core/ivm_contracts.dfy",
  },
];

const DAFNY_TARGETS = [...INPLACE_DAFNY_TARGETS, ...GAP_DAFNY_TARGETS];

// Standalone mathematical Dafny theory (unbounded Z-set / IVM differential algebra)
const DAFNY_THEORIES = [
  "formal/dafny/theories/ivm_zset_algebra.dfy",
];

const POSITIVE_SPECS = [
  {
    file: "formal/specs/ivm_join_distinct.qnt",
    main: "ivm_join_distinct_spec",
    inv: "IVMJoinDistinctSafety",
    steps: 6,
  },
  {
    file: "formal/specs/topk_window.qnt",
    main: "topk_window_spec",
    inv: "TopKWindowSafety",
    steps: 6,
  },
];

const NEGATIVE_CONTROLS = [
  {
    file: "formal/specs/ivm_join_bug_missing_dadb.qnt",
    main: "ivm_join_bug_missing_dadb",
    inv: "InnerJoinMatchesBatch",
    steps: 5,
  },
  {
    file: "formal/specs/ivm_outer_bug_no_transition.qnt",
    main: "ivm_outer_bug_no_transition",
    inv: "LeftOuterMatchesBatch",
    steps: 5,
  },
  {
    file: "formal/specs/groupby_min_bug.qnt",
    main: "groupby_min_bug_spec",
    inv: "MinMatchesPositiveSupport",
    steps: 5,
  },
];

function resolveBin(name) {
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Skip inaccessible or missing entries
    }
  }
  return name;
}

function run(cmd, args, opts = {}) {
  const { expectFail = false, label } = opts;
  const resolved = path.isAbsolute(cmd) ? cmd : resolveBin(cmd);
  const header = label ?? `${cmd} ${args.join(" ")}`;
  console.log(`\n=== ${header} ===`);
  const res = spawnSync(resolved, args, {
    cwd: DB_ROOT,
    stdio: expectFail ? "pipe" : "inherit",
    encoding: expectFail ? "utf8" : undefined,
    env: process.env,
  });
  if (expectFail) {
    const out = `${res.stdout || ""}${res.stderr || ""}`;
    process.stdout.write(out);
    const violated = /Invariant violated|found a counterexample|\[violation\]/i.test(out);
    if (res.status === 0 || !violated) {
      throw new Error(
        `Negative control did not fail with an invariant violation (exit=${res.status}): ${header}`,
      );
    }
    return;
  }
  if (res.status !== 0) {
    const detail = res.error ? `error=${res.error.message}` : `exit=${res.status} signal=${res.signal}`;
    throw new Error(`Command failed (${detail}): ${header}`);
  }
}

function auditZeroAssumes() {
  console.log("\n=== Auditing zero assumes / axioms / verify-false across formal/dafny ===");
  const forbidden = /\b(assume|expect)\b|\{:axiom\}|\{:verify\s+false\}/;
  const allDfy = [...DAFNY_TARGETS.map((t) => t.dfy), ...DAFNY_THEORIES];
  for (const dfy of allDfy) {
    const abs = path.join(DB_ROOT, dfy);
    const lines = fs.readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, idx) => {
      const code = line.replace(/\/\/.*$/, "");
      if (forbidden.test(code)) {
        throw new Error(`Forbidden trust escape hatch in ${dfy}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  console.log(`Checked ${allDfy.length} proof files: 0 assumes, 0 axioms, 0 {:verify false}.`);
}

function cleanupApalache() {
  const dir = path.join(DB_ROOT, "_apalache-out");
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function cmdDafny() {
  const lsc = resolveLscCli();
  auditZeroAssumes();
  for (const { ts, dfy, stdLib } of DAFNY_TARGETS) {
    run(process.execPath, [lsc, "gen-check", "--backend=dafny", ts], {
      label: `lsc gen-check ${ts}`,
    });
    const dafnyArgs = stdLib ? ["verify", "--standard-libraries=true", dfy] : ["verify", dfy];
    run("dafny", dafnyArgs, {
      label: `dafny verify ${dfy}`,
    });
  }
  for (const dfy of DAFNY_THEORIES) {
    run("dafny", ["verify", dfy], {
      label: `dafny verify ${dfy}`,
    });
  }
}

function cmdQuintEmit() {
  const lsq = resolveLsqCli();
  run(
    process.execPath,
    [
      lsq,
      "check",
      "formal/core/ivm_contracts.ts",
      "--out=formal/core/ivm_contracts.contracts.qnt",
    ],
    { label: "lemmascript-quint check formal/core/ivm_contracts.ts" },
  );
}

function cmdQuint() {
  for (const s of [...POSITIVE_SPECS, ...NEGATIVE_CONTROLS]) {
    run("quint", ["typecheck", s.file], { label: `quint typecheck ${s.file}` });
  }
  for (const s of POSITIVE_SPECS) {
    run(
      "quint",
      [
        "run",
        "--backend=typescript",
        `--main=${s.main}`,
        `--invariant=${s.inv}`,
        "--max-samples=1000",
        `--max-steps=${s.steps}`,
        s.file,
      ],
      { label: `quint run (1000 traces) ${s.file}` },
    );
  }
  for (const s of NEGATIVE_CONTROLS) {
    run(
      "quint",
      [
        "run",
        "--backend=typescript",
        `--main=${s.main}`,
        `--invariant=${s.inv}`,
        "--max-samples=1000",
        `--max-steps=${s.steps}`,
        s.file,
      ],
      { expectFail: true, label: `negative control (must fail): ${s.file}` },
    );
  }
}

function cmdQuintVerify() {
  try {
    for (const s of POSITIVE_SPECS) {
      run(
        "quint",
        [
          "verify",
          "--backend=tlc",
          `--main=${s.main}`,
          `--invariant=${s.inv}`,
          s.file,
        ],
        { label: `TLC exhaustive verify ${s.file}` },
      );
    }
    for (const s of NEGATIVE_CONTROLS) {
      run(
        "quint",
        [
          "verify",
          "--backend=tlc",
          `--main=${s.main}`,
          `--invariant=${s.inv}`,
          s.file,
        ],
        { expectFail: true, label: `TLC negative control (must fail): ${s.file}` },
      );
    }
  } finally {
    cleanupApalache();
  }
}

function cmdMbt() {
  run(
    process.execPath,
    [
      "--test",
      "formal/tests/ivm_join_distinct_mbt.test.mjs",
      "formal/tests/topk_window_mbt.test.mjs",
    ],
    { label: "Live Quint MBT (400 traces against unmodified @tanstack/db-ivm)" },
  );
}

function cmdMutate() {
  const lsq = resolveLsqCli();
  run(
    process.execPath,
    [
      lsq,
      "mutate",
      "formal/core/ivm_contracts.ts",
      "--spec=formal/specs/topk_window.qnt",
      "--main=topk_window_spec",
      "--invariant=TopKWindowSafety",
      "--fn=inWindow",
      "--max-samples=200",
      "--max-steps=5",
      "--seed=0x42",
    ],
    { label: "lemmascript-quint mutate formal/core/ivm_contracts.ts (inWindow -> 2/2 killed)" },
  );
}

const mode = process.argv[2] ?? "all";
const withTlc = process.argv.includes("--tlc");

switch (mode) {
  case "dafny":
    cmdDafny();
    break;
  case "quint-emit":
    cmdQuintEmit();
    break;
  case "quint":
    cmdQuint();
    break;
  case "quint-verify":
    cmdQuintVerify();
    break;
  case "mbt":
    cmdMbt();
    break;
  case "mutate":
    cmdMutate();
    break;
  case "all":
    cmdDafny();
    cmdQuintEmit();
    cmdQuint();
    if (withTlc) cmdQuintVerify();
    cmdMbt();
    cmdMutate();
    break;
  default:
    console.error(`Unknown mode: ${mode}. Expected: dafny | quint-emit | quint | quint-verify | mbt | mutate | all`);
    process.exit(2);
}
console.log(`\n[OK] verify.mjs ${mode} completed successfully.`);
