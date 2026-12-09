// State-machine specification for @tanstack/db-ivm Join (inner/left/right/full/anti) + Distinct
// Imports verified LemmaScript contracts from `ivm_contracts.contracts.qnt`.
// Exhaustively verified with TLC AND driven live against unmodified `@tanstack/db-ivm` via runQuintMBT!
module ivm_join_distinct_spec {
  import ivm_contracts_contracts.* from "../core/ivm_contracts.contracts"

  type Row = { k: int, v: int }
  type JoinRow = { k: int, v1: int, v2: int }

  val KEYS: Set[int] = Set(1)
  val VALS: Set[int] = Set(1, 2)
  val ALL_ROWS: Set[Row] = tuples(KEYS, VALS).map(p => { k: p._1, v: p._2 })
  val ALL_JOIN_ROWS: Set[JoinRow] =
    tuples(KEYS, VALS, VALS).map(p => { k: p._1, v1: p._2, v2: p._3 })

  pure def getW(m: Row -> int, r: Row): int =
    if (m.keys().contains(r)) m.get(r) else 0

  pure def getJW(m: JoinRow -> int, j: JoinRow): int =
    if (m.keys().contains(j)) m.get(j) else 0

  pure def keyMass(m: Row -> int, k: int): int =
    VALS.fold(0, (acc, v) => acc + getW(m, { k: k, v: v }))

  pure def addRowMap(m: Row -> int, d: Row -> int): Row -> int =
    ALL_ROWS.mapBy(r => getW(m, r) + getW(d, r))

  // Batch relational oracles (ground truth!)
  pure def batchInnerJoin(a: Row -> int, b: Row -> int): JoinRow -> int =
    ALL_JOIN_ROWS.mapBy(j => getW(a, { k: j.k, v: j.v1 }) * getW(b, { k: j.k, v: j.v2 }))

  pure def batchOuterNulls(a: Row -> int, b: Row -> int): Row -> int =
    ALL_ROWS.mapBy(r => if (keyMass(b, r.k) == 0) getW(a, r) else 0)

  pure def batchDistinct(a: Row -> int): Row -> int =
    ALL_ROWS.mapBy(r => if (getW(a, r) > 0) 1 else 0)

  // Bounded step count & weight bounds for fast exhaustive TLC
  val MAX_STEPS = 3
  val MAX_ABS_W = 2

  var stateA: Row -> int
  var stateB: Row -> int
  var innerOut: JoinRow -> int
  var leftNullOut: Row -> int
  var rightNullOut: Row -> int
  var distinctAOut: Row -> int
  var stepCount: int

  val ZERO_ROWS: Row -> int = ALL_ROWS.mapBy(_ => 0)
  val ZERO_JOIN: JoinRow -> int = ALL_JOIN_ROWS.mapBy(_ => 0)

  action init = all {
    stateA' = ZERO_ROWS,
    stateB' = ZERO_ROWS,
    innerOut' = ZERO_JOIN,
    leftNullOut' = ZERO_ROWS,
    rightNullOut' = ZERO_ROWS,
    distinctAOut' = ZERO_ROWS,
    stepCount' = 0,
  }

  // Apply a tick with deltas to stream A, stream B, or BOTH simultaneously!
  action tick = all {
    stepCount < MAX_STEPS,
    nondet kA = KEYS.oneOf()
    nondet vA = VALS.oneOf()
    nondet wA = Set(-1, 0, 1).oneOf()
    nondet kB = KEYS.oneOf()
    nondet vB = VALS.oneOf()
    nondet wB = Set(-1, 0, 1).oneOf()
    val rA = { k: kA, v: vA }
    val rB = { k: kB, v: vB }
    val dA = ALL_ROWS.mapBy(r => if (r == rA) wA else 0)
    val dB = ALL_ROWS.mapBy(r => if (r == rB) wB else 0)
    val nextA = addRowMap(stateA, dA)
    val nextB = addRowMap(stateB, dB)
    all {
      (wA != 0) or (wB != 0),
      ALL_ROWS.forall(r => -MAX_ABS_W <= nextA.get(r) and nextA.get(r) <= MAX_ABS_W),
      ALL_ROWS.forall(r => -MAX_ABS_W <= nextB.get(r) and nextB.get(r) <= MAX_ABS_W),
      stateA' = nextA,
      stateB' = nextB,
      // Incremental inner join using verified contract `innerJoinTerms`
      innerOut' = ALL_JOIN_ROWS.mapBy(j =>
        innerOut.get(j) + innerJoinTerms(
          stateA.get({ k: j.k, v: j.v1 }),
          dA.get({ k: j.k, v: j.v1 }),
          stateB.get({ k: j.k, v: j.v2 }),
          dB.get({ k: j.k, v: j.v2 })
        )
      ),
      // Incremental left-outer / anti-join null-extended rows using verified contracts
      leftNullOut' = ALL_ROWS.mapBy(r =>
        leftNullOut.get(r)
          + outerDeltaTerm(dA.get(r), keyMass(stateB, r.k), keyMass(dB, r.k))
          + outerTransitionTerm(stateA.get(r), keyMass(stateB, r.k), keyMass(dB, r.k))
      ),
      // Incremental right-outer null-extended rows
      rightNullOut' = ALL_ROWS.mapBy(r =>
        rightNullOut.get(r)
          + outerDeltaTerm(dB.get(r), keyMass(stateA, r.k), keyMass(dA, r.k))
          + outerTransitionTerm(stateB.get(r), keyMass(stateA, r.k), keyMass(dA, r.k))
      ),
      // Incremental distinct on stream A using verified contract `distinctDelta`
      distinctAOut' = ALL_ROWS.mapBy(r =>
        distinctAOut.get(r) + distinctDelta(stateA.get(r), dA.get(r))
      ),
      stepCount' = stepCount + 1,
    }
  }

  action step = tick

  // =========================================================================
  // Incrementalization Law Invariants (Incremental == Batch at EVERY tick!)
  // =========================================================================
  val InnerJoinMatchesBatch: bool = innerOut == batchInnerJoin(stateA, stateB)
  val LeftOuterMatchesBatch: bool = leftNullOut == batchOuterNulls(stateA, stateB)
  val RightOuterMatchesBatch: bool = rightNullOut == batchOuterNulls(stateB, stateA)
  val DistinctMatchesBatch: bool = distinctAOut == batchDistinct(stateA)

  val IVMJoinDistinctSafety: bool = all {
    InnerJoinMatchesBatch,
    LeftOuterMatchesBatch,
    RightOuterMatchesBatch,
    DistinctMatchesBatch,
  }
}
