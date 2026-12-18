import { deepEqual, equal, throws } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import { type AppConfig, readConfig } from "../config.ts"

suite("readConfig — TRUST_PROXY", () => {
    test("leaves trustProxy undefined when the variable is unset", () => {
        const config = readConfig({})
        equal(config.trustProxy, undefined)
    })

    test("leaves trustProxy undefined for an empty or whitespace-only value", () => {
        equal(readConfig({ TRUST_PROXY: "" }).trustProxy, undefined)
        equal(readConfig({ TRUST_PROXY: "   " }).trustProxy, undefined)
    })

    test("leaves trustProxy undefined for the literal `false`", () => {
        const config = readConfig({ TRUST_PROXY: "false" })
        equal(config.trustProxy, undefined)
    })

    test("enables proxy trust for the literal `true`", () => {
        equal(readConfig({ TRUST_PROXY: "true" }).trustProxy, true)
    })

    test("passes an IP/CIDR allowlist through verbatim", () => {
        equal(
            readConfig({ TRUST_PROXY: "127.0.0.1,10.0.0.0/8" }).trustProxy,
            "127.0.0.1,10.0.0.0/8",
        )
    })

    test("trims surrounding whitespace before parsing", () => {
        equal(readConfig({ TRUST_PROXY: "  true  " }).trustProxy, true)
        equal(
            readConfig({ TRUST_PROXY: " 127.0.0.1 " }).trustProxy,
            "127.0.0.1",
        )
    })

    test("normalizes the spaces around the entries of an allowlist", () => {
        equal(
            readConfig({ TRUST_PROXY: "127.0.0.1 , 10.0.0.0/8" }).trustProxy,
            "127.0.0.1,10.0.0.0/8",
        )
    })

    test("accepts IPv4 and IPv6 addresses and CIDR ranges", () => {
        for (const value of [
            "192.0.2.1",
            "0.0.0.0/1",
            "192.0.2.0/24",
            "192.0.2.1/32",
            "::1",
            "::/1",
            "2001:DB8::/32",
            "2001:db8::1/128",
            "2001:db8:0:0:0:0:0:0/32",
            "fe80::/10",
            "::ffff:192.0.2.0/120",
            "fc00::/7,10.0.0.0/8,172.16.0.0/12",
        ]) {
            const config = readConfig({ TRUST_PROXY: value })
            equal(config.trustProxy, value, value)
        }
    })

    test("throws for true or false in another letter case", () => {
        for (const value of ["True", "TRUE", "False", "FALSE"]) {
            throws(
                () => readConfig({ TRUST_PROXY: value }),
                new RegExp(
                    `^Error: TRUST_PROXY must be true, false, or a comma-separated list of IP addresses and CIDR ranges; "${value}" is none of them: ${value}$`,
                ),
                value,
            )
        }
    })

    test("throws for an entry that is not an IP address or a CIDR range", () => {
        for (const [value, invalid] of [
            ["not-an-ip", "not-an-ip"],
            ["10.0.0.1,", ""],
            ["10.0.0.1,,10.0.0.2", ""],
            ["10.0.0", "10.0.0"],
            ["256.0.0.1", "256.0.0.1"],
            ["010.0.0.1", "010.0.0.1"],
            ["0x7f.0.0.1", "0x7f.0.0.1"],
            ["fe80::1%eth0", "fe80::1%eth0"],
            ["loopback", "loopback"],
            ["10.0.0.0/255.0.0.0", "10.0.0.0/255.0.0.0"],
            ["10.0.0.0/33", "10.0.0.0/33"],
            ["0.0.0.0/0", "0.0.0.0/0"],
            ["::/0", "::/0"],
            ["::/129", "::/129"],
            ["10.0.0.0/08", "10.0.0.0/08"],
            ["10.0.0.0/", "10.0.0.0/"],
            ["10.0.0.0/8/8", "10.0.0.0/8/8"],
            ["10.0.0.0/+8", "10.0.0.0/+8"],
        ] as const) {
            throws(
                () => readConfig({ TRUST_PROXY: value }),
                new RegExp(
                    `; "${RegExp.escape(invalid)}" is none of them: ${RegExp.escape(value)}$`,
                ),
                value,
            )
        }
    })

    test("throws for a CIDR range whose host bits are not zero", () => {
        for (const value of [
            "10.0.0.1/8",
            "192.0.2.1/31",
            "2001:db8::1/64",
            "2001:db8:0:0:0:0:0:1/64",
            "::ffff:192.0.2.1/120",
        ]) {
            throws(
                () => readConfig({ TRUST_PROXY: value }),
                /is none of them/,
                value,
            )
        }
    })

    test("throws for a hop count, 0 included", () => {
        for (const value of ["0", "1", "42"]) {
            throws(
                () => readConfig({ TRUST_PROXY: value }),
                new RegExp(
                    `^Error: TRUST_PROXY must not be a hop count, which cannot validate the immediate peer; use true or an IP/CIDR allowlist: ${value}$`,
                ),
                value,
            )
        }
    })

    test("narrows trustProxy to true | string, never number or false", () => {
        type _TrustProxy = Assert<
            Equal<AppConfig["trustProxy"], true | string | undefined>
        >
        equal(readConfig({ TRUST_PROXY: "false" }).trustProxy, undefined)
    })

    test("types docs as possibly undefined", () => {
        type _Optional = Assert<
            Equal<Pick<AppConfig, "docs">, { docs?: boolean }>
        >
        equal(readConfig({}).docs, undefined)
    })
})

