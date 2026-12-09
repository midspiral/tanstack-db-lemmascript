import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import {
  D2,
  MultiSet,
  output,
  topKWithFractionalIndex,
} from "../../packages/db-ivm/dist/esm/index.js";
import { DB_ROOT, resolveLsqConnect } from "../scripts/tooling.mjs";

const { runQuintMBT } = await import(pathToFileURL(resolveLsqConnect()).href);

const KEYS = [1, 2, 3, 4];
const ORDERED_KEYS = [2, 4, 1, 3]; // score = k % 2, tie-break by k

function toSortedMapList(m) {
  return KEYS.map((k) => [k, m.get(k) ?? 0]);
}

function quintIntMapToList(qm) {
  const m = new Map();
  if (Array.isArray(qm)) {
    for (const [k, v] of qm) m.set(k, v);
  } else if (qm instanceof Map) {
    for (const [k, v] of qm.entries()) m.set(k, v);
  }
  return toSortedMapList(m);
}

function createLiveTopKDriver() {
  let graph, input, moveWindowFn, getSizeFn;
  let support, published, liveIndices;
  let offset, limit, stepCount;

  function reset() {
    graph = new D2();
    input = graph.newInput();
    support = new Map(KEYS.map((k) => [k, 0]));
    published = new Map(KEYS.map((k) => [k, 0]));
    // Track active fractional index per published key (as multiset of [val, fracIdx] -> count)
    liveIndices = new Map();
    offset = 0;
    limit = 2;
    stepCount = 0;

    input.pipe(
      topKWithFractionalIndex((a, b) => a.score - b.score, {
        offset: 0,
        limit: 2,
        setWindowFn: (fn) => {
          moveWindowFn = fn;
        },
        setSizeCallback: (fn) => {
          getSizeFn = fn;
        },
      }),
      output((msg) => {
        for (const [[k, [_val, fracIdx]], w] of msg.getInner()) {
          published.set(k, (published.get(k) ?? 0) + w);
          const cur = liveIndices.get(k) ?? new Map();
          const next = (cur.get(fracIdx) ?? 0) + w;
          if (next === 0) cur.delete(fracIdx);
          else cur.set(fracIdx, next);
          if (cur.size === 0) liveIndices.delete(k);
          else liveIndices.set(k, cur);
        }
      }),
    );

    graph.finalize();
  }

  function assertFractionalIndexOrderAndSize() {
    // 1. Every published key has weight 0 or 1, and if 1 has exactly ONE active fractional index
    const active = [];
    for (const k of ORDERED_KEYS) {
      const w = published.get(k);
      assert.ok(w === 0 || w === 1, `Invalid published multiplicity ${w} for key ${k}`);
      if (w === 1) {
        const idxs = liveIndices.get(k);
        assert.ok(idxs && idxs.size === 1, `Expected 1 live fractional index for key ${k}`);
        const [[fracIdx, count]] = [...idxs.entries()];
        assert.equal(count, 1);
        active.push([k, fracIdx]);
      } else {
        assert.equal(liveIndices.has(k), false, `Key ${k} retracted but index still live`);
      }
    }
    // 2. Fractional indices MUST be strictly increasing in JS code-point order!
    for (let i = 1; i < active.length; i++) {
      assert.ok(
        active[i - 1][1] < active[i][1],
        `Fractional index order violated: key ${active[i - 1][0]} (${active[i - 1][1]}) >= key ${active[i][0]} (${active[i][1]})`,
      );
    }
    // 3. getSize() callback MUST equal exact active window size!
    assert.equal(getSizeFn(), active.length);
  }

  reset();

  return {
    step(action, picks) {
      if (action === "init") {
        reset();
        return;
      }
      if (action === "rowChange") {
        const { k, w } = picks;
        support.set(k, support.get(k) + w);
        input.sendData(new MultiSet([[[k, { id: k, score: k % 2 }], w]]));
        graph.run();
        stepCount++;
        assertFractionalIndexOrderAndSize();
        return;
      }
      if (action === "moveWindow") {
        offset = picks.nextOff;
        limit = picks.nextLim;
        moveWindowFn({ offset, limit });
        graph.run();
        stepCount++;
        assertFractionalIndexOrderAndSize();
        return;
      }
      throw new Error(`Unknown action: ${action}`);
    },

    getState() {
      return {
        support: toSortedMapList(support),
        offset,
        limit,
        published: toSortedMapList(published),
        stepCount,
      };
    },
  };
}

test("Live Quint MBT: 200 traces of TopKWithFractionalIndex + moveTopK match unmodified @tanstack/db-ivm bit-for-bit", async () => {
  const report = await runQuintMBT({
    spec: "formal/specs/topk_window.qnt",
    main: "topk_window_spec",
    invariant: "TopKWindowSafety",
    nTraces: 200,
    maxSteps: 6,
    seed: "0x70900660",
    cwd: DB_ROOT,
    decode: { bigint: "number" },
    requiredActions: ["rowChange", "moveWindow"],
    createDriver: createLiveTopKDriver,
    extractSpecState: (d) => ({
      support: quintIntMapToList(d.support),
      offset: d.offset,
      limit: d.limit,
      published: quintIntMapToList(d.published),
      stepCount: d.stepCount,
    }),
  });

  assert.equal(report.tracesReplayed, 200);
  assert.ok(report.totalSteps >= 800, `Expected >=800 steps, got ${report.totalSteps}`);
});
