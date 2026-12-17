# LemmaScript Verification Log — `TanStack/db`

Chronological engineering log of the formal verification and bug hunt on `TanStack/db` (`@tanstack/db-ivm` `v1.0.0-rc.1.5` & `@tanstack/db`, branch `lemmascript`).

## Environment
- Target repo: `TanStack/db` (`packages/db-ivm` + `packages/db`), active GitHub repo (`AGENTS.md`, `@tanstack/oracles`).
- Tooling: `LemmaScript` (`lsc v0.6.22`), `Dafny 4.11.0`, `lemmascript-quint v0.1.2`, `Quint 0.32.0`, `TLC 2.19`, `Node.js v26.12.1`, `pnpm 11.1.0`.
- Policy: zero runtime edits to shipping `packages/**` (annotations-only `//@` comments on 6 shipping files; `package.json` untouched). All proofs strictly additions-only (`lsc gen-check --backend=dafny`), zero `assume` / `expect` / `{:axiom}` / `{:verify false}`.

## Phase 1: In-Place LemmaScript/Dafny Proofs on Shipping Code (**75 VCs**, 6 shipping files) + Algebraic Theory (**36 VCs**) + Minimal Gap Models (**36 VCs**)
1. Configured `lemmascript.json` (`{"proof-dir": "formal/dafny"}`) and added `@stylistic/spaced-comment` marker exception for `@` in `eslint.config.js` so `eslint --fix` never rewrites `//@` to `// @` (`LS_ISSUES.md` #12).
2. **In-place `packages/db-ivm/src/operators/fractional-index.ts` → `fractional-index.dfy`** (**52 VCs, 0 errors**):
   - Verified `integerLength`, `getIntegerPart`, AND full shipping `incrementInteger` & `decrementInteger` carry/borrow loops.
   - Proved base-62 digit validity preservation, strict lexicographic ordering (`JSStringLt`), exact `None` overflow/underflow boundaries, exact successor/predecessor, and exact mutual inverse (`IncrementDecrementInverse`).
3. **In-place `packages/db-ivm/src/utils.ts` → `utils.dfy`** (**10 VCs, 0 errors**):
   - Verified generic higher-order `binarySearch<T, TValue>` (termination, bounds, exact match, sorted partition) and `compareSerializedValues` (strict total order laws).
4. **In-place `packages/db/src/utils/array-utils.ts` → `array-utils.dfy`** (**5 VCs, 0 errors**):
   - Verified generic lower-bound `findInsertPositionInArray<T>` and `LemmaInsertPreservesSortedness`.
5. **In-place `packages/db/src/SortedMap.ts` → `SortedMap.dfy`** (**4 VCs, 0 errors**):
   - Verified `SortedMap.get` and `SortedMap.has` with `LemmaGetHasConsistent`.
6. **In-place `packages/db/src/query/compiler/evaluators.ts` → `evaluators.dfy`** (**2 VCs, 0 errors**):
   - Verified `toBooleanPredicate` and Kleene 3-valued logic truth-table laws (`LemmaToBooleanPredicateSQL3VL`).
7. **In-place `packages/db-ivm/src/operators/reduce.ts` → `reduce.dfy`** (**2 VCs, 0 errors**):
   - Verified `sameOutput` equivalence-relation laws.
8. **Pure Dafny theory `formal/dafny/theories/ivm_zset_algebra.dfy`** (**36 VCs, 0 errors**):
   - Deleted redundant `formal/core/zset_algebra.ts`; retained unbounded Z-set Abelian group, consolidation homomorphism, filter/scale linearity, `Thm_InnerJoinBilinear`, `Thm_KeyMassAdditive`, `Thm_OuterAndAntiJoinIncremental`, `Thm_DistinctIncremental`, and `Thm_ReduceIncremental`.
9. **Trimmed `formal/core/` gap models** (**36 VCs, 0 errors** — removed all functions now verified in-place):
   - `formal/core/fractional_index.ts` (**20 VCs**): `midDigit`, `midpointDigits`, `Thm_MidpointPreservesKeyOrder` (`LS_ISSUES.md` #1).
   - `formal/core/topk_window.ts` (**10 VCs**): `differenceRanks` + `Thm_MoveWindowExact`, `singleInsertWindowDelta` / `singleRemoveWindowDelta` + `Thm_SingleInsertWindowExact` / `Thm_SingleRemoveWindowExact` (`LS_ISSUES.md` #7–#9).
   - `formal/core/ivm_contracts.ts` (**6 VCs**): `lemmascript-quint` contract bridge (`LS_ISSUES.md` #11).
10. Documented all 12 concrete in-place limitations of `lsc v0.6.22` and `lemmascript-quint v0.1.2` in [`LS_ISSUES.md`](LS_ISSUES.md).

## Phase 2: Quint + Exhaustive TLC + Negative Controls + Contract Mutation + Live MBT
1. **`formal/specs/ivm_join_distinct.qnt`** (imports `ivm_contracts.contracts.qnt`):
   - Exhaustive TLC: **8,305 states generated, 635 distinct states, depth 4, 0 violations**.
   - Live Quint MBT (`formal/tests/ivm_join_distinct_mbt.test.mjs`): **200/200 live traces** driving ALL 5 join modes (`inner`, `left`, `right`, `full`, `anti`) + `distinct` + `consolidate` simultaneously on unmodified `packages/db-ivm/dist/esm/index.js`.
2. **`formal/specs/topk_window.qnt`** (imports `ivm_contracts.contracts.qnt`):
   - Exhaustive TLC: **14,985 states generated, 1,750 distinct states, depth 5, 0 violations**.
   - Live Quint MBT (`formal/tests/topk_window_mbt.test.mjs`): **200/200 live traces** driving unmodified `topKWithFractionalIndex` + `moveTopK` + `getSize()` + strict fractional index code-point ordering.
   - Contract mutation (`lemmascript-quint mutate` on `inWindow`): **2/2 (100%) mutants killed** (3-state & 5-state counterexamples).
3. **3 TLC Negative Controls (all caught automatically)**:
   - `ivm_join_bug_missing_dadb.qnt` (omitting `ΔA ⋈ ΔB`) → counterexample caught.
   - `ivm_outer_bug_no_transition.qnt` (omitting presence-transition retraction) → counterexample caught.
   - `groupby_min_bug.qnt` (upstream `groupBy.ts:226-237` `min()` ignoring negative multiplicity) → counterexample caught.

## Phase 3: Adversarial Bug Hunt Across `@tanstack/db-ivm` & `@tanstack/db`
Differential fuzzing of `groupBy`, `serializeValue`, `hash`/`equalHashValues`/`structuralIdentity`, `fractional-index`, `SortedMap`, `BTreeIndex`, `ReverseIndex`, and end-to-end `createLiveQueryCollection` uncovered **6 confirmed bugs** (documented with minimal repros and suggested fixes in [`ISSUES.md`](ISSUES.md)).

## Phase 4: CI Fix
- Diagnosed CI failure in `.github/workflows/verify-lemmascript.yml`: `dafny-lang/setup-dafny-action@v1` internally runs `actions/setup-node@v4` with Node `v16.20.2` and prepends it to `PATH`, causing `pnpm/action-setup@v6` (which ran before our `actions/setup-node@v6`) to fail with `This version of pnpm requires at least Node.js v22.13`.
- Fixed by moving `actions/setup-node@v6` (`node-version: '24'`) after `Setup Dafny` and before `Setup pnpm`.
