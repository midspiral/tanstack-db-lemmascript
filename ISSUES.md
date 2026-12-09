# Verified Issues in `TanStack/db` (`@tanstack/db` & `@tanstack/db-ivm`)

Each section below is formatted as a standalone bug report with a minimal, self-contained reproduction verified against unmodified `TanStack/db` (`@tanstack/db-ivm` `v1.0.0-rc.1.5` & `@tanstack/db`), root-cause analysis, and a suggested fix.

---

## Issue 1: `@tanstack/db`: `minMaxInput` coerces `null`/`undefined` to `0`, making `min()`/`max()` type-unsound (`number` `0` on `Date`/`bigint`/`string` columns), insertion-order dependent, and wrong on `leftJoin` + `groupBy`

**Package:** `@tanstack/db`
**Location:** `packages/db/src/query/compiler/group-by.ts:632-647`
**Severity:** High (violates `aggregate-value-contracts.test-d.ts` domain preservation, returns `0` for `Date`/`bigint`/`string` columns, and is insertion-order dependent on nullable strings)

### Summary

`packages/db/tests/query/aggregate-value-contracts.test-d.ts` states:
> *"`min` and `max` accept number, string, bigint, or Date domains. Their result preserves the accepted value domain. A nullable wrapper remains valid when its non-nullish domain is valid."*

However, `minMaxInput()` in `packages/db/src/query/compiler/group-by.ts:632-647` coerces `null` and `undefined` to **`0`**:

```ts
function minMaxInput(compiledExpr) {
  return ([, namespacedRow]) => {
    const value = compiledExpr(namespacedRow)
    if (
      typeof value === `number` ||
      typeof value === `string` ||
      typeof value === `bigint` ||
      value instanceof Date
    ) {
      return value
    }
    return value != null ? Number(value) : 0
  }
}
```

This causes four concrete runtime failures on ordinary nullable columns and `leftJoin` + `groupBy` queries:
1. **`string | null` becomes insertion-order dependent and type-unsound:** Because `0 < "apple"` and `"apple" < 0` are both `false` in JS, inserting `null` before `"apple"` yields `min === 0, max === 0` (a `number`!), while inserting `"apple"` before `null` yields `min === "apple", max === "apple"`.
2. **`Date | null` returns `0` (`number`) instead of `Date`:** Since `0 < new Date("2025-01-01")` is `true`, `min(r.createdAt)` returns `0` (`typeof === "number"`), crashing any caller calling `.toISOString()` / `.getTime()`.
3. **`bigint | null` returns `0` (`number`) instead of `bigint`:** Since `0 < 10n` is `true`, `min(r.seq)` returns `0` (`typeof === "number"`).
4. **Negative numbers + `null` / `leftJoin`:** `max([-10, null])` returns `0` instead of `-10`; `min([10, null])` returns `0` instead of `10`; unmatched `leftJoin` groups report `min: 0, max: 0` instead of `undefined`.

### Minimal Reproduction

```ts
import {
  createCollection,
  createLiveQueryCollection,
  localOnlyCollectionOptions,
  max,
  min,
} from '@tanstack/db'

// 1. String + null: insertion-order dependent and returns number `0`!
for (const [label, rows] of [
  ['null first', [{ id: '1', g: 'A', s: null }, { id: '2', g: 'A', s: 'apple' }]],
  ['apple first', [{ id: '1', g: 'A', s: 'apple' }, { id: '2', g: 'A', s: null }]],
] as const) {
  const c = createCollection(localOnlyCollectionOptions({ id: label, getKey: (r) => r.id }))
  const q = createLiveQueryCollection((qb) =>
    qb.from({ r: c }).groupBy(({ r }) => r.g).select(({ r }) => ({ lo: min(r.s), hi: max(r.s) })),
  )
  q.preload()
  for (const r of rows) c.insert(r)
  console.log(label, [...q.values()].map(({ lo, hi }) => ({ lo, hi })))
}
// Actual:
//   null first  [ { lo: 0, hi: 0 } ]
//   apple first [ { lo: 'apple', hi: 'apple' } ]
// Expected: both [ { lo: 'apple', hi: 'apple' } ]

// 2. Date + null: returns number `0` instead of Date!
const dates = createCollection(localOnlyCollectionOptions({ id: 'dates', getKey: (r) => r.id }))
const qd = createLiveQueryCollection((qb) =>
  qb.from({ r: dates }).groupBy(({ r }) => r.g).select(({ r }) => ({ earliest: min(r.d) })),
)
qd.preload()
dates.insert({ id: '1', g: 'A', d: new Date('2025-01-01T00:00:00Z') })
dates.insert({ id: '2', g: 'A', d: null })
console.log('earliest:', [...qd.values()][0].earliest, typeof [...qd.values()][0].earliest)
// Actual:   0 'number'
// Expected: 2025-01-01T00:00:00.000Z 'object'
```

