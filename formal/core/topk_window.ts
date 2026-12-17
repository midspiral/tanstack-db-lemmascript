// Pure executable model of @tanstack/db-ivm's TopK window `difference`
// (`topKState.ts:75-91`), `moveTopK` (`topKWithFractionalIndex.ts:124-143`),
// and single-row `#change` (`topKWithFractionalIndex.ts:280-315`).
//
// Why this model remains in `formal/core/`:
//   `binarySearch` and `findInsertPositionInArray` are verified directly in-place on
//   `packages/db-ivm/src/utils.ts` and `packages/db/src/utils/array-utils.ts`.
//   `difference()` and `#change()` are currently blocked in-place by `lsc v0.6.22`'s
//   omitted `for`-init restriction and user-typed array/class method-call lowering
//   (see `LS_ISSUES.md` #7–#9).

// Mirrors `difference(sorted, start, stop, skipStart, skipEnd)` in topKState.ts:75-91
// Emits every rank in `[max(0, start), min(stop, len))` that is NOT in `[skipStart, skipEnd)`.
export function differenceRanks(
  len: number,
  start: number,
  stop: number,
  skipStart: number,
  skipEnd: number,
): number[] {
  //@ verify
  //@ requires len >= 0 && start >= 0 && stop >= start && skipStart >= 0 && skipEnd >= skipStart
  //@ ensures forall(i: number, forall(j: number, (0 <= i && i < j && j < \result.length) ==> \result[i] < \result[j]))
  //@ ensures forall(i: number, (0 <= i && i < \result.length) ==> (0 <= \result[i] && \result[i] < len && start <= \result[i] && \result[i] < stop && !(\result[i] >= skipStart && \result[i] < skipEnd)))
  const out: number[] = []
  const clampedStop = stop < len ? stop : len
  let rank = start
  // First segment: [rank, min(skipStart, clampedStop))
  const firstEnd = skipStart < clampedStop ? skipStart : clampedStop
  while (rank < firstEnd) {
    out.push(rank)
    rank = rank + 1
  }
  if (rank < skipEnd) {
    rank = skipEnd
  }
  // Second segment: [max(rank, skipEnd), clampedStop)
  while (rank < clampedStop) {
    out.push(rank)
    rank = rank + 1
  }
  return out
}

// Mirrors `TopKWithFractionalIndexOperator.#change` single-row insert emission indices (lines 306-315)
// After inserting at `index` into `sorted` (new length `newLen = oldLen + 1`),
// returns `{ enterRank, leaveRank }` (-1 means none emitted).
export interface WindowDeltaRanks {
  enterRank: number
  leaveRank: number
}

export function singleInsertWindowDelta(
  newLen: number,
  index: number,
  start: number,
  end: number,
): WindowDeltaRanks {
  //@ verify
  //@ requires newLen >= 1 && 0 <= index && index < newLen && 0 <= start && start <= end
  //@ ensures \result.enterRank == -1 || (0 <= \result.enterRank && \result.enterRank < newLen)
  //@ ensures \result.leaveRank == -1 || (0 <= \result.leaveRank && \result.leaveRank < newLen)
  if (start === end || index >= end) {
    return { enterRank: -1, leaveRank: -1 }
  }
  const enterRank = index >= start ? index : start
  const leaveRank = end < newLen ? end : -1
  return { enterRank: enterRank < newLen ? enterRank : -1, leaveRank }
}

// Mirrors `TopKWithFractionalIndexOperator.#change` single-row remove emission indices (lines 306-315)
// After removing at `index` from `sorted` of length `oldLen` (leaving `newLen = oldLen - 1`),
// `enterRank` is a rank in the NEW array (`end - 1` if `< newLen`),
// `leaveRank` is the rank in the OLD array that leaves the window (`index` if `index >= start`, else `start`).
export function singleRemoveWindowDelta(
  oldLen: number,
  index: number,
  start: number,
  end: number,
): WindowDeltaRanks {
  //@ verify
  //@ requires oldLen >= 1 && 0 <= index && index < oldLen && 0 <= start && start <= end
  //@ ensures \result.enterRank == -1 || (0 <= \result.enterRank && \result.enterRank < oldLen - 1)
  //@ ensures \result.leaveRank == -1 || (0 <= \result.leaveRank && \result.leaveRank < oldLen)
  const newLen = oldLen - 1
  if (start === end || index >= end) {
    return { enterRank: -1, leaveRank: -1 }
  }
  const enterRank = end - 1 < newLen ? end - 1 : -1
  let leaveRank = -1
  if (index < start) {
    if (start - 1 < newLen) {
      leaveRank = start
    }
  } else {
    leaveRank = index
  }
  return { enterRank, leaveRank }
}
