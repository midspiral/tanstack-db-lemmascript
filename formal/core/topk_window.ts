// Pure executable model of @tanstack/db-ivm's binarySearch (`utils.ts:19-38`),
// TopK window `difference` (`topKState.ts:75-91`), `moveTopK` (`topKWithFractionalIndex.ts:124-143`),
// and single-row `#change` (`topKWithFractionalIndex.ts:280-315`).

// Mirrors `binarySearch` in packages/db-ivm/src/utils.ts:19-38
export function binarySearchInt(arr: number[], target: number): number {
  //@ verify
  //@ requires forall(i: number, forall(j: number, (0 <= i && i < j && j < arr.length) ==> arr[i] <= arr[j]))
  //@ ensures 0 <= \result && \result <= arr.length
  let low = 0
  let high = arr.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (arr[mid] < target) {
      low = mid + 1
    } else if (arr[mid] > target) {
      high = mid
    } else {
      return mid
    }
  }
  return low
}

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
// `leaveOldRank` is the rank in the OLD array that leaves the window (`index` if `index >= start`, else `start`!).
// Wait: check line 310-312 of topKWithFractionalIndex.ts:
//   after `sorted.splice(index, 1)`: when `index < start`, `sorted[start - 1]` IS old `sorted[start]`!
export function singleRemoveWindowDelta(
  oldLen: number,
  index: number,
  start: number,
  end: number,
): WindowDeltaRanks {
  //@ verify
  //@ requires oldLen >= 1 && 0 <= index && index < oldLen && 0 <= start && start <= end
  const newLen = oldLen - 1
  if (start === end || index >= end) {
    return { enterRank: -1, leaveRank: -1 }
  }
  // `enterRank` is in NEW array coordinates (old rank `end` shifted down to `end - 1`)
  const enterRank = end - 1 < newLen ? end - 1 : -1
  // `leaveRank` in OLD array coordinates:
  // if index < start, old sorted[start] (which moved to new sorted[start - 1]) leaves, iff start < oldLen!
  // if index >= start, `removed` (old sorted[index]) leaves!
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
