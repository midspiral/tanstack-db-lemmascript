// Verified LemmaScript→Quint contract bridge for @tanstack/db-ivm, emitted to Quint via
// `lemmascript-quint check` (`formal/core/ivm_contracts.contracts.qnt`) and tested for
// contract adequacy via `lemmascript-quint mutate`.
//
// Why this bridge remains in `formal/core/`:
//   `lemmascript-quint v0.1.2` does not yet emit contracts for optional types, generic
//   higher-order functions, or class methods in our 6 in-place shipping files
//   (see `LS_ISSUES.md` #11).

export function outerDeltaTerm(aDelta: number, bBefore: number, bDelta: number): number {
  //@ verify
  //@ ensures \result == (bBefore + bDelta == 0 ? aDelta : 0)
  return bBefore + bDelta === 0 ? aDelta : 0
}

export function outerTransitionTerm(aBefore: number, bBefore: number, bDelta: number): number {
  //@ verify
  //@ ensures \result == ((bBefore == 0) == (bBefore + bDelta == 0) ? 0 : (bBefore == 0 ? -aBefore : aBefore))
  return (bBefore === 0) === (bBefore + bDelta === 0)
    ? 0
    : bBefore === 0
      ? -aBefore
      : aBefore
}

export function innerJoinTerms(
  aBefore: number,
  aDelta: number,
  bBefore: number,
  bDelta: number,
): number {
  //@ verify
  //@ ensures \result == (aBefore + aDelta) * (bBefore + bDelta) - aBefore * bBefore
  return aDelta * bBefore + aBefore * bDelta + aDelta * bDelta
}

export function distinctDelta(prevMult: number, delta: number): number {
  //@ verify
  //@ ensures \result == ((prevMult > 0) == (prevMult + delta > 0) ? 0 : (prevMult + delta > 0 ? 1 : -1))
  return (prevMult > 0) === (prevMult + delta > 0)
    ? 0
    : prevMult + delta > 0
      ? 1
      : -1
}

export function inWindow(rank: number, offset: number, limit: number): boolean {
  //@ verify
  //@ requires offset >= 0 && limit >= 0
  //@ ensures \result <==> (rank >= offset && rank < offset + limit)
  return rank >= offset && rank < offset + limit
}
