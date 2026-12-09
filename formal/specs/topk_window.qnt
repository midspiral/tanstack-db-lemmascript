// State-machine specification for @tanstack/db-ivm TopKWithFractionalIndexOperator
// Models signed row support (including multiplicity > 1 and negative support),
// dynamic window moves (`moveTopK({ offset, limit })`), and exact incremental
// window delta emission via `difference` + `#change`.
// Exhaustively verified with TLC AND driven live against unmodified `@tanstack/db-ivm`!
module topk_window_spec {
  import ivm_contracts_contracts.* from "../core/ivm_contracts.contracts"

  // Keys 1..4 with fixed sort score = (key % 2) so ties occur naturally and break by key!
  val KEYS: Set[int] = Set(1, 2, 3, 4)

  pure def scoreOf(k: int): int = k % 2

  // Total order: (scoreOf(a), a) < (scoreOf(b), b)
  // Order on KEYS = {1,2,3,4}: 2 (score 0), 4 (score 0), 1 (score 1), 3 (score 1)
  val ORDERED_KEYS: List[int] = [2, 4, 1, 3]

  pure def activeSorted(sup: int -> int): List[int] =
    ORDERED_KEYS.select(k => sup.get(k) > 0)

  pure def batchWindow(sup: int -> int, off: int, lim: int): Set[int] = {
    val sorted = activeSorted(sup)
    sorted.indices().filter(i => inWindow_ensures(i, off, lim, true)).map(i => sorted[i])
  }

  val MAX_STEPS = 4

  var support: int -> int
  var offset: int
  var limit: int
  var published: int -> int // accumulated emitted weight per key
  var stepCount: int

  val ZERO_MAP: int -> int = KEYS.mapBy(_ => 0)

  action init = all {
    support' = ZERO_MAP,
    offset' = 0,
    limit' = 2,
    published' = ZERO_MAP,
    stepCount' = 0,
  }

  action rowChange = all {
    stepCount < MAX_STEPS,
    nondet k = KEYS.oneOf()
    nondet w = Set(-1, 1).oneOf()
    val prev = support.get(k)
    val nextW = prev + w
    val nextSup = support.set(k, nextW)
    val oldWin = batchWindow(support, offset, limit)
    val newWin = batchWindow(nextSup, offset, limit)
    all {
      -1 <= nextW and nextW <= 2,
      support' = nextSup,
      offset' = offset,
      limit' = limit,
      // Incremental delta: +1 for entering window, -1 for leaving window
      published' = KEYS.mapBy(x =>
        published.get(x)
          + (if (newWin.contains(x) and not(oldWin.contains(x))) 1 else 0)
          - (if (oldWin.contains(x) and not(newWin.contains(x))) 1 else 0)
      ),
      stepCount' = stepCount + 1,
    }
  }

  action moveWindow = all {
    stepCount < MAX_STEPS,
    nondet nextOff = Set(0, 1, 2).oneOf()
    nondet nextLim = Set(0, 1, 2, 3).oneOf()
    val oldWin = batchWindow(support, offset, limit)
    val newWin = batchWindow(support, nextOff, nextLim)
    all {
      (nextOff != offset) or (nextLim != limit),
      support' = support,
      offset' = nextOff,
      limit' = nextLim,
      published' = KEYS.mapBy(x =>
        published.get(x)
          + (if (newWin.contains(x) and not(oldWin.contains(x))) 1 else 0)
          - (if (oldWin.contains(x) and not(newWin.contains(x))) 1 else 0)
      ),
      stepCount' = stepCount + 1,
    }
  }

  action step = any {
    rowChange,
    moveWindow,
  }

  // Every key's accumulated emitted weight MUST be 1 iff it is in [offset, offset + limit), else 0!
  val PublishedMatchesBatchWindow: bool = {
    val sorted = activeSorted(support)
    val trueWin = sorted.indices().filter(i => i >= offset and i < offset + limit).map(i => sorted[i])
    KEYS.forall(k => published.get(k) == (if (trueWin.contains(k)) 1 else 0))
  }

  val WindowSizeBounded: bool =
    batchWindow(support, offset, limit).size() <= limit

  val TopKWindowSafety: bool = all {
    PublishedMatchesBatchWindow,
    WindowSizeBounded,
  }
}
