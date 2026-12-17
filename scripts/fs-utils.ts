/**
 * Cross-platform file-system commands for `package.json` scripts, in place
 * of POSIX `rm -rf` and `mkdir -p` or packages such as shx and rimraf.
 * Node.js runs it through type stripping:
 *
 *     node scripts/fs-utils.ts rm dist coverage
 *     node scripts/fs-utils.ts mkdir coverage
 *
 * `rm` removes files and directories recursively and ignores missing paths;
 * `mkdir` creates directories with their parents. Paths are relative to the
 * project root, whatever the working directory, and must stay inside it.
 * Globs are not expanded: name the directory, not `dist/*`.
 */

import { mkdirSync, rmSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const usage = "usage: node scripts/fs-utils.ts rm|mkdir <path>..."

const root = fileURLToPath(new URL("../", import.meta.url))

/**
 * Resolves a path against the project root.
 *
 * @param path - A path relative to the project root.
 * @returns The absolute path.
 * @throws When the path is the root itself or lies outside it.
 */
function insideRoot(path: string): string {
    const target = resolve(root, path)
    const fromRoot = relative(root, target)
    if (
        fromRoot === "" ||
        fromRoot === ".." ||
        fromRoot.startsWith(`..${sep}`) ||
        isAbsolute(fromRoot)
    ) {
        throw new Error(`${path}: not inside the project directory`)
    }
    return target
}

const [command, ...paths] = process.argv.slice(2)

try {
    if ((command !== "rm" && command !== "mkdir") || paths.length === 0) {
        throw new Error(usage)
    }
    // Check every path before changing anything.
    const targets = paths.map(insideRoot)
    for (const target of targets) {
        if (command === "rm") {
            rmSync(target, { recursive: true, force: true })
        } else {
            mkdirSync(target, { recursive: true })
        }
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
}
