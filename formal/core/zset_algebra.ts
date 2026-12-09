// Pure executable core of @tanstack/db-ivm's Z-set / Join / Distinct / Reduce delta math.
// Verified in Dafny (`formal/dafny/formal/core/zset_algebra.dfy`) alongside unbounded
// Z-set Abelian group laws, consolidation homomorphism, inner-join bilinearity,
// outer/anti-join incremental exactness, distinct visibility exactness, and reduce exactness.

export interface WeightedEntry {
  key: number
  weight: number
}

// Mirrors `emitOuterResults` delta-side emission (packages/db-ivm/src/operators/join.ts:166-176):
// Emit delta row with its multiplicity iff the opposite side's final consolidated multiplicity is 0.
export function outerJoinDeltaEmit(rowMult: number, otherBefore: number, otherDelta: number): number {
  //@ verify
  //@ ensures (otherBefore + otherDelta == 0) ==> \result == rowMult
  //@ ensures (otherBefore + otherDelta != 0) ==> \result == 0
  const finalMult = otherBefore + otherDelta
  if (finalMult === 0) {
    return rowMult
  }
  return 0
}

// Mirrors `emitOuterResults` presence-transition emission (packages/db-ivm/src/operators/join.ts:179-195):
// - 0 -> non-zero: retract previously emitted null-extended row (-rowMult)
// - non-zero -> 0: emit new null-extended row (+rowMult)
// - otherwise: no transition (0)
export function outerJoinTransitionEmit(rowMult: number, otherBefore: number, otherDelta: number): number {
  //@ verify
  //@ ensures (otherBefore == 0 && otherBefore + otherDelta != 0) ==> \result == -rowMult
  //@ ensures (otherBefore != 0 && otherBefore + otherDelta == 0) ==> \result == rowMult
  //@ ensures ((otherBefore == 0) == (otherBefore + otherDelta == 0)) ==> \result == 0
  const after = otherBefore + otherDelta
  if ((otherBefore === 0) === (after === 0)) {
    return 0
  }
  return otherBefore === 0 ? -rowMult : rowMult
}

// Exact algebraic identity for one key's left-outer null-extended multiplicity change:
// Before: (otherBefore == 0 ? aBefore : 0)
// After:  (otherBefore + otherDelta == 0 ? aBefore + aDelta : 0)
// Proves `outerJoinDeltaEmit(aDelta, ...) + outerJoinTransitionEmit(aBefore, ...) == afterNull - beforeNull`!
export function outerJoinTotalDelta(
  aBefore: number,
  aDelta: number,
  otherBefore: number,
  otherDelta: number,
): number {
  //@ verify
  //@ ensures \result == ((otherBefore + otherDelta == 0 ? aBefore + aDelta : 0) - (otherBefore == 0 ? aBefore : 0))
  const dEmit = outerJoinDeltaEmit(aDelta, otherBefore, otherDelta)
  const tEmit = outerJoinTransitionEmit(aBefore, otherBefore, otherDelta)
  return dEmit + tEmit
}

// Mirrors `JoinOperator.run` inner-join 3-term formula (packages/db-ivm/src/operators/join.ts:100-103):
// Δ(A ⋈ B) = ΔA ⋈ B_old + A_old ⋈ ΔB + ΔA ⋈ ΔB
export function innerJoinDeltaWeight(
  aBefore: number,
  aDelta: number,
  bBefore: number,
  bDelta: number,
): number {
  //@ verify
  //@ ensures \result == (aBefore + aDelta) * (bBefore + bDelta) - aBefore * bBefore
  return aDelta * bBefore + aBefore * bDelta + aDelta * bDelta
}

// Mirrors `DistinctOperator.run` visibility transition (packages/db-ivm/src/operators/distinct.ts:82-85):
// Emits +1 when multiplicity crosses <=0 -> >0, -1 when >0 -> <=0, and 0 otherwise.
export function distinctVisibilityDelta(prevMult: number, delta: number): number {
  //@ verify
  //@ ensures \result == ((prevMult + delta > 0 ? 1 : 0) - (prevMult > 0 ? 1 : 0))
  const wasVisible = prevMult > 0
  const visible = prevMult + delta > 0
  if (visible === wasVisible) {
    return 0
  }
  return visible ? 1 : -1
}

// Mirrors `ReduceOperator.run` multiplicity delta (packages/db-ivm/src/operators/reduce.ts:71,129)
export function reduceOutputDelta(oldMult: number, newMult: number): number {
  //@ verify
  //@ ensures oldMult + \result == newMult
  return newMult - oldMult
}

// Consolidate a list of (key, weight) pairs for a target key by summing weights
export function weightOfKey(entries: WeightedEntry[], target: number): number {
  //@ verify
  let total = 0
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].key === target) {
      total = total + entries[i].weight
    }
  }
  return total
}
