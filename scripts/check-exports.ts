/**
 * Checks the built package against its `exports` map: every target file must
 * exist, and every entry point with a runtime target must load when imported
 * by the package's own name. Run it after `npm run build`, as the
 * `check:exports` script does.
 *
 * This is not a tarball test: it does not prove that `files` ships the
 * targets. `npm pack --dry-run` lists what npm would publish.
 */

import { existsSync } from "node:fs"
import process from "node:process"
import pkg from "../package.json" with { type: "json" }

/** A target path of an `exports` entry and the condition that selects it. */
type Target = { condition: string; path: string }

/** The fields this check reads, typed loosely: any manifest shape is valid input. */
const manifest: { name?: unknown; exports?: unknown } = pkg

const root = new URL("../", import.meta.url)

/**
 * Collects the target paths of an `exports` value, walking nested conditions.
 *
 * @param entry - A path, an array of fallbacks, a conditions object, or `null`.
 * @param condition - The condition that selects `entry`.
 * @returns Each target with the condition that selects it.
 */
function collectTargets(entry: unknown, condition: string): Target[] {
    if (typeof entry === "string") {
        return [{ condition, path: entry }]
    }
    if (Array.isArray(entry)) {
        return entry.flatMap((item: unknown) => collectTargets(item, condition))
    }
    if (entry !== null && typeof entry === "object") {
        const conditions: [string, unknown][] = Object.entries(entry)
        return conditions.flatMap(([key, value]) => collectTargets(value, key))
    }
    return []
}

/**
 * Lists the subpaths of an `exports` field, expanding the shorthand forms
 * (a path, an array, or a conditions object) to the `"."` subpath.
 *
 * @param field - The `exports` field of `package.json`.
 * @returns The subpaths with their values.
 */
function listSubpaths(field: unknown): [string, unknown][] {
    if (
        field !== null &&
        typeof field === "object" &&
        !Array.isArray(field) &&
        Object.keys(field).every((key) => key.startsWith("."))
    ) {
        return Object.entries(field)
    }
    return [[".", field]]
}

const problems: string[] = []

if (typeof manifest.name !== "string" || manifest.exports === undefined) {
    problems.push("package.json needs a name and an exports field")
} else {
    for (const [subpath, entry] of listSubpaths(manifest.exports)) {
        if (subpath.includes("*")) {
            console.log(`${subpath}: subpath pattern skipped`)
            continue
        }
        const targets = collectTargets(entry, "default")
        const missing = targets.filter(
            ({ path }) => !existsSync(new URL(path, root)),
        )
        for (const { path } of missing) {
            problems.push(`${subpath}: ${path} is missing`)
        }
        const loadable = targets.some(({ condition }) => condition !== "types")
        if (missing.length === 0 && loadable) {
            const specifier = manifest.name + subpath.slice(1)
            try {
                await import(specifier)
            } catch (error) {
                const reason =
                    error instanceof Error ? error.message : String(error)
                problems.push(
                    `${subpath}: import("${specifier}") failed: ${reason}`,
                )
            }
        }
    }
}

if (problems.length > 0) {
    for (const problem of problems) {
        console.error(problem)
    }
    process.exitCode = 1
} else {
    console.log("exports OK")
}
