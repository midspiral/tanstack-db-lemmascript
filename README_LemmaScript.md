# LemmaScript Formal Verification of `TanStack/db`

Formal verification and adversarial bug-finding suite for [`TanStack/db`](https://github.com/TanStack/db) (`@tanstack/db-ivm` differential dataflow engine & `@tanstack/db` live query compiler), combining:

1. **In-place unbounded deductive proofs** in **LemmaScript (`lsc`) + Dafny 4.11** directly on **12 unmodified shipping TypeScript modules** across `packages/db-ivm/src/**`, `packages/db/src/**`, and `packages/supabase-db-collection/src/**` (annotations-only `//@`, zero runtime edits),
2. **Unbounded Dafny algebraic theory & minimal gap models**: a standalone mathematical theory of Z-set differential algebra (`formal/dafny/theories/ivm_zset_algebra.dfy`) plus 3 trimmed `formal/core/` files strictly covering algorithms/contracts currently blocked in-place by `lsc v0.6.22` / `lemmascript-quint v0.1.2` (each cross-referenced 1-to-1 in **[`LS_ISSUES.md`](LS_ISSUES.md)**),
3. **Exhaustive model checking** in **Quint + TLC** (with contract-to-Quint emission via `lemmascript-quint`, 3 TLC negative controls, and **100% contract mutation kill rate** via `lemmascript-quint mutate`), and
4. **Live Model-Based Testing (`runQuintMBT`)** driving **400 Quint-generated traces** directly against the unmodified shipping `@tanstack/db-ivm` build (`packages/db-ivm/dist/esm/index.js`).

Zero runtime code in `packages/` was modified — only `//@` LemmaScript annotations were added to the 12 verified shipping `.ts` files, and `eslint.config.js` was updated to allow `//@` markers (`@stylistic/spaced-comment`) and ignore `formal/**`. All `package.json` files are untouched.

Along the way, differential testing and formal auditing discovered **9 real, live-reproduced bugs** across `@tanstack/db`, `@tanstack/db-ivm`, and `@tanstack/electric-db-collection` — including type-unsound and insertion-order-dependent `min()`/`max()` returning `number 0` on nullable `Date`, `bigint`, and `string` columns, `avg([10, null]) === 5`, `min()`/`max()` ignoring negative Z-set multiplicities, `serializeValue()` collisions on sparse arrays and TypedArrays, **`removeTagFromIndex()` wiping shared tag-position entries and leaking permanent zombie rows in Electric**, `compileSQL()` emitting invalid SQL `+("price",$1)` for `add`, and `extractSimpleComparisons()` coercing `eq(col.a, col.b)` to `value: null`. Full standalone reproductions and suggested fixes are in **[`ISSUES.md`](ISSUES.md)**.

---

## Verification Summary

| Layer | Scope | Result |
|---|---|---|
| **In-place LemmaScript/Dafny** (`12` shipping `.ts` files) | `fractional-index.ts` (4 fns), `utils.ts` (`binarySearch`, `compareSerializedValues`), `reduce.ts` (`sameOutput`), `array-utils.ts` (`findInsertPositionInArray`), `SortedMap.ts` (`get`, `has`), `btree.ts` (`BNode.indexOf`, `maxKey`, `minKey`, `pairAt`), `live-query-primitives.ts` (`isFailedStatus`, `getLiveQueryStatusFlags`), `virtual-props.ts` (`isVirtualPropName`, `hasVirtualPropPath`), `query/ir.ts` (`getPropRefSourceAlias`, `getPropRefPropertyPath`), `evaluators.ts` (`toBooleanPredicate`), `collection/health-tree.ts` (`sameNode`), `postgrest-filters/split-load-subset-options.ts` (`longestFittingPrefix`) | **110 VCs verified, 0 errors**, 0 assumes, 0 axioms |
| **Pure Dafny Algebraic Theory** (`formal/dafny/theories/ivm_zset_algebra.dfy`) | Unbounded Z-set Abelian group, consolidation homomorphism, filter/scale linearity, **inner-join bilinearity**, **outer/anti-join incremental exactness**, **distinct** & **reduce** incremental exactness | **36 VCs verified, 0 errors**, 0 assumes, 0 axioms |
| **Trimmed `formal/core/` Gap Models** (`3` files, each tied to `LS_ISSUES.md`) | Base-62 `midpoint` (`LS_ISSUES.md` #1), Top-K `difference`/`#change` window deltas (#7–#9), Quint contract bridge (#11) | **36 VCs verified, 0 errors**, 0 assumes, 0 axioms |
| **Total Dafny** (`15` `lsc gen-check` targets + `1` theory) | Strictly additions-only companion proofs under `formal/dafny/` | **182 VCs verified, 0 errors, 0 warnings** |
| **Exhaustive TLC Model Checking** (`ivm_join_distinct.qnt`) | Simultaneous `ΔA, ΔB` across inner/left/right/full/anti joins + distinct (`IVMJoinDistinctSafety`) | **8,305 states generated (635 distinct), depth 4, 0 violations** |
| **Exhaustive TLC Model Checking** (`topk_window.qnt`) | Signed row support + dynamic `moveTopK({ offset, limit })` (`TopKWindowSafety`) | **14,985 states generated (1,750 distinct), depth 5, 0 violations** |
| **TLC Negative Controls** (3 buggy models) | Missing `ΔA ⋈ ΔB`, missing outer-join transition retraction, upstream `groupBy.min()` negative-multiplicity bug | **3/3 counterexamples caught** |
| **Contract Mutation Adequacy** (`lemmascript-quint mutate`) | `formal/core/ivm_contracts.ts` (`inWindow`) against `topk_window.qnt` | **2/2 (100%) mutants killed** (3-state & 5-state counterexamples) |
| **Live Quint MBT** (`runQuintMBT` on unmodified `dist/esm/index.js`) | `ivm_join_distinct_mbt.test.mjs` (200 traces across all 5 join modes + distinct) + `topk_window_mbt.test.mjs` (200 traces with live `moveTopK` + fractional index ordering) | **400/400 live traces matched bit-for-bit** |

---

## What Was Proved

All 15 TypeScript proof targets pass `lsc gen-check --backend=dafny` (strictly additions-only over `.dfy.gen`, zero modified preconditions in `.dfy`) and all 16 `.dfy` files pass `dafny verify` with **zero `assume`, zero `expect`, zero `{:axiom}`, and zero `{:verify false}`**.

### 1. In-Place Proofs on Shipping `@tanstack/db-ivm`, `@tanstack/db` & `@tanstack/supabase-db-collection` Files (**110 VCs**)

- **[`packages/db-ivm/src/operators/fractional-index.ts`](packages/db-ivm/src/operators/fractional-index.ts)** → [`fractional-index.dfy`](formal/dafny/packages/db-ivm/src/operators/fractional-index.dfy) (**52 VCs**):
  - `integerLength`: exact length mapping `[2, 27]` for ASCII heads `'A'..'Z'` (`92 - code`) and `'a'..'z'` (`code - 95`).
  - `getIntegerPart`: safe prefix extraction with bounds `2 <= len <= 27` and `len <= key.length`.
  - **`incrementInteger` (full shipping carry-propagation loop):** proves loop termination, all `DIGITS` / `StringFromCharCode` bounds, exact `None` boundary (`x == "z" + "z"*26`), `ValidIntKey(res.value)`, strict code-point ordering `JSStringLt(x, res.value)`, and **exact successor** (no valid integer key strictly between `x` and `res.value`).
  - **`decrementInteger` (full shipping borrow-propagation loop):** proves loop termination, bounds, exact `None` boundary (`x == "A" + "0"*26`), `ValidIntKey(res.value)`, strict code-point ordering `JSStringLt(res.value, x)`, and **exact predecessor** (no valid integer key strictly between `res.value` and `x`).
  - **`IncrementDecrementInverse`:** proves `incrementInteger` and `decrementInteger` are exact mutual inverses on all valid base-62 integer keys.
- **[`packages/db-ivm/src/utils.ts`](packages/db-ivm/src/utils.ts)** → [`utils.dfy`](formal/dafny/packages/db-ivm/src/utils.dfy) (**10 VCs**):
  - **`binarySearch<T, TValue>`:** proves termination, array bounds, exact match whenever any element compares `0`, and full sorted partition (`< 0` before `res`, `> 0` from `res` onward) for any monotonic higher-order comparator.
  - **`compareSerializedValues`:** proves strict total order laws (irreflexivity, antisymmetry, transitivity, trichotomy, and `res == 0 <==> left == right`).
- **[`packages/db/src/utils/array-utils.ts`](packages/db/src/utils/array-utils.ts)** → [`array-utils.dfy`](formal/dafny/packages/db/src/utils/array-utils.dfy) (**5 VCs**):
  - **`findInsertPositionInArray<T>`:** proves termination, bounds, exact lower-bound partition (`< 0` before `res`, `>= 0` from `res` onward), and `LemmaInsertPreservesSortedness`.
- **[`packages/db/src/SortedMap.ts`](packages/db/src/SortedMap.ts)** → [`SortedMap.dfy`](formal/dafny/packages/db/src/SortedMap.dfy) (**4 VCs**):
  - **`SortedMap.get` & `SortedMap.has`:** proves exact map-key lookup semantics and mutual consistency (`has(k) <==> get(k).Some?`).
- **[`packages/db/src/utils/btree.ts`](packages/db/src/utils/btree.ts)** → [`btree.dfy`](formal/dafny/packages/db/src/utils/btree.dfy) (**8 VCs**):
  - **`BNode.indexOf`:** proves termination, array bounds, exact lower-bound partition for `failXor === 0`, exact match and two's-complement insertion index (`-res - 1`) for `failXor === -1`, and existence completeness.
  - **`BNode.maxKey`, `BNode.minKey`, `BNode.pairAt`:** proves boundary accessors and exact `Option<(K, V)>` bounds contract.
- **[`packages/db/src/query/ir.ts`](packages/db/src/query/ir.ts)** → [`ir.dfy`](formal/dafny/packages/db/src/query/ir.dfy) (**8 VCs**):
  - **`getPropRefSourceAlias` & `getPropRefPropertyPath`:** proves exact explicit-alias extraction, non-destructive path stripping, and `LemmaPropRefReconstructPath` (`[alias] + propertyPath == ref.path` when qualified, `propertyPath == ref.path` otherwise).
- **[`packages/db/src/live-query-primitives.ts`](packages/db/src/live-query-primitives.ts)** → [`live-query-primitives.dfy`](formal/dafny/packages/db/src/live-query-primitives.dfy) (**5 VCs**):
  - **`isFailedStatus` & `getLiveQueryStatusFlags`:** proves `LemmaStatusFlagsPartition` (exactly 1 of the 6 status flags holds for every `CollectionStatus`), `isFailedStatus(s) <==> isLoadingError || isCrashed`, and `isSyncError <==> status.ready? && health.Some? && health.value.hasErrors`.
- **[`packages/db/src/virtual-props.ts`](packages/db/src/virtual-props.ts)** → [`virtual-props.dfy`](formal/dafny/packages/db/src/virtual-props.dfy) (**4 VCs**):
  - **`isVirtualPropName` & `hasVirtualPropPath`:** proves exact membership over the 4 reserved virtual fields (`$hasPendingWrites`, `$origin`, `$key`, `$collectionId`) and `LemmaHasVirtualPropPathConcat` (`hasVirtualPropPath(a + b) <==> hasVirtualPropPath(a) || hasVirtualPropPath(b)`).
- **[`packages/db/src/query/compiler/evaluators.ts`](packages/db/src/query/compiler/evaluators.ts)** → [`evaluators.dfy`](formal/dafny/packages/db/src/query/compiler/evaluators.dfy) (**2 VCs**):
  - **`toBooleanPredicate`:** proves SQL 3-valued logic collapse (`Some(true) -> true`, `Some(false)/None -> false`), homomorphic interaction with Kleene `AND`/`OR`, non-commutation with `NOT` on `UNKNOWN`, and Kleene De Morgan laws.
- **[`packages/db/src/collection/health-tree.ts`](packages/db/src/collection/health-tree.ts)** → [`health-tree.dfy`](formal/dafny/packages/db/src/collection/health-tree.dfy) (**6 VCs**):
  - **`sameNode`:** proves exact field-by-field + child-sequence equivalence (under canonicalized child identity), equivalence-relation laws (`LemmaSameNodeEquivalence`), and `LemmaSameNodeExactUpToAlias` (`sameNode(a, b) <==> a == b.(alias := a.alias)`), making explicit that `sameNode` checks every `HealthNode` field except `alias`.
- **[`packages/supabase-db-collection/src/postgrest-filters/split-load-subset-options.ts`](packages/supabase-db-collection/src/postgrest-filters/split-load-subset-options.ts)** → [`split-load-subset-options.dfy`](formal/dafny/packages/supabase-db-collection/src/postgrest-filters/split-load-subset-options.dfy) (**4 VCs**):
  - **`longestFittingPrefix`:** proves termination (`decreases high - low` via `LemmaCeilHalfBounds`, showing why `Math.ceil((high - low) / 2)` is strictly required to avoid infinite looping at `high == low + 1`), exact maximality (`fits(k) <==> k <= \result` for any monotonically decreasing `fits`), and budget monotonicity (`LemmaLongestFittingPrefixMonotone`).
- **[`packages/db-ivm/src/operators/reduce.ts`](packages/db-ivm/src/operators/reduce.ts)** → [`reduce.dfy`](formal/dafny/packages/db-ivm/src/operators/reduce.dfy) (**2 VCs**):
  - **`sameOutput`:** proves equivalence-relation laws (reflexivity, symmetry, transitivity).

### 2. Unbounded Differential Dataflow / Z-Set Algebra Theory ([`formal/dafny/theories/ivm_zset_algebra.dfy`](formal/dafny/theories/ivm_zset_algebra.dfy), **36 VCs**)

Pure mathematical Dafny theory (no parallel TypeScript rewrite) formalizing `@tanstack/db-ivm`'s Z-set differential dataflow laws:
- **Abelian Group Laws:** `Thm_ZAddCommutative`, `Thm_ZAddAssociative`, `Thm_ZAddIdentity`, `Thm_ZAddInverse`, `Thm_ZSubCancel`.
- **Consolidation Homomorphism:** `Thm_ConsolidateHomomorphism` proves `ConsolidateSeq(xs + ys) == ZAdd(ConsolidateSeq(xs), ConsolidateSeq(ys))` and zero-weight pruning.
- **Linearity:** `Thm_FilterLinear` and `Thm_ScaleLinear`.
- **Inner-Join Bilinearity (`Thm_InnerJoinBilinear`):** proves `JoinOperator.run`'s exact 3-term formula (`join.ts:100-103`) over arbitrary finite keyed Z-sets:
  $$(A + \Delta A) \bowtie (B + \Delta B) = (A \bowtie B) + (\Delta A \bowtie B) + (A \bowtie \Delta B) + (\Delta A \bowtie \Delta B)$$
- **Outer & Anti-Join Incremental Exactness (`Thm_OuterAndAntiJoinIncremental`):** proves `emitOuterResults` (`join.ts:154-196`) is exact for **all** signed Z-sets `(A, ΔA, B, ΔB)`:
  $$\text{OuterNulls}(A + \Delta A, B + \Delta B) = \text{OuterNulls}(A, B) + \text{EmitOuterDelta}(A, \Delta A, B, \Delta B)$$
- **Distinct & Reduce Incremental Exactness:** `Thm_DistinctIncremental` (`distinct.ts:78-90`) and `Thm_ReduceIncremental` (`reduce.ts:54-137`).

### 3. Minimal `formal/core/` Gap Models (**36 VCs** — strictly for `LS_ISSUES.md` blockers)

- **[`formal/core/fractional_index.ts`](formal/core/fractional_index.ts)** → [`fractional_index.dfy`](formal/dafny/formal/core/fractional_index.dfy) (**20 VCs**, `LS_ISSUES.md` #1): `midDigit`, `midpointDigits`, and `Thm_MidpointPreservesKeyOrder` proving unbounded `ValidFrac(res)` and strict ASCII ordering `a < res < b` (blocked in-place by JS out-of-bounds `a[n] || ZERO`).
- **[`formal/core/topk_window.ts`](formal/core/topk_window.ts)** → [`topk_window.dfy`](formal/dafny/formal/core/topk_window.dfy) (**10 VCs**, `LS_ISSUES.md` #7–#9): `differenceRanks` + `Thm_MoveWindowExact`, `singleInsertWindowDelta` + `Thm_SingleInsertWindowExact`, and `singleRemoveWindowDelta` + `Thm_SingleRemoveWindowExact` (blocked in-place by `for (; ...)` and private class methods).
- **[`formal/core/ivm_contracts.ts`](formal/core/ivm_contracts.ts)** → [`ivm_contracts.dfy`](formal/dafny/formal/core/ivm_contracts.dfy) + [`ivm_contracts.contracts.qnt`](formal/core/ivm_contracts.contracts.qnt) (**6 VCs**, `LS_ISSUES.md` #11): verified LemmaScript→Quint contract bridge imported into `ivm_join_distinct.qnt` and `topk_window.qnt`, tested with `lemmascript-quint mutate` (**2/2 = 100% killed**).

---

## Real Bugs Discovered in Unmodified `TanStack/db`

All 9 bugs below were verified live against unmodified `packages/db-ivm`, `packages/db`, and `packages/electric-db-collection`. See **[`ISSUES.md`](ISSUES.md)** for full standalone reproductions and suggested fixes.

| # | Package & Location | Bug Summary |
|---|---|---|
| **1** | `@tanstack/db` (`packages/db/src/query/compiler/group-by.ts:632-647`) | **`minMaxInput` coerces `null`/`undefined` to `0`**, returning `number 0` for `min()`/`max()` on `Date \| null`, `bigint \| null`, and `string \| null` columns (violating `aggregate-value-contracts.test-d.ts`), making nullable string `min`/`max` **insertion-order dependent**, and returning `0` on `leftJoin` + `groupBy` |
| **2** | `@tanstack/db` & `@tanstack/db-ivm` (`group-by.ts:657-664`, `groupBy.ts:180-204`) | **`avg()` counts `null`/`undefined` rows in the denominator** (`avg([10, null]) === 5` instead of `10`, inconsistent with `count([10, null]) === 1`) |
| **3** | `@tanstack/db-ivm` (`packages/db-ivm/src/operators/groupBy.ts:226-270`) | **`min()` and `max()` ignore negative Z-set multiplicities**, returning values with negative multiplicity when total group multiplicity is positive (caught by TLC negative control `groupby_min_bug.qnt`) |
| **4** | `@tanstack/db-ivm` (`packages/db-ivm/src/operators/groupBy.ts:226-270`) | **`min()` and `max()` are insertion-order dependent on `NaN`** (`[NaN, 5]` -> `NaN` vs `[5, NaN]` -> `5`) and coerce `null` to `0` |
| **5** | `@tanstack/db-ivm` (`packages/db-ivm/src/utils.ts:113-131`) | **`serializeValue()` collides sparse arrays `[, 1]` with `[null, 1]` and non-`Uint8Array` TypedArrays (`Int8Array`) with plain objects**, silently merging distinct `groupBy` groups |
| **6** | `@tanstack/db-ivm` (`packages/db-ivm/src/utils.ts:194` vs `hash.ts:144`) | **`serializeValue()` ignores `RegExp.lastIndex`**, disagreeing with `equalHashValues()` / `structuralIdentity()` |
| **7** | `@tanstack/electric-db-collection` (`tag-index.ts:132-156`, `electric.ts:1486-1500, 1586-1592`) | **`removeTagFromIndex()` wipes shared tag-position entries** (no refcount / no check of remaining tags), leaking **permanent zombie rows** on tag updates (`A/B` -> `A/C`) and multi-tag `move-out` events |
| **8** | `@tanstack/electric-db-collection` (`sql-compiler.ts:303-320, 347`) | **`compileSQL()` emits invalid PostgreSQL syntax `+("price",$1)` for `add`** (`add` is mapped to `+` in `getOpName` but missing from `isBinaryOp`) |
| **9** | `@tanstack/db` (`query/expression-helpers.ts:389-397, 471-479`) | **`extractSimpleComparisons()` silently coerces non-literal RHS expressions (`eq(col.a, col.b)`, `not(eq(col.a, col.b))`) to `value: null`** instead of throwing, while throwing on `Value(undefined)` |

---

## Reproducing All Checks

```bash
# Build @tanstack/db-ivm
pnpm --filter @tanstack/db-ivm build

# Run all Dafny proofs (12 in-place targets + 3 gap models + theory + zero-assume audit)
node formal/scripts/verify.mjs dafny

# Re-emit Quint contracts from LemmaScript
node formal/scripts/verify.mjs quint-emit

# Typecheck & simulate Quint specs + 3 negative controls
node formal/scripts/verify.mjs quint

# Exhaustive TLC model checking (positive specs + 3 negative controls)
node formal/scripts/verify.mjs quint-verify

# Live Quint MBT (400 traces against unmodified @tanstack/db-ivm)
node formal/scripts/verify.mjs mbt

# Contract mutation adequacy (lemmascript-quint mutate -> 2/2 killed)
node formal/scripts/verify.mjs mutate

# Run full suite (add --tlc to include exhaustive TLC)
node formal/scripts/verify.mjs all --tlc
```
