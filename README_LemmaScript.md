# LemmaScript Formal Verification of `TanStack/db`

Formal verification and adversarial bug-finding suite for [`TanStack/db`](https://github.com/TanStack/db) (`@tanstack/db-ivm` differential dataflow engine & `@tanstack/db` live query compiler), combining:

1. **Unbounded deductive proofs** in **LemmaScript (`lsc`) + Dafny 4.11** (in-place on shipping `packages/db-ivm/src/operators/fractional-index.ts` + pure models of Z-set algebra, incremental joins/distinct/reduce, base-62 fractional indexing, and Top-K sliding windows in `formal/core/`),
2. **Exhaustive model checking** in **Quint + TLC** (with contract-to-Quint emission via `lemmascript-quint`, 3 TLC negative controls, and **100% contract mutation kill rate** via `lemmascript-quint mutate`), and
3. **Live Model-Based Testing (`runQuintMBT`)** driving **400 Quint-generated traces** directly against the unmodified shipping `@tanstack/db-ivm` build (`packages/db-ivm/dist/esm/index.js`).

Zero runtime code in `packages/` was modified (only `//@` LemmaScript annotations in `packages/db-ivm/src/operators/fractional-index.ts`; all `package.json` files are untouched).

Along the way, differential testing and formal auditing discovered **6 real, live-reproduced bugs** across `@tanstack/db` and `@tanstack/db-ivm` — including type-unsound and insertion-order-dependent `min()`/`max()` returning `number 0` on nullable `Date`, `bigint`, and `string` columns, `avg([10, null]) === 5`, `min()`/`max()` ignoring negative Z-set multiplicities, and `serializeValue()` collisions on sparse arrays and TypedArrays. Full standalone reproductions and suggested fixes are in **[`ISSUES.md`](ISSUES.md)**.

---

## Verification Summary

| Layer | Scope | Result |
|---|---|---|
| **In-place LemmaScript/Dafny** (`fractional-index.ts`) | `integerLength`, `getIntegerPart` | **6 VCs verified, 0 errors**, 0 assumes, 0 axioms |
| **Core Algorithm Dafny Proofs** (`formal/core/*.ts`) | Z-set Abelian group + **all 5 join modes** + distinct + reduce, **base-62 fractional indexing**, **Top-K sliding window**, IVM contracts | **86 VCs verified, 0 errors**, 0 assumes, 0 axioms |
| **Total Dafny** (5 files, `lsc gen-check --backend=dafny`) | Strictly additions-only companion proofs under `formal/dafny/` | **92 VCs verified, 0 errors, 0 warnings** |
| **Exhaustive TLC Model Checking** (`ivm_join_distinct.qnt`) | Simultaneous `ΔA, ΔB` across inner/left/right/full/anti joins + distinct (`IVMJoinDistinctSafety`) | **8,305 states generated (635 distinct), depth 4, 0 violations** |
| **Exhaustive TLC Model Checking** (`topk_window.qnt`) | Signed row support + dynamic `moveTopK({ offset, limit })` (`TopKWindowSafety`) | **14,985 states generated (1,750 distinct), depth 5, 0 violations** |
| **TLC Negative Controls** (3 buggy models) | Missing `ΔA ⋈ ΔB`, missing outer-join transition retraction, upstream `groupBy.min()` negative-multiplicity bug | **3/3 counterexamples caught** |
| **Contract Mutation Adequacy** (`lemmascript-quint mutate`) | `formal/core/ivm_contracts.ts` (`inWindow`) against `topk_window.qnt` | **2/2 (100%) mutants killed** (3-state & 5-state counterexamples) |
| **Live Quint MBT** (`runQuintMBT` on unmodified `dist/esm/index.js`) | `ivm_join_distinct_mbt.test.mjs` (200 traces across all 5 join modes + distinct) + `topk_window_mbt.test.mjs` (200 traces with live `moveTopK` + fractional index ordering) | **400/400 live traces matched bit-for-bit** |

---

## What Was Proved (Unbounded Dafny Theorems)

All 5 proof files pass `lsc gen-check --backend=dafny` (strictly additions-only over `.dfy.gen`) and `dafny verify` with **zero `assume`, zero `expect`, zero `{:axiom}`, and zero `{:verify false}`**.

### 1. In-Place Shipping Code Proof
- **[`packages/db-ivm/src/operators/fractional-index.ts`](packages/db-ivm/src/operators/fractional-index.ts)** -> [`fractional-index.dfy`](formal/dafny/packages/db-ivm/src/operators/fractional-index.dfy) (**6 VCs**):
  - `integerLength`: exact length mapping `[2, 27]` for ASCII heads `'A'..'Z'` (`92 - code`) and `'a'..'z'` (`code - 95`).
  - `getIntegerPart`: safe prefix extraction with bounds `2 <= len <= 27` and `len <= key.length`.

### 2. Differential Dataflow / Z-Set Algebra ([`formal/core/zset_algebra.ts`](formal/core/zset_algebra.ts) -> [`zset_algebra.dfy`](formal/dafny/formal/core/zset_algebra.dfy), **43 VCs**)
- **Abelian Group Laws:** `Thm_ZAddCommutative`, `Thm_ZAddAssociative`, `Thm_ZAddIdentity`, `Thm_ZAddInverse`, `Thm_ZSubCancel`.
- **Consolidation Homomorphism:** `Thm_ConsolidateHomomorphism` proves `ConsolidateSeq(xs + ys) == ZAdd(ConsolidateSeq(xs), ConsolidateSeq(ys))` and zero-weight pruning.
- **Linearity:** `Thm_FilterLinear` and `Thm_ScaleLinear`.
- **Inner-Join Bilinearity (`Thm_InnerJoinBilinear`):** proves `JoinOperator.run`'s exact 3-term formula (`join.ts:100-103`) over arbitrary finite keyed Z-sets:
  $$(A + \Delta A) \bowtie (B + \Delta B) = (A \bowtie B) + (\Delta A \bowtie B) + (A \bowtie \Delta B) + (\Delta A \bowtie \Delta B)$$
- **Outer & Anti-Join Incremental Exactness (`Thm_OuterAndAntiJoinIncremental`):** proves `emitOuterResults` (`join.ts:154-196`) is exact for **all** signed Z-sets `(A, ΔA, B, ΔB)` (including negative multiplicities, key-mass cancellation to 0, and simultaneous left+right presence transitions):
  $$\text{OuterNulls}(A + \Delta A, B + \Delta B) = \text{OuterNulls}(A, B) + \text{EmitOuterDelta}(A, \Delta A, B, \Delta B)$$
- **Distinct & Reduce Incremental Exactness:** `Thm_DistinctIncremental` (`distinct.ts:78-90`) and `Thm_ReduceIncremental` (`reduce.ts:54-137`).

### 3. Base-62 Fractional Indexing ([`formal/core/fractional_index.ts`](formal/core/fractional_index.ts) -> [`fractional_index.dfy`](formal/dafny/formal/core/fractional_index.dfy), **26 VCs**)
- `midpointDigits`: proves unbounded validity (all digits in `0..61`, no trailing zero) and strict lexicographic ordering `LexLt(a, res)` (and `LexLt(res, b)` when upper-bounded) for **all** valid fractional digit sequences `a < b`.
- `findRightmostIncPos` & `findRightmostDecPos`: exact carry/borrow boundary indices for `incrementInteger` / `decrementInteger`.
- `Thm_MidpointPreservesKeyOrder`: proves `DigitToAscii` monotonicity lifts digit-sequence ordering to exact JS ASCII code-point ordering on full base-62 keys!

### 4. Top-K Sliding Window Exactness ([`formal/core/topk_window.ts`](formal/core/topk_window.ts) -> [`topk_window.dfy`](formal/dafny/formal/core/topk_window.dfy), **11 VCs**)
- `binarySearchInt`: termination, bounds, and sorted lower-bound partition.
- `differenceRanks` & **`Thm_MoveWindowExact`**: proves `moveTopK`'s two `difference()` calls (`topKState.ts:75-91`, `topKWithFractionalIndex.ts:125-142`) emit strictly increasing ranks with zero overlap and exact indicator delta `InWin(r, next) - InWin(r, old)`.
- **`Thm_SingleInsertWindowExact`** & **`Thm_SingleRemoveWindowExact`**: proves `#change`'s O(1) boundary emissions (`topKWithFractionalIndex.ts:300-315`) preserve exact window membership for every element.

### 5. Verified IVM Contracts ([`formal/core/ivm_contracts.ts`](formal/core/ivm_contracts.ts) -> [`ivm_contracts.dfy`](formal/dafny/formal/core/ivm_contracts.dfy) + [`ivm_contracts.contracts.qnt`](formal/core/ivm_contracts.contracts.qnt), **6 VCs**)
- Shared verified predicates (`outerDeltaTerm`, `outerTransitionTerm`, `innerJoinTerms`, `distinctDelta`, `inWindow`) proved in Dafny, emitted to Quint by `lemmascript-quint`, imported into `ivm_join_distinct.qnt` and `topk_window.qnt`, and tested with `lemmascript-quint mutate` (**2/2 = 100% killed**).

---

## Real Bugs Discovered in Unmodified `TanStack/db`

All 6 bugs below were verified live against unmodified `packages/db-ivm` and `packages/db`. See **[`ISSUES.md`](ISSUES.md)** for full standalone reproductions and suggested fixes.

| # | Package & Location | Bug Summary |
|---|---|---|
| **1** | `@tanstack/db` (`packages/db/src/query/compiler/group-by.ts:632-647`) | **`minMaxInput` coerces `null`/`undefined` to `0`**, returning `number 0` for `min()`/`max()` on `Date \| null`, `bigint \| null`, and `string \| null` columns (violating `aggregate-value-contracts.test-d.ts`), making nullable string `min`/`max` **insertion-order dependent**, and returning `0` on `leftJoin` + `groupBy` |
| **2** | `@tanstack/db` & `@tanstack/db-ivm` (`group-by.ts:657-664`, `groupBy.ts:180-204`) | **`avg()` counts `null`/`undefined` rows in the denominator** (`avg([10, null]) === 5` instead of `10`, inconsistent with `count([10, null]) === 1`) |
| **3** | `@tanstack/db-ivm` (`packages/db-ivm/src/operators/groupBy.ts:226-270`) | **`min()` and `max()` ignore negative Z-set multiplicities**, returning values with negative multiplicity when total group multiplicity is positive (caught by TLC negative control `groupby_min_bug.qnt`) |
| **4** | `@tanstack/db-ivm` (`packages/db-ivm/src/operators/groupBy.ts:226-270`) | **`min()` and `max()` are insertion-order dependent on `NaN`** (`[NaN, 5]` -> `NaN` vs `[5, NaN]` -> `5`) and coerce `null` to `0` |
| **5** | `@tanstack/db-ivm` (`packages/db-ivm/src/utils.ts:113-131`) | **`serializeValue()` collides sparse arrays `[, 1]` with `[null, 1]` and non-`Uint8Array` TypedArrays (`Int8Array`) with plain objects**, silently merging distinct `groupBy` groups |
| **6** | `@tanstack/db-ivm` (`packages/db-ivm/src/utils.ts:194` vs `hash.ts:144`) | **`serializeValue()` ignores `RegExp.lastIndex`**, disagreeing with `equalHashValues()` / `structuralIdentity()` |

---

## Reproducing All Checks

```bash
# Build @tanstack/db-ivm
pnpm --filter @tanstack/db-ivm build

# Run all Dafny proofs (gen-check + dafny verify + zero-assume audit)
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