suite("readConfig — ENABLE_DOCS", () => {
    test("leaves docs undefined when unset, deferring to defaultPlugins", () => {
        equal(readConfig({}).docs, undefined)
    })

    test("maps `true` and `false` to the matching boolean", () => {
        equal(readConfig({ ENABLE_DOCS: "true" }).docs, true)
        equal(readConfig({ ENABLE_DOCS: "false" }).docs, false)
    })

    test("trims surrounding whitespace", () => {
        equal(readConfig({ ENABLE_DOCS: " true " }).docs, true)
        equal(readConfig({ ENABLE_DOCS: " false " }).docs, false)
    })

    test("leaves docs undefined without a warning for an empty value", () => {
        const config = readConfig({ ENABLE_DOCS: " " })
        equal(config.docs, undefined)
    })

    test("throws for true or false in another letter case, or another value", () => {
        for (const value of [
            "TRUE",
            "True",
            "FALSE",
            "False",
            "yes",
            "1",
            "on",
            "no",
        ]) {
            throws(
                () => readConfig({ ENABLE_DOCS: value }),
                new RegExp(
                    `^Error: ENABLE_DOCS must be true or false: ${value}$`,
                ),
                value,
            )
        }
    })
})

suite("readConfig — host and port", () => {
    test("defaults to localhost:8888", () => {
        const config = readConfig({})
        equal(config.host, "localhost")
        equal(config.port, 8888)
    })

    test("reads HOST and PORT", () => {
        const config = readConfig({
            HOST: "0.0.0.0",
            PORT: "3000",
        })
        equal(config.host, "0.0.0.0")
        equal(config.port, 3000)
    })

    test("defaults an empty or whitespace-only HOST to localhost", () => {
        equal(readConfig({ HOST: "" }).host, "localhost")
        equal(readConfig({ HOST: "   " }).host, "localhost")
    })

    test("trims HOST", () => {
        equal(readConfig({ HOST: " 0.0.0.0 " }).host, "0.0.0.0")
    })

    test("defaults an empty or whitespace-only port to 8888", () => {
        equal(readConfig({ PORT: "" }).port, 8888)
        equal(readConfig({ PORT: "  " }).port, 8888)
    })

    test("accepts integers from 1 to 65535", () => {
        for (const [value, port] of [
            ["1", 1],
            ["65535", 65_535],
            [" 3000 ", 3000],
        ] as const) {
            equal(readConfig({ PORT: value }).port, port)
        }
    })

    test("throws for a port that is not an integer from 1 to 65535", () => {
        for (const value of [
            "abc",
            "0",
            "-1",
            "8888.5",
            "65536",
            "70000",
            "0x1f",
            "1e3",
            "+80",
        ]) {
            throws(
                () => readConfig({ PORT: value }),
                new RegExp(
                    `^Error: PORT must be an integer from 1 to 65535: ${RegExp.escape(value)}$`,
                ),
                value,
            )
        }
    })

    test("throws for CONTAINER_EXPOSE_PORT, the name of PORT before 1.0.0", () => {
        for (const env of [
            { CONTAINER_EXPOSE_PORT: "9000" },
            { CONTAINER_EXPOSE_PORT: "8888", PORT: "8888" },
        ]) {
            throws(() => readConfig(env), {
                message:
                    "CONTAINER_EXPOSE_PORT is renamed PORT: set PORT instead",
            })
        }
        // Empty, as in an env file with the line left blank: no setting.
        equal(readConfig({ CONTAINER_EXPOSE_PORT: " " }).port, 8888)
    })
})

