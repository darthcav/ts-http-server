import { deepEqual, ok } from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { suite, test } from "node:test"
import { parse } from "yaml"

type Step = {
    id?: string
    name?: string
    uses?: string
    run?: string
    env?: Record<string, string>
    with?: Record<string, unknown>
}

type Job = {
    needs?: string | string[]
    if?: string
    strategy?: { matrix?: Record<string, unknown> }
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

/**
 * Runs a bash step in the given directory with GITHUB_OUTPUT set, and returns
 * its exit status and the outputs it wrote.
 */
function runStep(
    script: string,
    cwd: string,
    env: Record<string, string>,
): { status: number | null; outputs: Record<string, string> } {
    const output = join(cwd, "github-output")
    writeFileSync(output, "")
    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
        cwd,
        env: { ...process.env, ...env, GITHUB_OUTPUT: output },
        stdio: "ignore",
    })
    const outputs = Object.fromEntries(
        readFileSync(output, "utf8")
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => {
                const at = line.indexOf("=")
                return [line.slice(0, at), line.slice(at + 1)]
            }),
    )
    return { status, outputs }
}

/** A GitHub Actions expression, as a workflow writes it. */
function expression(text: string): string {
    return `\${{ ${text} }}`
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

    test("every job holding a write credential waits for the npm approval", () => {
        const publishing = Object.entries(jobs)
            .filter(
                ([, job]) =>
                    job.permissions?.["id-token"] === "write" ||
                    job.permissions?.["packages"] === "write" ||
                    job.permissions?.["contents"] === "write",
            )
            .map(([name]) => name)
        deepEqual(publishing.sort(), ["image", "publish", "release"])
        deepEqual(
            publishing.filter((name) => !isGated(name)),
            [],
        )
    })

    test("the verify job runs the checks of tests.yml", () => {
        const verify = commands(jobs["verify"])
        const { jobs: tests } = readWorkflow("tests.yml")
        deepEqual(
            commands(tests["checks"]).filter((run) => !verify.includes(run)),
            [],
        )
        ok(verify.includes("npm run test:coverage"))
    })

    // The steps are bash scripts: Windows runners may resolve bash to WSL.
    const bash = { skip: process.platform === "win32" }

    /**
     * Runs the changelog step of the verify job for the given tag against a
     * CHANGELOG.md with the given text, and returns its exit status.
     */
    function checkChangelog(changelog: string, release: string): number | null {
        const script = jobs["verify"]?.steps?.find(
            (step) => step.id === "changelog",
        )?.run
        ok(script, "the verify job has a step with the id changelog")
        const dir = mkdtempSync(join(tmpdir(), "release-changelog-"))
        try {
            writeFileSync(join(dir, "CHANGELOG.md"), changelog)
            return runStep(script, dir, { GITHUB_REF_NAME: release }).status
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    test("a release needs a dated section in CHANGELOG.md", bash, () => {
        const changelog = (heading: string) =>
            `# Changelog\n\n## [Unreleased]\n\n${heading}\n\n- Entry\n\n## [0.9.4] - 2026-11-12\n`
        deepEqual(
            checkChangelog(changelog("## [1.0.0] - 2026-12-10"), "v1.0.0"),
            0,
        )
        for (const heading of [
            "## [1.0.0] - Unreleased",
            "## [1.0.0]",
            "## [1x0x0] - 2026-12-10",
            "## [1.0.0-rc.1] - 2026-12-10",
            "## [11.0.0] - 2026-12-10",
        ]) {
            ok(checkChangelog(changelog(heading), "v1.0.0") !== 0, heading)
        }
        ok(checkChangelog(changelog("## [0.9.5] - 2026-12-10"), "v1.0.0") !== 0)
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
            const { status, outputs } = runStep(script, dir, {
                GITHUB_REF_NAME: release,
            })
            deepEqual(status, 0)
            return outputs
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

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

    /**
     * Runs the push step of the image job with a podman that pushes each tag
     * with the given digest, and returns its exit status and outputs.
     */
    function pushImage(digests: Record<string, string>): {
        status: number | null
        outputs: Record<string, string>
    } {
        const script = jobs["image"]?.steps?.find(
            (step) => step.id === "push",
        )?.run
        ok(script, "the image job has a step with the id push")
        const dir = mkdtempSync(join(tmpdir(), "image-push-"))
        try {
            const bin = join(dir, "bin")
            mkdirSync(bin)
            const podman = join(bin, "podman")
            // podman push --digestfile FILE IMAGE:TAG writes DIGEST_<TAG>.
            writeFileSync(
                podman,
                [
                    "#!/usr/bin/env bash",
                    'if [[ "$1" == push ]]; then',
                    '    IFS=: read -r _ tag <<< "$4"',
                    '    printf "%s" "$(printenv "DIGEST_$(tr . _ <<< "$tag")")" > "$3"',
                    "fi",
                    "",
                ].join("\n"),
            )
            chmodSync(podman, 0o755)
            return runStep(script, dir, {
                ...Object.fromEntries(
                    Object.entries(digests).map(([tag, digest]) => [
                        `DIGEST_${tag.replaceAll(".", "_")}`,
                        digest,
                    ]),
                ),
                PATH: `${bin}:${process.env["PATH"] ?? ""}`,
                HOME: dir,
                RUNNER_TEMP: dir,
                IMAGE: "ghcr.io/owner/repo",
                TAGS: Object.keys(digests).join(" "),
                REGISTRY_TOKEN: "token",
                GITHUB_ACTOR: "actor",
            })
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    test("the image is attested with the digest of its tags", bash, () => {
        deepEqual(
            pushImage({
                "1.0.0": "sha256:a",
                "1.0": "sha256:a",
                "1": "sha256:a",
                latest: "sha256:a",
            }),
            { status: 0, outputs: { digest: "sha256:a" } },
        )
    })

    test("a tag pushed with another digest fails the job", bash, () => {
        const { status, outputs } = pushImage({
            "1.0.0": "sha256:a",
            "1.0": "sha256:b",
            latest: "sha256:a",
        })
        ok(status !== 0)
        deepEqual(outputs, {})
    })

    test("the image job attests the SBOM of the image it pushed", () => {
        const steps = jobs["image"]?.steps ?? []
        const sbom = steps.find(
            (step) => step.name === "Generate the SBOM with Syft",
        )
        ok(sbom)
        ok(sbom.env?.["SYFT"]?.match(/@sha256:[0-9a-f]{64}$/))
        ok(sbom.run?.includes("spdx-json=/work/sbom.spdx.json"))
        const attest = steps.find((step) => step.uses === "actions/attest@v4")
        deepEqual(attest?.with, {
            "subject-name": expression("steps.build.outputs.image"),
            "subject-digest": expression("steps.push.outputs.digest"),
            "sbom-path": `${expression("runner.temp")}/sbom.spdx.json`,
            "push-to-registry": true,
        })
    })

    test("the jobs use the tags of the verify job", () => {
        const output = (name: string) =>
            expression(`needs.verify.outputs.${name}`)
        const publish = jobs["publish"]?.steps?.find((step) =>
            step.run?.startsWith("npm publish"),
        )
        ok(publish?.run?.includes('--tag "$NPM_TAG"'))
        deepEqual(publish?.env, { NPM_TAG: output("npm-tag") })
        const build = jobs["image"]?.steps?.find((step) => step.id === "build")
        deepEqual(build?.env, { TAGS: output("image-tags") })
        const release = jobs["release"]?.steps?.find(
            (step) => step.id === "release",
        )
        deepEqual(release?.env?.["NPM_TAG"], output("npm-tag"))
    })

    test("the GitHub release waits for the image", () => {
        deepEqual(jobs["release"]?.needs, ["verify", "image"])
    })

    /**
     * Runs the notes step of the release job for the given tag against a
     * CHANGELOG.md with the given text, and returns its exit status and the
     * notes it wrote.
     */
    function releaseNotes(
        changelog: string,
        release: string,
    ): { status: number | null; notes: string } {
        const script = jobs["release"]?.steps?.find(
            (step) => step.id === "notes",
        )?.run
        ok(script, "the release job has a step with the id notes")
        const dir = mkdtempSync(join(tmpdir(), "release-notes-"))
        try {
            writeFileSync(join(dir, "CHANGELOG.md"), changelog)
            const { status } = runStep(script, dir, {
                GITHUB_REF_NAME: release,
                RUNNER_TEMP: dir,
            })
            return {
                status,
                notes: readFileSync(join(dir, "notes.md"), "utf8"),
            }
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    test("the release notes are the section of the version", bash, () => {
        const changelog = [
            "# Changelog",
            "",
            "## [Unreleased]",
            "",
            "- Unreleased entry",
            "",
            "## [1.0.0-rc.1] - 2026-12-01",
            "",
            "- Prerelease entry",
            "",
            "## [1.0.0] - 2026-12-18",
            "",
            "",
            "The first stable release.",
            "",
            "### Added",
            "",
            "- Entry",
            "",
            "",
            "## [0.9.4] - 2026-11-12",
            "",
            "- Older entry",
            "",
        ].join("\n")
        deepEqual(releaseNotes(changelog, "v1.0.0"), {
            status: 0,
            notes: "The first stable release.\n\n### Added\n\n- Entry\n",
        })
        deepEqual(releaseNotes(changelog, "v0.9.4"), {
            status: 0,
            notes: "- Older entry\n",
        })
    })

    test("a release without notes fails the job", bash, () => {
        const changelog =
            "# Changelog\n\n## [1.0.0] - 2026-12-18\n\n## [0.9.4] - 2026-11-12\n\n- Entry\n"
        ok(releaseNotes(changelog, "v1.0.0").status !== 0)
        ok(releaseNotes(changelog, "v1.0.1").status !== 0)
    })

    /**
     * Runs the release step of the release job with a gh that logs its
     * arguments (and finds a release only when `exists` is set), and returns
     * its exit status and the gh release create arguments, one per line.
     */
    function createRelease(
        npmTag: string,
        exists = false,
    ): { status: number | null; created: string[] } {
        const script = jobs["release"]?.steps?.find(
            (step) => step.id === "release",
        )?.run
        ok(script, "the release job has a step with the id release")
        const dir = mkdtempSync(join(tmpdir(), "release-create-"))
        try {
            const bin = join(dir, "bin")
            mkdirSync(bin)
            const gh = join(bin, "gh")
            const log = join(dir, "gh.log")
            writeFileSync(
                gh,
                [
                    "#!/usr/bin/env bash",
                    'if [[ "$2" == view ]]; then',
                    '    [[ -n "$EXISTS" ]]',
                    "    exit",
                    "fi",
                    'printf "%s\\n" "$@" > "$GH_LOG"',
                    "",
                ].join("\n"),
            )
            chmodSync(gh, 0o755)
            writeFileSync(log, "")
            const { status } = runStep(script, dir, {
                PATH: `${bin}:${process.env["PATH"] ?? ""}`,
                GH_LOG: log,
                EXISTS: exists ? "1" : "",
                RUNNER_TEMP: dir,
                GITHUB_REF_NAME: "v1.0.0",
                NPM_TAG: npmTag,
            })
            const created = readFileSync(log, "utf8")
                .split("\n")
                .filter((line) => line !== "")
                .map((line) => line.replace(dir, "<temp>"))
            return { status, created }
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    test("the GitHub release follows the npm dist-tag", bash, () => {
        const create = (...flags: string[]) => [
            "release",
            "create",
            "v1.0.0",
            "--verify-tag",
            "--title",
            "v1.0.0",
            "--notes-file",
            "<temp>/notes.md",
            ...flags,
        ]
        deepEqual(createRelease("latest"), {
            status: 0,
            created: create("--latest"),
        })
        deepEqual(createRelease("latest-1"), {
            status: 0,
            created: create("--latest=false"),
        })
        deepEqual(createRelease("next"), {
            status: 0,
            created: create("--latest=false", "--prerelease"),
        })
    })

    test("an existing GitHub release is left unchanged", bash, () => {
        deepEqual(createRelease("latest", true), { status: 0, created: [] })
    })
})

suite("tests.yml", () => {
    const { jobs } = readWorkflow("tests.yml")

    test("the image job runs the health command of the README", () => {
        const readme = readFileSync(
            join(import.meta.dirname, "..", "..", "README.md"),
            "utf8",
        )
        const quoted = /--health-cmd "((?:[^"\\]|\\.)*)"/.exec(readme)?.[1]
        ok(quoted, "the README shows a --health-cmd")
        const start = jobs["image"]?.steps?.find((step) =>
            step.run?.includes("--health-cmd"),
        )
        deepEqual(start?.env, {
            HEALTH_CMD: quoted.replaceAll(/\\(.)/g, "$1"),
        })
    })

    test("the image job builds the image with Podman and Docker", () => {
        deepEqual(jobs["image"]?.strategy?.matrix?.["engine"], [
            "podman",
            "docker",
        ])
    })

    test("only the dev-image job publishes, after every other job, on a push to dev", () => {
        const publishing = Object.entries(jobs)
            .filter(
                ([, job]) =>
                    job.permissions?.["id-token"] === "write" ||
                    job.permissions?.["packages"] === "write",
            )
            .map(([name]) => name)
        deepEqual(publishing, ["dev-image"])
        const devImage = jobs["dev-image"]
        deepEqual(
            devImage?.if,
            "github.event_name == 'push' && github.ref == 'refs/heads/dev'",
        )
        deepEqual(
            [devImage?.needs ?? []].flat().sort(),
            Object.keys(jobs)
                .filter((name) => name !== "dev-image")
                .sort(),
        )
    })

    test("the dev-image job pushes the dev tag only", () => {
        const runs = commands(jobs["dev-image"]).join("\n")
        ok(runs.includes('--tag "$IMAGE:dev"'))
        deepEqual(
            [...runs.matchAll(/podman push (.+)$/gm)].map((match) => match[1]),
            ['"$IMAGE:dev"'],
        )
    })
})
