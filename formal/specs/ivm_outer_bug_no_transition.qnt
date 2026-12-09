// Negative Control #2: Omitting presence-transition retraction in left outer join
// (emitting delta rows when B is empty, but forgetting to retract old A nulls when B arrives).
// TLC immediately catches LeftOuterMatchesBatch violated at depth 2!
module ivm_outer_bug_no_transition {
  var a: int
  var b: int
  var leftNullOut: int

  action init = all {
    a' = 0,
    b' = 0,
    leftNullOut' = 0,
  }

  action tick = {
    nondet dA = Set(-1, 0, 1).oneOf()
    nondet dB = Set(-1, 0, 1).oneOf()
    val bAfter = b + dB
    all {
      (dA != 0) or (dB != 0),
      -2 <= a + dA and a + dA <= 2,
      -2 <= bAfter and bAfter <= 2,
      a' = a + dA,
      b' = bAfter,
      // BUG: emits deltaA when bAfter == 0, but forgets transition retraction of existing `a`!
      leftNullOut' = leftNullOut + (if (bAfter == 0) dA else 0),
    }
  }

  action step = tick

  val LeftOuterMatchesBatch: bool = leftNullOut == (if (b == 0) a else 0)
}
