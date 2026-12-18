# LemmaScript & lemmascript-quint In-Place Verification Limitations (`TanStack/db`)

This document records concrete limitations and bugs encountered in `LemmaScript` (`lsc v0.6.22`) and `lemmascript-quint` (`v0.1.2`) while attempting strictly annotations-only, in-place verification directly on shipping `packages/db-ivm/src/**` and `packages/db/src/**` files in `TanStack/db` (base commit `191f411`).

Every item below was reproduced directly on unmodified shipping TypeScript code (with only `//@ verify` / `//@ skip` comments added).

---

## 1. Out-of-bounds JS string indexing (`a[n] || ZERO`) lowered as unchecked sequence access

- **Shipping file:** `packages/db-ivm/src/operators/fractional-index.ts:32` (`midpoint`), which transitively blocks `generateKeyBetween` (lines 79–105).
- **Shipping code:**
  ```ts
  while ((a[n] || ZERO) === b[n]) n++
  ```
- **What `lsc` emitted in Dafny:**
  ```dafny
  while ((if (|[a[n]]| > 0) then [a[n]] else ZERO) == [i_b_val[n]])
  ```
- **Why it blocks in-place verification:**
  In JavaScript, `a[n]` returns `undefined` when `n >= a.length`, so `a[n] || ZERO` evaluates to `"0"` (allowing `midpoint("", fracB)` when `a` is shorter than `b`). Lowering `a[n]` directly to `[a[n]]` requires `0 <= n < |a|`, which is false whenever `|a| < |b|` (and makes `|[a[n]]| > 0` trivially true whenever it is in bounds).
- **Suggested fix:** Lower string indexing `s[i]` in expression/truthy contexts to `if 0 <= i < |s| then [s[i]] else ""` (or `Option<char>`), matching JS semantics.
- **Impact:** `integerLength`, `getIntegerPart`, `incrementInteger`, and `decrementInteger` in `fractional-index.ts` all verify in-place cleanly (52 VCs), while `midpoint` and `generateKeyBetween` must remain `//@ skip`.

---

## 2. TypeScript union types (`string | number`) emitted as invalid Dafny syntax

- **Shipping files:**
  - `packages/db/src/SortedMap.ts:40–91` (`SortedMap.indexOf`, via imported `compareKeys`)
  - `packages/db/src/utils/array-utils.ts:4–9` (`compareKeysReversed`)
- **What `lsc` emitted in Dafny:**
  ```dafny
  type string | number(==)
  function {:axiom} compareKeys(a: string | number, b: string | number): int
  ```
- **Dafny error:**
  ```
  Error: invalid Ident
    type string | number(==)
         ^
  ```
