// Negative Control #3: Exact model of the REAL upstream bug in
// `packages/db-ivm/src/operators/groupBy.ts:226-237` (`min()` ignores `_multiplicity`).
//
// When a group has positive total multiplicity (e.g., v=10 with mult +2 and v=1 with mult -1),
// `min()` still inspects entries with negative multiplicity and returns 1 instead of 10!
// TLC catches this violation immediately!
module groupby_min_bug_spec {
  val VALS: Set[int] = Set(1, 10)

  var mult: int -> int

  action init = all {
    mult' = VALS.mapBy(_ => 0),
  }

  action applyDelta = {
    nondet v = VALS.oneOf()
    nondet d = Set(-1, 1).oneOf()
    val nextVal = mult.get(v) + d
    all {
      -1 <= nextVal and nextVal <= 2,
      mult' = mult.set(v, nextVal),
    }
  }

  action step = applyDelta

  // Upstream `min` (groupBy.ts:228) includes ANY non-zero entry (even mult < 0)!
  pure def buggyMin(m: int -> int): int = {
    val present = VALS.filter(v => m.get(v) != 0)
    if (present.contains(1)) 1 else if (present.contains(10)) 10 else -1
  }

  // True Z-set min over positive-multiplicity entries only
  pure def trueMin(m: int -> int): int = {
    val pos = VALS.filter(v => m.get(v) > 0)
    if (pos.contains(1)) 1 else if (pos.contains(10)) 10 else -1
  }

  val TotalPositive: bool = (mult.get(1) + mult.get(10)) > 0

  val MinMatchesPositiveSupport: bool =
    TotalPositive implies (buggyMin(mult) == trueMin(mult))
}
