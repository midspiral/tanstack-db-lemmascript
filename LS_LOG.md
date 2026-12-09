# LemmaScript Verification Log — `TanStack/db`

Chronological engineering log of the formal verification and bug hunt on `TanStack/db` (`@tanstack/db-ivm` `v1.0.0-rc.1.5` & `@tanstack/db`, branch `lemmascript`).

## Environment
- Target repo: `TanStack/db` (`packages/db-ivm` + `packages/db`), active GitHub repo (`AGENTS.md`, `@tanstack/oracles`).
- Tooling: `LemmaScript` (`lsc v0.6.18`), `Dafny 4.11.0`, `lemmascript-quint v0.1.2`, `Quint 0.32.0`, `TLC 2.19`, `Node.js v26.12.1`, `pnpm 11.1.0`.
- Policy: zero runtime edits to shipping `packages/**` (only `//@` LemmaScript annotations on `packages/db-ivm/src/operators/fractional-index.ts`; `package.json` untouched). All proofs strictly additions-only (`lsc gen-check --backend=dafny`), zero `assume` / `expect` / `{:axiom}` / `{:verify false}`.

## Phase 1: In-Place & Unbounded LemmaScript/Dafny Proofs (**92 VCs verified, 0 errors, 0 warnings**)
1. Configured `lemmascript.json` (`{"proof-dir": "formal/dafny"}`).
2. **In-place `packages/db-ivm/src/operators/fractional-index.ts` -> `fractional-index.dfy`** (**6 VCs, 0 errors**): annotated `integerLength` and `getIntegerPart` in place.
3. **`formal/core/zset_algebra.ts` -> `zset_algebra.dfy`** (**43 VCs, 0 errors**):
   - Verified `outerJoinDeltaEmit`, `outerJoinTransitionEmit`, `outerJoinTotalDelta`, `innerJoinDeltaWeight`, `distinctVisibilityDelta`, `reduceOutputDelta`, `weightOfKey`.
   - Proved unbounded Z-set (`map<K, int>`) Abelian group laws, `Thm_ConsolidateHomomorphism`, `Thm_FilterLinear`, `Thm_ScaleLinear`, **`Thm_InnerJoinBilinear`** (`JoinOperator.run`), `Thm_KeyMassAdditive`, **`Thm_OuterAndAntiJoinIncremental`** (`emitOuterResults` for left/right/full/anti join), **`Thm_DistinctIncremental`**, and **`Thm_ReduceIncremental`**.
   - Fixed Z3 timeouts on `Thm_ScaleLinear` and `Thm_InnerJoinBilinear` by factoring `MulDist` and marking `ZInnerJoin` opaque with `WeightInnerJoin`.
4. **`formal/core/fractional_index.ts` -> `fractional_index.dfy`** (**26 VCs, 0 errors**):
   - Verified `headToIntLength`, `midDigit`, `midpointDigits`, `findRightmostIncPos`, `findRightmostDecPos`.
   - Proved unbounded **`ValidFrac(res) && LexLt(a, res) && LexLt(res, b)`** for all valid base-62 fractional suffixes `a < b`, plus `Thm_MidpointPreservesKeyOrder` showing strict ASCII code-point ordering of full base-62 keys!
5. **`formal/core/topk_window.ts` -> `topk_window.dfy`** (**11 VCs, 0 errors**):
   - Verified `binarySearchInt`, `differenceRanks`, `singleInsertWindowDelta`, `singleRemoveWindowDelta`.
   - Proved **`Thm_MoveWindowExact`**, **`Thm_SingleInsertWindowExact`**, and **`Thm_SingleRemoveWindowExact`**.
6. **`formal/core/ivm_contracts.ts` -> `ivm_contracts.dfy`** (**6 VCs, 0 errors**) + emitted `formal/core/ivm_contracts.contracts.qnt` via `lemmascript-quint check`.

## Phase 2: Quint + Exhaustive TLC + Negative Controls + Contract Mutation + Live MBT
1. **`formal/specs/ivm_join_distinct.qnt`** (imports `ivm_contracts.contracts.qnt`):
   - Exhaustive TLC: **8,305 states generated, 635 distinct states, depth 4, 0 violations (1.18s)**.
   - Live Quint MBT (`formal/tests/ivm_join_distinct_mbt.test.mjs`): **200/200 live traces** driving ALL 5 join modes (`inner`, `left`, `right`, `full`, `anti`) + `distinct` + `consolidate` simultaneously on unmodified `packages/db-ivm/dist/esm/index.js`!
2. **`formal/specs/topk_window.qnt`** (imports `ivm_contracts.contracts.qnt`):
   - Exhaustive TLC: **14,985 states generated, 1,750 distinct states, depth 5, 0 violations (0.99s)**.
   - Live Quint MBT (`formal/tests/topk_window_mbt.test.mjs`): **200/200 live traces** driving unmodified `topKWithFractionalIndex` + `moveTopK` + `getSize()` + strict fractional index code-point ordering!
   - Contract mutation (`lemmascript-quint mutate` on `inWindow`): **2/2 (100%) mutants killed** (`inWindow[0.0]` in 3 states, `inWindow[0.1]` in 5 states)!
3. **3 TLC Negative Controls (all caught automatically)**:
   - `ivm_join_bug_missing_dadb.qnt` (omitting `ΔA ⋈ ΔB`) -> counterexample caught.
   - `ivm_outer_bug_no_transition.qnt` (omitting presence-transition retraction) -> counterexample caught.
   - `groupby_min_bug.qnt` (upstream `groupBy.ts:226-237` `min()` ignoring negative multiplicity) -> counterexample caught.

## Phase 3: Adversarial Bug Hunt Across `@tanstack/db-ivm` & `@tanstack/db`
Differential fuzzing of `groupBy`, `serializeValue`, `hash`/`equalHashValues`/`structuralIdentity`, `fractional-index`, `SortedMap`, `BTreeIndex`, `ReverseIndex`, and end-to-end `createLiveQueryCollection` uncovered **6 confirmed bugs** (documented with minimal repros and suggested fixes in [`ISSUES.md`](ISSUES.md)), including type-unsound / insertion-order-dependent `min`/`max` (`number 0` returned on `Date | null`, `bigint | null`, and `string | null` columns!) and `avg([10, null]) === 5` in live queries.