suite("readConfig — purity", () => {
    test("does not mutate the environment object it is given", () => {
        const env = { TRUST_PROXY: " 10.0.0.0/8 , ::1 ", HOST: " 0.0.0.0 " }
        readConfig(env)
        deepEqual(env, { TRUST_PROXY: " 10.0.0.0/8 , ::1 ", HOST: " 0.0.0.0 " })
    })
})

suite("readConfig — NODE_ENV", () => {
    test("reads NODE_ENV, trimmed", () => {
        equal(readConfig({ NODE_ENV: " production " }).nodeEnv, "production")
    })

    test("defaults to development when unset or empty", () => {
        equal(readConfig({}).nodeEnv, "development")
        equal(readConfig({ NODE_ENV: "  " }).nodeEnv, "development")
    })
})

suite("readConfig — OIDC_ISSUER, OIDC_AUDIENCE and AUTH_PATHS", () => {
    const issuer = "https://auth.example.com/realms/r"

    test("leaves auth undefined when the three are unset or empty", () => {
        equal(readConfig({}).auth, undefined)
        equal(
            readConfig({
                OIDC_ISSUER: " ",
                OIDC_AUDIENCE: "",
                AUTH_PATHS: " , ",
            }).auth,
            undefined,
        )
    })

    test("reads the three, trimmed, and splits AUTH_PATHS on commas", () => {
        deepEqual(
            readConfig({
                OIDC_ISSUER: ` ${issuer} `,
                OIDC_AUDIENCE: " api ",
                AUTH_PATHS: " /api/* , /health,, ",
            }).auth,
            { issuer, audience: "api", authPaths: ["/api/*", "/health"] },
        )
    })

    test("throws when only some of them are set, naming the missing ones", () => {
        for (const [env, missing] of [
            [{ OIDC_ISSUER: issuer }, "OIDC_AUDIENCE, AUTH_PATHS"],
            [{ OIDC_ISSUER: issuer, OIDC_AUDIENCE: "api" }, "AUTH_PATHS"],
            [
                { OIDC_ISSUER: issuer, OIDC_AUDIENCE: "api", AUTH_PATHS: "," },
                "AUTH_PATHS",
            ],
            [{ AUTH_PATHS: "/api/*" }, "OIDC_ISSUER, OIDC_AUDIENCE"],
            [{ OIDC_AUDIENCE: "api", AUTH_PATHS: "/api/*" }, "OIDC_ISSUER"],
        ] as const) {
            throws(
                () => readConfig(env),
                (error: unknown) =>
                    error instanceof Error &&
                    error.message ===
                        `OIDC_ISSUER, OIDC_AUDIENCE and AUTH_PATHS are set together or not at all; missing: ${missing}`,
                JSON.stringify(env),
            )
        }
    })
})
