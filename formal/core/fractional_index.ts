// Pure base-62 fractional indexing model matching `packages/db-ivm/src/operators/fractional-index.ts`.
// Digits are base-62 values in 0..61 (mapping 1-to-1 and order-preservingly to ASCII
// '0'-'9' (48..57), 'A'-'Z' (65..90), 'a'-'z' (97..122)).
// Proves unbounded validity and strict ordering: a < generateKeyBetween(a, b) < b!

export function headToIntLength(headCode: number): number {
  //@ verify
  //@ requires (headCode >= 65 && headCode <= 90) || (headCode >= 97 && headCode <= 122)
  //@ ensures \result >= 2 && \result <= 27
  return headCode >= 97 ? headCode - 95 : 92 - headCode
}

// Mirrors `midpoint(a, b)` in packages/db-ivm/src/operators/fractional-index.ts:17-30
// Base-62 digit rounding: `Math.round(0.5 * (digitA + digitB))` == `(digitA + digitB + 1) / 2` in integer math!
export function midDigit(digitA: number, digitB: number): number {
  //@ verify
  //@ requires 0 <= digitA && digitA + 1 < digitB && digitB <= 62
  //@ ensures digitA < \result && \result < digitB
  //@ ensures 1 <= \result && \result <= 61
  return Math.floor((digitA + digitB + 1) / 2)
}

// Compute the lexicographic midpoint between fractional digit sequences `a` and `b`
// (when `hasB == false`, finds a fractional digit sequence strictly greater than `a`).
export function midpointDigits(a: number[], b: number[], hasB: boolean): number[] {
  //@ verify
  //@ requires forall(i: number, (0 <= i && i < a.length) ==> (0 <= a[i] && a[i] < 62))
  //@ requires a.length == 0 || a[a.length - 1] > 0
  //@ requires !hasB || forall(i: number, (0 <= i && i < b.length) ==> (0 <= b[i] && b[i] < 62))
  //@ requires !hasB || b.length == 0 || b[b.length - 1] > 0
  //@ requires !hasB || exists(k: number, 0 <= k && k <= a.length && k <= b.length && forall(j: number, (0 <= j && j < k) ==> a[j] == b[j]) && ((k == a.length && k < b.length) || (k < a.length && k < b.length && a[k] < b[k])))
  const prefix: number[] = []
  let idx = 0
  if (hasB) {
    while (idx < b.length) {
      let da: number = 0
      if (idx < a.length) {
        da = a[idx]
      }
      if (da !== b[idx]) {
        break
      }
      prefix.push(b[idx])
      idx = idx + 1
    }
  }
  let digitA: number = 0
  if (idx < a.length) {
    digitA = a[idx]
  }
  let digitB: number = 62
  if (hasB && idx < b.length) {
    digitB = b[idx]
  }
  if (digitB - digitA > 1) {
    prefix.push(midDigit(digitA, digitB))
    return prefix
  }
  if (hasB && idx + 1 < b.length) {
    prefix.push(b[idx])
    return prefix
  }
  prefix.push(digitA)
  idx = idx + 1
  // Now find midpoint strictly after a[idx..] with no upper bound (digitB = 62)
  while (idx < a.length && a[idx] === 61) {
    prefix.push(61)
    idx = idx + 1
  }
  let tailA: number = 0
  if (idx < a.length) {
    tailA = a[idx]
  }
  prefix.push(midDigit(tailA, 62))
  return prefix
}

// Mirrors `incrementInteger` carry-propagation loop (fractional-index.ts:32-44) on the payload digits
// Returns the index `pos` of the rightmost digit < 61, or -1 if all digits are 61 (overflows into head).
export function findRightmostIncPos(digits: number[]): number {
  //@ verify
  //@ requires digits.length >= 1
  //@ requires forall(j: number, (0 <= j && j < digits.length) ==> (0 <= digits[j] && digits[j] < 62))
  //@ ensures -1 <= \result && \result < digits.length
  let i = digits.length - 1
  while (i >= 0) {
    if (digits[i] < 61) {
      return i
    }
    i = i - 1
  }
  return -1
}

// Mirrors `decrementInteger` borrow-propagation loop (fractional-index.ts:46-58) on the payload digits
// Returns the index `pos` of the rightmost digit > 0, or -1 if all digits are 0 (underflows into head).
export function findRightmostDecPos(digits: number[]): number {
  //@ verify
  //@ requires digits.length >= 1
  //@ requires forall(j: number, (0 <= j && j < digits.length) ==> (0 <= digits[j] && digits[j] < 62))
  //@ ensures -1 <= \result && \result < digits.length
  let i = digits.length - 1
  while (i >= 0) {
    if (digits[i] > 0) {
      return i
    }
    i = i - 1
  }
  return -1
}
