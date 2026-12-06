import { deepEqual, ok } from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { suite, test } from "node:test"
import { parse } from "yaml"

type Step = { id?: string; run?: string; env?: Record<string, string> }

type Job = {
    needs?: string | string[]
    environment?: string | { name?: string }
    permissions?: Record<string, string>
    steps?: Step[]
}

/** Reads a workflow of .github/workflows. */
function readWorkflow(name: string): { jobs: Record<string, Job> } {
    const path = join(
        import.meta.dirname,
        "..",
        "..",
        ".github",
        "workflows",
        name,
    )
    return parse(readFileSync(path, "utf8")) as { jobs: Record<string, Job> }
}

/** The run: commands of a job, in order. */
function commands(job: Job | undefined): string[] {
    return (job?.steps ?? []).flatMap((step) =>
        step.run === undefined ? [] : [step.run],
    )
}

suite("publish.yml", () => {
    const { jobs } = readWorkflow("publish.yml")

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
        deepEqual(publishing.sort(), ["image", "publish"])
        deepEqual(
            publishing.filter((name) => !isGated(name)),
            [],
        )
    })

    test("the verify job runs the checks of tests.yml", () => {
        const verify = commands(jobs["verify"])
        const { jobs: tests } = readWorkflow("tests.yml")
        deepEqual(
            commands(tests["lint"]).filter((run) => !verify.includes(run)),
            [],
        )
        ok(verify.includes("npm run test:coverage"))
    })

    /**
     * Runs the step of the verify job that derives the release tags in a new
     * Git repository holding the given tags, and returns its outputs.
     */
    function releaseTags(
        tags: readonly string[],
        release: string,
    ): Record<string, string> {
        const script = jobs["verify"]?.steps?.find(
            (step) => step.id === "tags",
        )?.run
        ok(script, "the verify job has a step with the id tags")
        const dir = mkdtempSync(join(tmpdir(), "release-tags-"))
        try {
            const git = (...args: string[]) =>
                execFileSync("git", args, { cwd: dir, stdio: "ignore" })
            git("init", "-q")
            git(
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "release",
            )
            for (const tag of tags) {
                git("-c", "tag.gpgSign=false", "tag", tag)
            }
            const output = join(dir, "output")
            execFileSync("bash", ["-eo", "pipefail", "-c", script], {
                cwd: dir,
                env: {
                    ...process.env,
                    GITHUB_REF_NAME: release,
                    GITHUB_OUTPUT: output,
                },
                stdio: "ignore",
            })
            return Object.fromEntries(
                readFileSync(output, "utf8")
                    .trim()
                    .split("\n")
                    .map((line) => {
                        const at = line.indexOf("=")
                        return [line.slice(0, at), line.slice(at + 1)]
                    }),
            )
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    // The step is a bash script: Windows runners may resolve bash to WSL.
    const bash = { skip: process.platform === "win32" }

    test("the highest release takes every shared tag", bash, () => {
        deepEqual(releaseTags(["v0.9.4", "v1.0.0"], "v1.0.0"), {
            "npm-tag": "latest",
            "image-tags": "1.0.0 1.0 1 latest",
        })
    })

    test("versions compare as numbers, not text", bash, () => {
        deepEqual(releaseTags(["v1.9.0", "v1.10.0"], "v1.10.0"), {
            "npm-tag": "latest",
            "image-tags": "1.10.0 1.10 1 latest",
        })
    })

    test("an older release keeps the shared tags of a newer one", bash, () => {
        deepEqual(releaseTags(["v1.0.0", "v1.0.1"], "v1.0.0"), {
            "npm-tag": "latest-1",
            "image-tags": "1.0.0",
        })
    })

    test("a patch of an older minor takes only its minor", bash, () => {
        deepEqual(releaseTags(["v1.0.0", "v1.1.0", "v1.0.1"], "v1.0.1"), {
            "npm-tag": "latest-1",
            "image-tags": "1.0.1 1.0",
        })
    })

    test("a release of an older major takes its own major", bash, () => {
        deepEqual(releaseTags(["v0.9.4", "v1.0.0", "v0.9.5"], "v0.9.5"), {
            "npm-tag": "latest-0",
            "image-tags": "0.9.5 0.9 0",
        })
    })

    test("a prerelease takes no shared tag and the next dist-tag", bash, () => {
        deepEqual(releaseTags(["v1.0.0", "v1.1.0-rc.1"], "v1.1.0-rc.1"), {
            "npm-tag": "next",
            "image-tags": "1.1.0-rc.1",
        })
    })

    test("a prerelease tag does not count as a newer version", bash, () => {
        deepEqual(releaseTags(["v1.0.0", "v1.1.0-rc.1", "v1.0.1"], "v1.0.1"), {
            "npm-tag": "latest",
            "image-tags": "1.0.1 1.0 1 latest",
        })
    })

    test("the jobs use the tags of the verify job", () => {
        const output = (name: string) => `\${{ needs.verify.outputs.${name} }}`
        const publish = jobs["publish"]?.steps?.find((step) =>
            step.run?.startsWith("npm publish"),
        )
        ok(publish?.run?.includes('--tag "$NPM_TAG"'))
        deepEqual(publish?.env, { NPM_TAG: output("npm-tag") })
        const build = jobs["image"]?.steps?.find((step) => step.id === "build")
        deepEqual(build?.env, { TAGS: output("image-tags") })
    })
})
