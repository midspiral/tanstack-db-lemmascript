import { compareKeys } from '@tanstack/db-ivm'

/** Key order for descending pages, so no page needs a separate reverse pass. */
//@ skip
export function compareKeysReversed(
  a: string | number,
  b: string | number,
): number {
  return compareKeys(b, a)
}

/**
 * Finds the correct insert position for a value in a sorted array using binary search
 * @param sortedArray The sorted array to search in
 * @param value The value to find the position for
 * @param compareFn Comparison function to use for ordering
 * @returns The index where the value should be inserted to maintain order
 */
export function findInsertPositionInArray<T>(
  sortedArray: Array<T>,
  value: T,
  compareFn: (a: T, b: T) => number,
): number {
  //@ verify
  //@ requires forall(i: number, forall(j: number, (0 <= i && i < j && j < sortedArray.length) ==> (compareFn(sortedArray[i], value) >= 0 ==> compareFn(sortedArray[j], value) >= 0)))
  //@ ensures 0 <= \result && \result <= sortedArray.length
  //@ ensures forall(i: number, (0 <= i && i < \result) ==> compareFn(sortedArray[i], value) < 0)
  //@ ensures forall(i: number, (\result <= i && i < sortedArray.length) ==> compareFn(sortedArray[i], value) >= 0)
  let left = 0
  let right = sortedArray.length

  while (left < right) {
    const mid = Math.floor((left + right) / 2)
    const comparison = compareFn(sortedArray[mid]!, value)

    if (comparison < 0) {
      left = mid + 1
    } else {
      right = mid
    }
  }

  return left
}