### Suggested Fix

In `packages/db/src/query/compiler/group-by.ts:632-647`, return `undefined` (instead of `0`) when `value == null` so `db-ivm`'s `min`/`max` skip nullish values (matching SQL `MIN`/`MAX` and `count()`):

```ts
function minMaxInput(
  compiledExpr: (row: NamespacedRow) => unknown,
): (entry: [string, NamespacedRow]) => string | number | bigint | Date | undefined {
  return ([, namespacedRow]) => {
    const value = compiledExpr(namespacedRow)
    if (value == null) return undefined
    if (
      typeof value === `number` ||
      typeof value === `string` ||
      typeof value === `bigint` ||
      value instanceof Date
    ) {
      return value
    }
    return Number(value)
  }
}
```

---

## Issue 2: `@tanstack/db` & `@tanstack/db-ivm`: `avg()` counts `null`/`undefined` rows in the denominator (e.g. `avg([10, null]) === 5`)

**Package:** `@tanstack/db` & `@tanstack/db-ivm`
**Location:** `packages/db/src/query/compiler/group-by.ts:657-664, 683-684` and `packages/db-ivm/src/operators/groupBy.ts:180-204`
**Severity:** High (wrong aggregate results on any nullable numeric column or `leftJoin` + `groupBy`)

### Summary

While `count(col)` explicitly ignores `null` and `undefined` (`value == null ? 0 : 1` in `packages/db-ivm/src/operators/groupBy.ts:166`), `avg(col)`:
1. In `@tanstack/db` (`group-by.ts:663`), converts `null`/`undefined` to `0` via `valueExtractor`, and
2. In `@tanstack/db-ivm` (`groupBy.ts:184-199`), unconditionally adds `multiplicity` to `totalCount` even when the extracted value is `null` or `undefined`.

Consequently, for rows `[10, null]`: `count === 1`, `sum === 10`, yet **`avg === 5`** (instead of `10`). Directly in `@tanstack/db-ivm`, `avg([10, undefined])` produces `NaN` because `undefined * 1` is `NaN`.

### Minimal Reproduction

```ts
import {
  avg,
  count,
  createCollection,
  createLiveQueryCollection,
  localOnlyCollectionOptions,
  sum,
} from '@tanstack/db'

const items = createCollection(localOnlyCollectionOptions({ id: 'items', getKey: (r) => r.id }))
const q = createLiveQueryCollection((qb) =>
  qb.from({ i: items }).groupBy(({ i }) => i.g).select(({ i }) => ({
    cnt: count(i.v),
    total: sum(i.v),
    mean: avg(i.v),
  })),
)
q.preload()
items.insert({ id: '1', g: 'A', v: 10 })
items.insert({ id: '2', g: 'A', v: null })
console.log([...q.values()].map(({ cnt, total, mean }) => ({ cnt, total, mean })))
// Actual:   [ { cnt: 1, total: 10, mean: 5 } ]
// Expected: [ { cnt: 1, total: 10, mean: 10 } ]
```

