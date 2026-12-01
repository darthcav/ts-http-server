import { deepEqual } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"
import { parse } from "yaml"

type Job = {
    needs?: string | string[]
    environment?: string | { name?: string }
    permissions?: Record<string, string>
}

suite("publish.yml", () => {
    const workflow = parse(
        readFileSync(
            join(
                import.meta.dirname,
                "..",
                "..",
                ".github",
                "workflows",
                "publish.yml",
            ),
            "utf8",
        ),
    ) as { jobs: Record<string, Job> }
    const { jobs } = workflow

    /** Whether the job runs in the npm environment, or after a job that does. */
    function isGated(name: string): boolean {
        const job = jobs[name]
        const environment =
            typeof job?.environment === "string"
                ? job.environment
                : job?.environment?.name
        if (environment === "npm") {
            return true
        }
        return [job?.needs ?? []].flat().some(isGated)
    }

    test("every job holding a publish credential waits for the npm approval", () => {
        const publishing = Object.entries(jobs)
            .filter(
                ([, job]) =>
                    job.permissions?.["id-token"] === "write" ||
                    job.permissions?.["packages"] === "write",
            )
            .map(([name]) => name)
        deepEqual(publishing.sort(), ["docker", "publish"])
        deepEqual(
            publishing.filter((name) => !isGated(name)),
            [],
        )
    })
})
