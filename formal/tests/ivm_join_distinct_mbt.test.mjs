import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import {
  D2,
  MultiSet,
  consolidate,
  distinct,
  join,
  output,
} from "../../packages/db-ivm/dist/esm/index.js";
import { DB_ROOT, resolveLsqConnect } from "../scripts/tooling.mjs";

const { runQuintMBT } = await import(pathToFileURL(resolveLsqConnect()).href);

const KEYS = [1];
const VALS = [1, 2];

function makeRowKey(k, v) {
  return `${k}:${v}`;
}
function makeJoinKey(k, v1, v2) {
  return `${k}:${v1}:${v2}`;
}

function emptyRowMap() {
  const m = new Map();
  for (const k of KEYS) for (const v of VALS) m.set(makeRowKey(k, v), 0);
  return m;
}
function emptyJoinMap() {
  const m = new Map();
  for (const k of KEYS)
    for (const v1 of VALS)
      for (const v2 of VALS) m.set(makeJoinKey(k, v1, v2), 0);
  return m;
}

function mapToSortedRowList(m) {
  return [...m.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, w]) => [k, w]);
}

function quintRowMapToList(qm) {
  // Decoded Quint Map<Row, int> is Array<[Row, number]>
  const entries = qm instanceof Map ? [...qm.entries()] : Object.entries(qm);
  const m = new Map();
  if (Array.isArray(qm)) {
    for (const [row, w] of qm) m.set(makeRowKey(row.k, row.v), w);
  } else {
    for (const [row, w] of entries) m.set(makeRowKey(row.k, row.v), w);
  }
  return mapToSortedRowList(m);
}

function quintJoinMapToList(qm) {
  const m = new Map();
  if (Array.isArray(qm)) {
    for (const [j, w] of qm) m.set(makeJoinKey(j.k, j.v1, j.v2), w);
  } else if (qm instanceof Map) {
    for (const [j, w] of qm.entries()) m.set(makeJoinKey(j.k, j.v1, j.v2), w);
  }
  return mapToSortedRowList(m);
}

