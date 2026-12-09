// Negative Control #1: Omitting the `ΔA ⋈ ΔB` term in incremental inner join
// (the classic bilinear join mistake when both streams change in the same tick).
// TLC immediately catches InnerJoinMatchesBatch violated at depth 1!
module ivm_join_bug_missing_dadb {
  var a: int
  var b: int
  var innerOut: int

  action init = all {
    a' = 0,
    b' = 0,
    innerOut' = 0,
  }

  action tick = {
    nondet dA = Set(-1, 0, 1).oneOf()
    nondet dB = Set(-1, 0, 1).oneOf()
    all {
      (dA != 0) or (dB != 0),
      -2 <= a + dA and a + dA <= 2,
      -2 <= b + dB and b + dB <= 2,
      a' = a + dA,
      b' = b + dB,
      // BUG: missing `+ dA * dB` term!
      innerOut' = innerOut + dA * b + a * dB,
    }
  }

  action step = tick

  val InnerJoinMatchesBatch: bool = innerOut == a * b
}
