import { isTemporal } from './hashing/temporal.js'

// JS engines have various limits on how many args can be passed to a function
// with a spread operator, so we need to split the operation into chunks
// 32767 is the max for Chrome 14, all others are higher
// TODO: investigate the performance of this and other approaches
const chunkSize = 30000
//@ skip
export function chunkedArrayPush(array: Array<unknown>, other: Array<unknown>) {
  if (other.length <= chunkSize) {
    array.push(...other)
  } else {
    for (let i = 0; i < other.length; i += chunkSize) {
      const chunk = other.slice(i, i + chunkSize)
      array.push(...chunk)
    }
  }
}

export function binarySearch<T, TValue = T>(
  array: Array<T>,
  value: TValue,
  comparator: (a: T, b: TValue) => number,
): number {
  //@ verify
  //@ requires forall(i: number, forall(j: number, (0 <= i && i < j && j < array.length) ==> ((comparator(array[i], value) > 0 ==> comparator(array[j], value) > 0) && (comparator(array[i], value) >= 0 ==> comparator(array[j], value) >= 0))))
  //@ ensures 0 <= \result && \result <= array.length
  //@ ensures (\result < array.length && comparator(array[\result], value) == 0) || (forall(i: number, (0 <= i && i < \result) ==> comparator(array[i], value) < 0) && forall(i: number, (\result <= i && i < array.length) ==> comparator(array[i], value) > 0))
  //@ ensures exists(k: number, 0 <= k && k < array.length && comparator(array[k], value) == 0) ==> (\result < array.length && comparator(array[\result], value) == 0)
  let low = 0
  let high = array.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const comparison = comparator(array[mid]!, value)
    if (comparison < 0) {
      low = mid + 1
    } else if (comparison > 0) {
      high = mid
    } else {
      return mid
    }
  }
  return low
}

/**
 * Compares two keys (string | number) in a consistent, deterministic way.
 * Handles mixed types by ordering strings before numbers.
 */
//@ skip
export function compareKeys(a: string | number, b: string | number): number {
  if (typeof a !== typeof b) return typeof a === `string` ? -1 : 1
  if (a === b) return 0
  // NaN follows every other numeric key and equals itself for key identity.
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
  return a < b || Number.isNaN(b) ? -1 : 1
}

type CanonicalValue =
  | readonly [`undefined`]
  | readonly [`null`]
  | readonly [`boolean`, boolean]
  | readonly [`number`, number | `NaN` | `Infinity` | `-Infinity`]
  | readonly [`bigint`, string]
  | readonly [`string`, string]
  | readonly [`date`, number | `Invalid`]
  | readonly [`temporal`, string, string]
  | readonly [`regexp`, string, string]
  | readonly [`bytes`, Array<number>]
  | readonly [`array`, Array<CanonicalValue>]
  | readonly [`map`, Array<readonly [CanonicalValue, CanonicalValue]>]
  | readonly [`set`, Array<CanonicalValue>]
  | readonly [`object`, Array<readonly [string, CanonicalValue]>]

/**
 * Serializes a supported query value into one canonical key.
 *
 * JSON's native encoding is not suitable for relation keys: it merges BigInt
 * with strings when a replacer is used, merges NaN with null, drops undefined,
 * and depends on object insertion order. Ordinary JSON values keep their
 * established wire form. Values that need richer types use a reserved prefix
 * plus a structural, type-tagged encoding.
 */
//@ skip
export function serializeValue(value: unknown): string {
  if (isJsonSafeStructuralValue(value, new Set())) {
    return JSON.stringify(toStableJsonValue(value))
  }

  return `~${JSON.stringify(toCanonicalValue(value, new Set()))}`
}

type JsonValue =
  | null
  | boolean
  | number
  | string
  | Array<JsonValue>
  | { [key: string]: JsonValue }

