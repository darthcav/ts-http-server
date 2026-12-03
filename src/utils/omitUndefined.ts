/**
 * The type of {@link omitUndefined}'s result: the properties of `T` whose type
 * includes `undefined` become optional, without `undefined`, and the others
 * stay as they are.
 */
export type OmitUndefined<T> = {
    [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<
        T[K],
        undefined
    >
} & {
    [K in keyof T as undefined extends T[K] ? never : K]: T[K]
}

/**
 * Returns a copy of `value` without the properties that are `undefined`, so
 * that values that may be `undefined` can be passed as optional properties
 * (declared `key?: T`, which `exactOptionalPropertyTypes` keeps from holding
 * `undefined`), and cannot replace a default when spread over it.
 *
 * Not re-exported from `src/index.ts`.
 *
 * @param value - The object to copy.
 * @returns A shallow copy of `value` without its `undefined` properties.
 */
export default function omitUndefined<T extends object>(
    value: T,
): OmitUndefined<T> {
    // Object.fromEntries() loses the property types; the filter above is what
    // makes the result an OmitUndefined<T>.
    return Object.fromEntries(
        Object.entries(value).filter(([, entry]) => entry !== undefined),
    ) as OmitUndefined<T>
}