### Suggested Fix

In `packages/db-ivm/src/operators/groupBy.ts:180-204`, make `avg` skip `null`/`undefined` values (matching `count`):

```ts
export function avg<T>(
  valueExtractor: (value: T) => number | null | undefined = (v) => v as unknown as number,
): AggregateFunction<T, number | undefined, { sum: number; count: number }> {
  return {
    preMap: (data: T) => {
      const v = valueExtractor(data)
      return v == null ? { sum: 0, count: 0 } : { sum: v, count: 1 }
    },
    reduce: (values) => {
      let totalSum = 0
      let totalCount = 0
      for (const [value, multiplicity] of values) {
        totalSum += value.sum * multiplicity
        totalCount += value.count * multiplicity
      }
      return { sum: totalSum, count: totalCount }
    },
    postMap: (result) => (result.count === 0 ? undefined : result.sum / result.count),
  }
}
```

And in `packages/db/src/query/compiler/group-by.ts`, pass a nullable-preserving numeric extractor (`value == null ? null : typeof value === 'number' ? value : Number(value)`) to `avg` (while keeping `0` fallback or `undefined` as appropriate for empty groups).

---

## Issue 3: `@tanstack/db-ivm`: `groupByOperators.min()` and `max()` ignore negative multiplicities in Z-sets

**Package:** `@tanstack/db-ivm`
**Location:** `packages/db-ivm/src/operators/groupBy.ts:226-237, 259-270`
**Severity:** Medium-High (violates Z-set multiplicity semantics; caught by TLC model `formal/specs/groupby_min_bug.qnt`)

### Summary

Unlike `median()`, `mode()`, `sum()`, `count()`, `avg()`, and `packages/db`'s `getRepresentative()` (which all respect entry `multiplicity`), `min()` and `max()` in `packages/db-ivm/src/operators/groupBy.ts` completely ignore `_multiplicity`:

```ts
for (const [value, _multiplicity] of values) {
  if (value !== undefined && (minValue === undefined || value < minValue)) {
    minValue = value
  }
}
```

When a group has positive total multiplicity (`totalMultiplicity > 0`) while a particular entry has **negative multiplicity** (e.g. `[{ g: 'A', v: 10 }, +2]` and `[{ g: 'A', v: 1 }, -1]`), `median` returns `10` and `mode` returns `10`, but `min` includes the negatively-weighted `v: 1` entry and returns `1`! Similarly, `max` includes negatively-weighted entries.

### Minimal Reproduction

```ts
import { D2, MultiSet, groupBy, groupByOperators, output } from '@tanstack/db-ivm'

const { min, max, median, mode } = groupByOperators
const graph = new D2()
const input = graph.newInput<{ g: string; v: number }>()
const out: Array<any> = []

input.pipe(
  groupBy((x) => ({ g: x.g }), {
    lo: min((x) => x.v),
    hi: max((x) => x.v),
    med: median((x) => x.v),
    mod: mode((x) => x.v),
  }),
  output((msg) => out.push(msg.getInner())),
)
graph.finalize()

// Net group multiplicity is +1, while v=1 has negative multiplicity (-1)
input.sendData(new MultiSet([[{ g: 'A', v: 10 }, 2], [{ g: 'A', v: 1 }, -1]]))
graph.run()
console.log(out[0][0][0][1])
// Actual:   { g: 'A', lo: 1, hi: 10, med: 10, mod: 10 }
// Expected: { g: 'A', lo: 10, hi: 10, med: 10, mod: 10 }
```

### Suggested Fix

Skip non-positive multiplicities in both `min` (`groupBy.ts:228`) and `max` (`groupBy.ts:261`):

```ts
for (const [value, multiplicity] of values) {
  if (multiplicity <= 0) continue
  if (value != null && (minValue === undefined || value < minValue)) {
    minValue = value
  }
}
```

---