function createLiveIVMDriver() {
  let graph, inA, inB, inADistinct;
  let stateA, stateB;
  let innerOut, leftInnerOut, leftNullOut, rightInnerOut, rightNullOut;
  let fullInnerOut, fullLeftNullOut, fullRightNullOut, antiOut, distinctAOut;
  let stepCount;

  function accumulateJoin(targetInner, targetLeftNull, targetRightNull, msg) {
    for (const [[k, [v1, v2]], w] of msg.getInner()) {
      if (v1 !== null && v2 !== null) {
        const key = makeJoinKey(k, v1, v2);
        targetInner.set(key, (targetInner.get(key) ?? 0) + w);
      } else if (v1 !== null && v2 === null) {
        const key = makeRowKey(k, v1);
        targetLeftNull.set(key, (targetLeftNull.get(key) ?? 0) + w);
      } else if (v1 === null && v2 !== null) {
        const key = makeRowKey(k, v2);
        targetRightNull.set(key, (targetRightNull.get(key) ?? 0) + w);
      } else {
        assert.fail(`Unexpected [null, null] join row for key ${k}`);
      }
    }
  }

  function resetClean() {
    graph = new D2();
    inA = graph.newInput();
    inB = graph.newInput();
    inADistinct = graph.newInput();

    stateA = emptyRowMap();
    stateB = emptyRowMap();
    innerOut = emptyJoinMap();
    leftInnerOut = emptyJoinMap();
    leftNullOut = emptyRowMap();
    rightInnerOut = emptyJoinMap();
    rightNullOut = emptyRowMap();
    fullInnerOut = emptyJoinMap();
    fullLeftNullOut = emptyRowMap();
    fullRightNullOut = emptyRowMap();
    antiOut = emptyRowMap();
    distinctAOut = emptyRowMap();
    stepCount = 0;

    inA.pipe(
      join(inB, "inner"),
      consolidate(),
      output((m) => accumulateJoin(innerOut, null, null, m)),
    );
    inA.pipe(
      join(inB, "left"),
      consolidate(),
      output((m) => accumulateJoin(leftInnerOut, leftNullOut, null, m)),
    );
    inA.pipe(
      join(inB, "right"),
      consolidate(),
      output((m) => accumulateJoin(rightInnerOut, null, rightNullOut, m)),
    );
    inA.pipe(
      join(inB, "full"),
      consolidate(),
      output((m) => accumulateJoin(fullInnerOut, fullLeftNullOut, fullRightNullOut, m)),
    );
    inA.pipe(
      join(inB, "anti"),
      consolidate(),
      output((m) => accumulateJoin(null, antiOut, null, m)),
    );
    inADistinct.pipe(
      distinct(),
      output((m) => {
        for (const [[_hashKey, [k, v]], w] of m.getInner()) {
          const key = makeRowKey(k, v);
          distinctAOut.set(key, (distinctAOut.get(key) ?? 0) + w);
        }
      }),
    );

    graph.finalize();
  }

  resetClean();

  return {
    step(action, picks) {
      if (action === "init") {
        resetClean();
        return;
      }
      if (action === "tick" || action === "step") {
        const { kA, vA, wA, kB, vB, wB } = picks;
        if (wA !== 0) {
          inA.sendData(new MultiSet([[[kA, vA], wA]]));
          inADistinct.sendData(new MultiSet([[[makeRowKey(kA, vA), [kA, vA]], wA]]));
          const rk = makeRowKey(kA, vA);
          stateA.set(rk, stateA.get(rk) + wA);
        }
        if (wB !== 0) {
          inB.sendData(new MultiSet([[[kB, vB], wB]]));
          const rk = makeRowKey(kB, vB);
          stateB.set(rk, stateB.get(rk) + wB);
        }
        graph.run();
        stepCount++;

        // Cross-check ALL 5 join modes agree internally at every step!
        assert.deepEqual(mapToSortedRowList(leftInnerOut), mapToSortedRowList(innerOut));
        assert.deepEqual(mapToSortedRowList(rightInnerOut), mapToSortedRowList(innerOut));
        assert.deepEqual(mapToSortedRowList(fullInnerOut), mapToSortedRowList(innerOut));
        assert.deepEqual(mapToSortedRowList(fullLeftNullOut), mapToSortedRowList(leftNullOut));
        assert.deepEqual(mapToSortedRowList(fullRightNullOut), mapToSortedRowList(rightNullOut));
        assert.deepEqual(mapToSortedRowList(antiOut), mapToSortedRowList(leftNullOut));
        return;
      }
      throw new Error(`Unknown action: ${action}`);
    },

    getState() {
      return {
        stateA: mapToSortedRowList(stateA),
        stateB: mapToSortedRowList(stateB),
        innerOut: mapToSortedRowList(innerOut),
        leftNullOut: mapToSortedRowList(leftNullOut),
        rightNullOut: mapToSortedRowList(rightNullOut),
        distinctAOut: mapToSortedRowList(distinctAOut),
        stepCount,
      };
    },
  };
}

test("Live Quint MBT: 200 traces across ALL 5 join modes + distinct + consolidate match unmodified @tanstack/db-ivm bit-for-bit", async () => {
  const report = await runQuintMBT({
    spec: "formal/specs/ivm_join_distinct.qnt",
    main: "ivm_join_distinct_spec",
    invariant: "IVMJoinDistinctSafety",
    nTraces: 200,
    maxSteps: 6,
    seed: "0xd2101401",
    cwd: DB_ROOT,
    decode: { bigint: "number" },
    requiredActions: ["step"],
    createDriver: createLiveIVMDriver,
    extractSpecState: (d) => ({
      stateA: quintRowMapToList(d.stateA),
      stateB: quintRowMapToList(d.stateB),
      innerOut: quintJoinMapToList(d.innerOut),
      leftNullOut: quintRowMapToList(d.leftNullOut),
      rightNullOut: quintRowMapToList(d.rightNullOut),
      distinctAOut: quintRowMapToList(d.distinctAOut),
      stepCount: d.stepCount,
    }),
  });

  assert.equal(report.tracesReplayed, 200);
  assert.ok(report.totalSteps >= 600, `Expected >=600 steps, got ${report.totalSteps}`);
});
