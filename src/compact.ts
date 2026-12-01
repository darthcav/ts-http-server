/** The keys of `T` whose value may be `undefined`. */
type UndefinedKeys<T> = {
    [K in keyof T]-?: undefined extends T[K] ? K : never
}[keyof T]

/**
 * `T` with the keys whose value may be `undefined` made optional and
 * without `undefined`, as {@link compact} returns it.
 */
export type Compact<T> = {
    [K in Exclude<keyof T, UndefinedKeys<T>>]: T[K]
} & {
    [K in UndefinedKeys<T>]?: Exclude<T[K], undefined>
}

/**
 * Copies `value` without its `undefined` properties, so the result can be
 * passed where those properties are optional under
 * `exactOptionalPropertyTypes` (which rejects `key: undefined`). Replaces
 * `...(x ? { key: x } : {})` spreads; unlike them, it keeps `""`, `0`,
 * `false` and `null`.
 *
 * Not re-exported from `src/index.ts`.
 *
 * @param value - A plain object.
 * @returns A new object with the own enumerable properties of `value` that
 *   are not `undefined`.
 */
export function compact<T extends object>(value: T): Compact<T> {
    return Object.fromEntries(
        Object.entries(value).filter(([, entry]) => entry !== undefined),
    ) as Compact<T>
}