## Issue 4: `@tanstack/db-ivm`: `groupByOperators.min()` and `max()` are insertion-order dependent when `NaN` is present (and coerce `null` to `0`)

**Package:** `@tanstack/db-ivm`
**Location:** `packages/db-ivm/src/operators/groupBy.ts:226-237, 259-270`
**Severity:** Medium (violates bag commutativity / order-independence in both `@tanstack/db-ivm` and `@tanstack/db`)

### Summary

In `min()` and `max()`, if the first element iterated in a group is `NaN`:
1. `minValue === undefined` is `true`, so `minValue` is set to `NaN`.
2. For every subsequent number `5`, `5 < NaN` and `5 > NaN` are `false`, so `minValue` stays `NaN` (and `maxValue` stays `NaN`).

If `5` is iterated *before* `NaN`, `minValue` is `5` and `NaN < 5` is `false`, so `minValue` stays `5`! Thus `min` and `max` return different results depending solely on arrival order (violating multiset commutativity). Additionally, calling `db-ivm`'s `min` directly on `[5, null]` returns `null` because `null !== undefined` and `null < 5` is `true` in JS.

### Minimal Reproduction

```ts
import { D2, MultiSet, groupBy, groupByOperators, output } from '@tanstack/db-ivm'

const { min, max } = groupByOperators
for (const [label, vals] of [['NaN first', [NaN, 5]], ['5 first', [5, NaN]]] as const) {
  const g = new D2()
  const inp = g.newInput<{ g: string; v: number }>()
  const out: Array<any> = []
  inp.pipe(
    groupBy((x) => ({ g: x.g }), { lo: min((x) => x.v), hi: max((x) => x.v) }),
    output((ms) => out.push(ms.getInner())),
  )
  g.finalize()
  inp.sendData(new MultiSet(vals.map((v) => [{ g: 'A', v }, 1])))
  g.run()
  console.log(label, out[0][0][0][1])
}
// Actual:
//   NaN first { g: 'A', lo: NaN, hi: NaN }
//   5 first   { g: 'A', lo: 5, hi: 5 }
// Expected: identical result regardless of arrival order
```

### Suggested Fix

In `min()` and `max()`, skip `value == null` and handle `NaN` deterministically (either ignore `NaN` via `typeof value === 'number' && Number.isNaN(value)` or define a consistent total order where `NaN` is always ignored or always greater than all numbers, matching `compareKeys` in `packages/db-ivm/src/utils.ts:48`).

---

## Issue 5: `@tanstack/db-ivm`: `serializeValue()` collides sparse arrays with `[null, ...]` and non-`Uint8Array` TypedArrays with plain objects, silently merging distinct `groupBy` groups

**Package:** `@tanstack/db-ivm`
**Location:** `packages/db-ivm/src/utils.ts:113-131, 145-147`
**Severity:** Medium (causes `serializeValue` to violate structural injectivity and silently merge distinct group keys in `groupBy`)

### Summary

`serializeValue()` uses a JSON fast path when `isJsonSafeStructuralValue()` returns `true`. Two JS value shapes slip through `isJsonSafeStructuralValue()`:
1. **Sparse arrays:** `Array.prototype.every()` skips empty slots (holes), so `isJsonSafeStructuralValue([, 1])` returns `true`, and `JSON.stringify(toStableJsonValue([, 1]))` produces `"[null,1]"`, colliding with `[null, 1]`! (By contrast, `hashing/hash.ts` carefully distinguishes holes from `null` and `undefined`.)
2. **Non-`Uint8Array` TypedArrays (e.g. `Int8Array`, `Uint16Array`, `Float64Array`):** `isJsonSafeStructuralValue` only checks `value instanceof Uint8Array` (line 116), so `new Int8Array([1, 2])` falls through to `Object.keys(value)` and serializes to `'{"0":1,"1":2}'`, colliding with the plain object `{ 0: 1, 1: 2 }`!