//@ skip
function isJsonSafeStructuralValue(
  value: unknown,
  ancestors: Set<object>,
): boolean {
  if (value === null) return true

  switch (typeof value) {
    case `boolean`:
    case `string`:
      return true
    case `number`:
      return Number.isFinite(value)
    case `undefined`:
    case `bigint`:
    case `symbol`:
    case `function`:
      return false
  }

  return withAcyclicValue(value, ancestors, () => {
    if (
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof Uint8Array ||
      isTemporal(value) ||
      value instanceof Map ||
      value instanceof Set
    ) {
      return false
    }

    return Array.isArray(value)
      ? value.every((item) => isJsonSafeStructuralValue(item, ancestors))
      : Object.keys(value).every((key) =>
          isJsonSafeStructuralValue(
            (value as Record<string, unknown>)[key],
            ancestors,
          ),
        )
  })
}

//@ skip
function toStableJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === `boolean` ||
    typeof value === `number` ||
    typeof value === `string`
  ) {
    return value
  }

  if (Array.isArray(value)) {
    return value.map(toStableJsonValue)
  }

  return Object.fromEntries(
    Object.keys(value as object)
      .sort()
      .map((key) => [
        key,
        toStableJsonValue((value as Record<string, unknown>)[key]),
      ]),
  )
}

//@ skip
function toCanonicalValue(
  value: unknown,
  ancestors: Set<object>,
): CanonicalValue {
  if (value === undefined) return [`undefined`]
  if (value === null) return [`null`]

  switch (typeof value) {
    case `boolean`:
      return [`boolean`, value]
    case `number`:
      if (Number.isNaN(value)) return [`number`, `NaN`]
      if (value === Infinity) return [`number`, `Infinity`]
      if (value === -Infinity) return [`number`, `-Infinity`]
      return [`number`, value === 0 ? 0 : value]
    case `bigint`:
      return [`bigint`, value.toString()]
    case `string`:
      return [`string`, value]
    case `symbol`:
    case `function`:
      throw new TypeError(
        `Cannot serialize ${typeof value} as a structural relation key`,
      )
  }

  return withAcyclicValue(value, ancestors, () => {
    if (value instanceof Date) {
      const timestamp = value.getTime()
      return Number.isNaN(timestamp)
        ? ([`date`, `Invalid`] as const)
        : ([`date`, timestamp] as const)
    }

    if (value instanceof RegExp) {
      return [`regexp`, value.source, value.flags]
    }

    if (value instanceof Uint8Array) {
      return [`bytes`, Array.from(value)]
    }

    if (isTemporal(value)) {
      return [`temporal`, value[Symbol.toStringTag], value.toString()]
    }

    if (Array.isArray(value)) {
      return [`array`, value.map((item) => toCanonicalValue(item, ancestors))]
    }

    if (value instanceof Map) {
      const entries = [...value.entries()].map(
        ([key, entryValue]) =>
          [
            toCanonicalValue(key, ancestors),
            toCanonicalValue(entryValue, ancestors),
          ] as const,
      )
      entries.sort((left, right) =>
        compareSerializedValues(JSON.stringify(left), JSON.stringify(right)),
      )
      return [`map`, entries]
    }

    if (value instanceof Set) {
      const entries = [...value].map((entry) =>
        toCanonicalValue(entry, ancestors),
      )
      entries.sort((left, right) =>
        compareSerializedValues(JSON.stringify(left), JSON.stringify(right)),
      )
      return [`set`, entries]
    }

    const entries = Object.keys(value)
      .sort()
      .map(
        (key) =>
          [
            key,
            toCanonicalValue(
              (value as Record<string, unknown>)[key],
              ancestors,
            ),
          ] as const,
      )
    return [`object`, entries]
  })
}

function compareSerializedValues(left: string, right: string): number {
  //@ verify
  //@ ensures \result == -1 || \result == 0 || \result == 1
  //@ ensures (\result == -1) <==> (left < right)
  //@ ensures (\result == 1) <==> (right < left)
  //@ ensures (\result == 0) <==> (left == right)
  return left < right ? -1 : left > right ? 1 : 0
}

//@ skip
function withAcyclicValue<T>(
  value: object,
  ancestors: Set<object>,
  encode: () => T,
): T {
  if (ancestors.has(value)) {
    throw new TypeError(`Cannot serialize a cyclic structural relation key`)
  }

  ancestors.add(value)
  try {
    return encode()
  } finally {
    ancestors.delete(value)
  }
}