- **Impact:** Blocks verifying `SortedMap.indexOf` (the dual-path binary search in `@tanstack/db`'s `SortedMap`) and `compareKeysReversed` in-place.

---

## 3. Imported cross-package functions emitted with `{:axiom}`

- **Shipping file:** `packages/db/src/SortedMap.ts:1` (`import { compareKeys } from '@tanstack/db-ivm'`).
- **What `lsc` emitted:**
  ```dafny
  function {:axiom} compareKeys(a: string | number, b: string | number): int
  ```
- **Why it blocks zero-axiom verification:** Even aside from issue #2, emitting `{:axiom}` for any imported function introduces an axiom into the generated `.dfy` file (and fails zero-axiom audits). A bodyless uninterpreted `function` without `ensures` does not need `{:axiom}` in Dafny, and callers can supply ordering hypotheses via `//@ requires` (or link against the verified declaration in the imported module).

---

## 4. ~~Class field named `keys` mis-capitalized to `this.Keys` in Dafny~~ *(Fixed in `LemmaScript` PR #538 & #539)*

- **Status:** **Fixed** on `LemmaScript/main` (`2eb684f` + `25bdda5`, PR #538 for class field `keys`/`size`/`length` projection and PR #539 for signed two's-complement `BitXor`). `BNode.indexOf`, `BNode.maxKey`, `BNode.minKey`, and `BNode.pairAt` in `packages/db/src/utils/btree.ts` now verify in-place (**8 VCs, 0 errors**). Remaining `BNode` methods (`minPair`, `maxPair`, `get`, `getPairOrNextLower`, `getPairOrNextHigher`) are still blocked by #9 (sibling `this.method()` calls) and bitwise `~i`.

- **Shipping file:** `packages/db/src/utils/btree.ts:170,185,191,211,216` (`class BNode<K, V>`).
- **Shipping code:**
  ```ts
  class BNode<K, V> {
    keys: Array<K>
    values: Array<V>
    indexOf(key: K, failXor: number, cmp: (a: K, b: K) => number): number {
      const keys = this.keys
      ...
  ```
- **What `lsc` emitted in Dafny:**
  ```dafny
  class BNode {
    var keys: seq<K>
    var values: seq<V>

    method maxKey() returns (res: K)
    {
      return this.Keys[(|this.Keys| - 1)];
    }
    method indexOf(key: K, failXor: int, cmp: (K, K) -> int) returns (res: int)
    {
      var keys := this.Keys;
  ```
- **Dafny error:**
  ```
  Error: member 'Keys' does not exist in class 'BNode'
  ```
- **Root cause:** `lsc`'s `.keys` → `.Keys` rewrite (intended for `Map.keys` / Dafny `map.Keys`) is applied to property accesses on user classes whose field is named `keys`, even though the class field declaration itself is emitted as `var keys: seq<K>`.
- **Impact:** Blocks in-place verification of `BNode.indexOf`, `BNode.pairAt`, `BNode.minKey`, and `BNode.maxKey` in `@tanstack/db`'s B+ tree.

---

## 5. Exponentiation operator `**` emitted verbatim into Dafny

- **Shipping file:** `packages/db-ivm/src/normalize-window-count.ts:12`.
- **Shipping code:**
  ```ts
  if (!(value > -0.5 && count < 2 ** 63))
  ```
- **What `lsc` emitted in Dafny:**
  ```dafny
  if !((((value.value as real) > -0.5) && (count < (2 ** 63)))) {
  ```
- **Dafny error:**
  ```
  Error: invalid UnaryExpression
    if !((((value.value as real) > -0.5) && (count < (2 ** 63)))) {
                                                         ^
  ```
- **Suggested fix:** Fold constant integer powers (e.g. `2 ** 63` → `9223372036854775808`) or emit a `Pow(base, exp)` preamble helper.

---

## 6. Unsupported module-level `const` initializers abort whole-file extraction (cannot `//@ skip` a `const`)

- **Shipping files:**
  - `packages/db/src/utils/comparison.ts:200` (`const binaryKeys = new WeakMap<Uint8Array, string>()`)
  - `packages/db/src/live-query-window-controller.ts:397` (`const windowCoordinators = new WeakMap<object, WindowCoordinator>()`)
  - `packages/db-ivm/src/hashing/hash.ts:34` (`const hashCache = new WeakMap<object, number>()`)
  - `packages/db-ivm/src/hashing/murmur.ts:67` (`const dv = new DataView(new ArrayBuffer(8))`)
- **Error:**
  ```
  ERROR: Failed to extract const 'binaryKeys' at comparison.ts:200: Unsupported expression: new WeakMap<Uint8Array, string>()
  ```
- **Impact:** Even though pure functions in those files (e.g. `shouldPreserveLiveQueryWindowPageCount` in `live-query-window-controller.ts`, `normalizedKey` / `areSameValueZeroEqual` in `comparison.ts`, `MurmurHashStream` arithmetic in `murmur.ts`) never touch the `WeakMap` / `DataView`, `lsc` aborts extraction on the module-level `const` before considering `//@ verify` targets.
- **Suggested fix:** Only extract module-level `const` bindings referenced by `//@ verify` targets (or support `//@ skip` on top-level `const` declarations).

---

## 7. `for` loop with omitted init clause rejected at extraction

- **Shipping file:** `packages/db-ivm/src/operators/topKState.ts:87` (`difference`).
- **Shipping code:**
  ```ts
  for (; rank < Math.min(end, stop); rank++)
    emit(sorted[rank], result, weight)
  ```
- **Error:**
  ```
  ERROR: for(...) at line 90: only variable-declaration init supported
  ```
- **Impact:** Blocks in-place verification of `difference` in `topKState.ts` (the core Top-K window interval-difference emitter).

---

## 8. Assignment expressions inside larger expressions rejected at extraction

- **Shipping files:**
  - `packages/db-ivm/src/operators/topKState.ts:65` (`indexRows`: `const index = (sorted[at]![2] = generateKeyBetween(lower, upper))`)
  - `packages/db-ivm/src/multiset.ts:191` (`consolidateKeyed`: `if (!byFirst) tuples.set(key, (byFirst = new Map()))`)
- **Error:**
  ```
  ERROR: Unsupported assignment expression at topKState.ts:65:20: sorted[at]![2] = generateKeyBetween(lower, upper). Use a separate assignment statement.
  ```
- **Impact:** Prevents verifying `indexRows` and `consolidateKeyed` without refactoring shipping code (which violates annotations-only in-place verification).

---

## 9. Sibling class method calls & user-typed container methods fail Dafny emission

- **Shipping files & errors:**
  - `packages/db/src/SortedMap.ts:156` (`set` / `delete` calling `this.restoreOrder()`): `Unsupported Dafny method call: .restoreOrder() on user`
  - `packages/db/src/utils/btree.ts:222` (`minPair` / `maxPair` calling `this.pairAt(...)`): `Unsupported Dafny method call: .pairAt() on user`
  - `packages/db-ivm/src/d2.ts:36` (`D2.finalize` calling `this.#checkNotFinalized()`): `Unsupported Dafny method call: .#checkNotFinalized() on user`
  - `packages/db-ivm/src/indexes.ts:65,266` (`mergeSingleValue` calling `map.delete(key)`, `Index.has` calling `this.#inner.has(key)`): `Unsupported Dafny method call: .delete() on user` / `.has() on user`
  - `packages/db-ivm/src/operators/join.ts:163` (`emitOuterResults` calling `results.add(...)`): `Unsupported Dafny method call: .add() on user`
  - `packages/db-ivm/src/multiset.ts:162` (`MultiSet.add` calling `this.#inner.push(...)`): `Unsupported Dafny method call: .push() on user` (because `#inner: MultiSetArray<T>` is a type alias rather than syntactic `Array<...>`)
  - `packages/db-ivm/src/operators/topKState.ts:98` (`emit` doing `result[result.length] = ...` on type-aliased `TopKOutput<K, T>`): `Unsupported Dafny method call: .with() on user`
- **Impact:** Blocks in-place verification of `Index`, `MultiSet`, `JoinOperator` / `emitOuterResults`, `DistinctOperator`, `ReduceOperator`, `D2`, and mutating methods of `SortedMap` and `BNode`. Note that resolving type aliases like `MultiSetArray<T>` and `IndexMap<K, V, P>` to their underlying `Array` / `Map` types before method-call lowering would immediately unlock several of these.

---

## 10. Unsupported JS/TS builtins & expression forms in shipping files

- **Spread syntax (`...other`):** `packages/db-ivm/src/utils.ts:10` (`chunkedArrayPush`) → `ERROR: Unsupported expression: ...other`.
- **`Number.isNaN`:** `packages/db-ivm/src/utils.ts:48` (`compareKeys`) → `Unsupported Dafny method call: .isNaN() on unknown`.
- **`Map.clear()`:** `packages/db/src/SortedMap.ts:207` (`SortedMap.clear`) → `Unsupported Dafny method call: .clear() on map`.
- **`Array.reverse()`:** `packages/db-ivm/src/graph.ts:20` (`DifferenceStreamReader.drain`) → `Unsupported Dafny method call: .reverse() on array`.
- **Generic constructor / instantiation expressions:** `packages/db-ivm/src/operators/join.ts:218` (`new StreamBuilder<...>`), `reduce.ts:167` (`ReduceOperator<KType, V1Type, R>`), `distinct.ts:104` (`DistinctOperator<T>`), `topKWithFractionalIndex.ts:369`, `packages/db/src/utils/btree.ts:288` (`new BNode<K, V>(...)`).
- **Generic comparison with numeric literal:** `packages/db-ivm/src/operators/reduce.ts:18` (`asMapKey<T>(value: T)`: `value === 0 ? 0 : value`) emits `if (value == 0) then 0 else value`, which fails Dafny typechecking (`got int and T`).
- **Local `type` alias inside function body:** `packages/db-ivm/src/operators/groupBy.ts:32` (`type ResultType = ...`) → `Unsupported statement at line 32`.
- **`delete` operator:** `packages/db/src/query/compiler/group-by.ts` → `Unsupported expression: delete namespacedRow.$selected`.

---

## 11. `lemmascript-quint` contract emission limitations on shipping files

- **`Option` / nullable types unsupported:** Running `lemmascript-quint check` on shipping `packages/db/src/query/compiler/evaluators.ts` (`toBooleanPredicate(result: boolean | null): boolean`) fails with:
  ```
  toBooleanPredicate (type): Type 'optional' is not supported in Quint contracts
  ```
- **Non-exported helpers / `charCodeAt` contracts emit an empty module:** Running `lemmascript-quint emit` on shipping `packages/db-ivm/src/operators/fractional-index.ts --include=integerLength,getIntegerPart` exits `0` but emits an empty `module fractional_index_contracts {}` with no diagnostic.
- **Generic functions, higher-order comparators, and class methods:** `binarySearch<T, TValue>`, `findInsertPositionInArray<T>`, and `SortedMap` methods cannot be emitted as Quint contracts.
- **Impact:** None of the 6 in-place verified shipping files can emit non-empty Quint contracts via `lemmascript-quint check` without creating a parallel scalar wrapper file (which we intentionally avoided). Quint model checking and live MBT (`runQuintMBT` from `lemmascript-quint/dist/connect.js`) work cleanly directly against unmodified `@tanstack/db-ivm`.

---

## 12. ESLint `@stylistic/spaced-comment` silently disables `//@` directives on commit

- **Repo config:** `TanStack/db` uses `@tanstack/eslint-config`, which enables `@stylistic/spaced-comment` via Husky + `lint-staged` (`eslint --fix`).
- **Symptom:** Running `eslint --fix` rewrites `//@ verify`, `//@ requires`, `//@ ensures`, and `//@ skip` into `// @ verify`, `// @ requires`, etc. `lsc` requires `//@` with no space after `//`, so ESLint's autofix silently turns off verification directives!
- **Workaround applied in `eslint.config.js`:**
  ```js
  '@stylistic/spaced-comment': [`error`, `always`, { markers: [`@`, `/`] }],
  ```
- **Suggested improvement in `lsc`:** Warn when `// @ verify` / `// @ skip` is detected (or accept optional whitespace between `//` and `@`).

---

## 13. Newly encountered blockers while expanding in-place verification

- **Generic `interface` type params dropped + keyword escaping + string-union coercion in ternary (`packages/db/src/query/live/utils.ts:166-194`, `reconcileChangesForD2`):**
  - `export interface ChangeMessage<T, TKey>` emits `datatype ChangeMessage = ...` (0 type params) while the method signature uses `ChangeMessage<object, TKey>` (2 type params).
  - `T extends object` erases `T` to `object`, escaped to `object_` in `map<TKey, object_>` but left unescaped in `ChangeMessage<object, TKey>`.
  - `{ type: "insert", ... }` inside a ternary emits raw `"insert"` instead of the `OperationType.insert` constructor.
- **`Map.keys()` iterator unsupported (`packages/db/src/query/live/subset-demand-controller.ts:289-303`, `equalKeySets`/`intersects`; `packages/db/src/utils/index-optimization.ts:94-116`, `intersectSets`/`unionSets`):**
  - `[...left.keys()].every(...)` / `.some(...)` fails with `Unsupported Dafny method call: .keys() on map` (even though `SetToSeq(m.Keys)` already exists in `lsc`).
- **Transitive unrepresentable imported TS types (`packages/db/src/query/optimizer.ts:345-365`, `getNullableJoinSources`):**
  - Importing `QueryIR` drags in transitive types emitted verbatim as invalid Dafny `type` names (`StandardSchemaV1.Options`, `{ [x: string]: {} & import(...).RefProxy`, `CollectionSourceRef | QueryRef`).