As a result, `groupBy` silently merges rows with key `[, 1]` and key `[null, 1]` (or `new Int8Array([1, 2])` and `{ 0: 1, 1: 2 }`) into the same group.

### Minimal Reproduction

```ts
import { D2, MultiSet, groupBy, groupByOperators, output, serializeValue } from '@tanstack/db-ivm'

const sparse = new Array(2)
sparse[1] = 1
console.log('sparse vs [null, 1]:', serializeValue(sparse), '===', serializeValue([null, 1]))
// Actual:   [null,1] === [null,1]  (COLLISION!)

const i8 = new Int8Array([1, 2])
const obj = { 0: 1, 1: 2 }
console.log('Int8Array vs obj:', serializeValue(i8), '===', serializeValue(obj))
// Actual:   {"0":1,"1":2} === {"0":1,"1":2}  (COLLISION!)

// Causes groupBy to merge distinct keys into one group:
const graph = new D2()
const input = graph.newInput<{ k: unknown }>()
const out: Array<any> = []
input.pipe(
  groupBy((x) => ({ k: x.k }), { cnt: groupByOperators.count() }),
  output((msg) => out.push(msg.getInner())),
)
graph.finalize()
input.sendData(new MultiSet([[{ k: sparse }, 1], [{ k: [null, 1] }, 1]]))
graph.run()
console.log('groupBy result:', JSON.stringify(out))
// Actual:   1 merged group with cnt: 2
// Expected: 2 distinct groups each with cnt: 1
```

### Suggested Fix

In `packages/db-ivm/src/utils.ts`:
1. In `isJsonSafeStructuralValue()`:
   - For arrays, reject sparse arrays (`for (let i = 0; i < value.length; i++) if (!(i in value) || !isJsonSafeStructuralValue(value[i], ancestors)) return false`), and
   - Reject all `ArrayBuffer.isView(value)` (not just `Uint8Array`).
2. In `toCanonicalValue()`:
   - Preserve array holes distinctly (e.g., `i in value ? toCanonicalValue(value[i], ancestors) : ['hole']`), and
   - Tag TypedArrays by constructor name (`['typedarray', value.constructor.name, Array.from(value)]` or `Uint8Array` bytes).

---

## Issue 6: `@tanstack/db-ivm`: `serializeValue()` ignores `RegExp.lastIndex`, disagreeing with `equalHashValues()` / `structuralIdentity()`

**Package:** `@tanstack/db-ivm`
**Location:** `packages/db-ivm/src/utils.ts:193-195` vs `packages/db-ivm/src/hashing/hash.ts:141-146`
**Severity:** Low-Medium (inconsistency between `serializeValue` and `equalHashValues` when `RegExp` values have different `lastIndex`)

### Summary

`hashing/hash.ts:144` includes `input.lastIndex` in `objectParts(re)` (`[input.source, input.flags, input.lastIndex]`), so `equalHashValues` treats `/a/g` with `lastIndex = 0` and `/a/g` with `lastIndex = 5` as unequal. However, `serializeValue()` (`utils.ts:194`) encodes only `['regexp', value.source, value.flags]`, omitting `lastIndex`. Consequently, `groupBy` puts both into the same `keyString` bucket while `ReduceOperator`'s `Index` keeps their contributions separate.

### Minimal Reproduction

```ts
import { serializeValue } from '@tanstack/db-ivm'
import { equalHashValues } from '@tanstack/db-ivm/src/hashing/hash.ts'

const r1 = /a/g
const r2 = /a/g
r2.lastIndex = 5

console.log('serializeValue equal:', serializeValue(r1) === serializeValue(r2)) // true
console.log('equalHashValues:     ', equalHashValues(r1, r2))                   // false
```

### Suggested Fix

Align `toCanonicalValue` (`utils.ts:194`) and `objectParts` (`hash.ts:144`) on whether `lastIndex` is part of structural `RegExp` identity (if included, encode `['regexp', value.source, value.flags, toCanonicalValue(value.lastIndex, ancestors)]`).
