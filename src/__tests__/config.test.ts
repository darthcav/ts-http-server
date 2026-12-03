import { deepEqual, equal, match, ok, throws } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import { type AppConfig, readConfig } from "../config.ts"
import type { KeycloakAuthConfig } from "../types.ts"

suite("readConfig — TRUST_PROXY", () => {
    test("leaves trustProxy undefined when the variable is unset", () => {
        const config = readConfig({})
        equal(config.trustProxy, undefined)
        deepEqual(config.warnings, [])
    })

    test("leaves trustProxy undefined for an empty or whitespace-only value", () => {
        equal(readConfig({ TRUST_PROXY: "" }).trustProxy, undefined)
        equal(readConfig({ TRUST_PROXY: "   " }).trustProxy, undefined)
    })

    test("leaves trustProxy undefined for the literal `false`", () => {
        const config = readConfig({ TRUST_PROXY: "false" })
        equal(config.trustProxy, undefined)
        deepEqual(config.warnings, [])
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
            deepEqual(config.warnings, [])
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

    test("types the optional fields as possibly undefined", () => {
        type _Optional = Assert<
            Equal<
                Pick<
                    AppConfig,
                    "authPaths" | "keycloakAuth" | "authRealm" | "docs"
                >,
                {
                    authPaths?: readonly string[]
                    keycloakAuth?: KeycloakAuthConfig
                    authRealm?: string
                    docs?: boolean
                }
            >
        >
        const addWarning = (config: AppConfig) => {
            // @ts-expect-error the warnings are readonly
            config.warnings.push("extra")
        }
        equal(typeof addWarning, "function")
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
        deepEqual(config.warnings, [])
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

suite("readConfig — API_AUTH_PATHS", () => {
    test("leaves authPaths undefined when unset", () => {
        equal(readConfig({}).authPaths, undefined)
    })

    test("splits, trims, and drops empty entries", () => {
        deepEqual(
            readConfig({ API_AUTH_PATHS: " /api/** , /admin/** " }).authPaths,
            ["/api/**", "/admin/**"],
        )
    })

    test("leaves authPaths undefined when every entry is empty", () => {
        equal(readConfig({ API_AUTH_PATHS: " , , " }).authPaths, undefined)
    })

    test("keeps the commas of brace lists inside their glob", () => {
        deepEqual(
            readConfig({
                API_AUTH_PATHS: "/{api/,health}, /{a,b{c,d}}/**,**/admin",
            }).authPaths,
            ["/{api/,health}", "/{a,b{c,d}}/**", "**/admin"],
        )
    })

    test("warns when no complete Keycloak configuration verifies the tokens", () => {
        const config = readConfig({ API_AUTH_PATHS: "/api/**" })
        deepEqual(config.warnings, [
            "API_AUTH_PATHS is set without a complete Keycloak configuration, so every protected route answers 401",
        ])
    })

    test("does not warn with a complete Keycloak configuration", () => {
        const config = readConfig({
            API_AUTH_PATHS: "/api/**",
            KEYCLOAK_URL: "https://auth.example.com",
            KEYCLOAK_REALM: "myrealm",
            KEYCLOAK_CLIENT_ID: "myclient",
        })
        deepEqual(config.warnings, [])
    })

    test("does not warn when every entry is empty", () => {
        deepEqual(readConfig({ API_AUTH_PATHS: " , " }).warnings, [])
    })

    test("throws on an entry that can never match a route", () => {
        for (const glob of ["api/**", "/{api/", "/api}/{x", "health}"]) {
            throws(
                () => readConfig({ API_AUTH_PATHS: `/ok/**,${glob}` }),
                new RegExp(`not a route glob.*: ${RegExp.escape(glob)}$`),
            )
        }
    })
})

suite("readConfig — Keycloak", () => {
    const full = {
        KEYCLOAK_URL: "https://auth.example.com",
        KEYCLOAK_REALM: "myrealm",
        KEYCLOAK_CLIENT_ID: "myclient",
    }

    test("builds the config only when all three variables are present", () => {
        const config = readConfig(full)
        deepEqual(config.keycloakAuth, {
            url: "https://auth.example.com",
            realm: "myrealm",
            clientId: "myclient",
        })
        deepEqual(config.warnings, [])
    })

    test("leaves keycloakAuth undefined and warns when any variable is missing", () => {
        for (const key of Object.keys(full)) {
            const config = readConfig({ ...full, [key]: " " })
            equal(config.keycloakAuth, undefined)
            deepEqual(config.warnings, [
                `The Keycloak configuration is incomplete, so bearer tokens are not verified. Missing: ${key}`,
            ])
        }
    })

    test("names every missing variable", () => {
        match(
            String(readConfig({ KEYCLOAK_CLIENT_ID: "c" }).warnings[0]),
            /Missing: KEYCLOAK_URL, KEYCLOAK_REALM$/,
        )
    })

    test("throws when KEYCLOAK_URL is not an http: or https: URL", () => {
        for (const url of [
            "auth.example.com",
            "not a url",
            "ftp://auth.example.com",
            "file:///etc/passwd",
        ]) {
            throws(
                () => readConfig({ ...full, KEYCLOAK_URL: url }),
                new RegExp(
                    `^Error: KEYCLOAK_URL is not an http: or https: URL: ${RegExp.escape(url)}$`,
                ),
                url,
            )
        }
    })

    test("throws when KEYCLOAK_URL has a query or a fragment", () => {
        for (const url of [
            "https://auth.example.com?x=1",
            "https://auth.example.com/auth#top",
        ]) {
            throws(
                () => readConfig({ ...full, KEYCLOAK_URL: url }),
                new RegExp(
                    `^Error: KEYCLOAK_URL must not contain a query or a fragment: ${RegExp.escape(url)}$`,
                ),
                url,
            )
        }
    })

    test("throws when KEYCLOAK_URL has credentials, without repeating them", () => {
        throws(
            () =>
                readConfig({
                    ...full,
                    KEYCLOAK_URL: "https://user:secret@auth.example.com",
                }),
            (error: unknown) =>
                error instanceof Error &&
                error.message ===
                    "KEYCLOAK_URL must not contain credentials (user:password@)",
        )
    })

    test("throws when KEYCLOAK_REALM would change the URL structure", () => {
        for (const realm of [
            "a/b",
            "a\\b",
            "a?b",
            "a#b",
            "../master",
            ".",
            "..",
        ]) {
            throws(
                () => readConfig({ ...full, KEYCLOAK_REALM: realm }),
                /^Error: KEYCLOAK_REALM must not be "\." or "\.\.", or contain/,
                realm,
            )
        }
    })

    test("rejects an http: KEYCLOAK_URL in production only", () => {
        const http = { ...full, KEYCLOAK_URL: "http://auth.example.com" }
        for (const env of [http, { ...http, NODE_ENV: "development" }]) {
            const config = readConfig(env)
            equal(config.keycloakAuth?.url, "http://auth.example.com")
            deepEqual(config.warnings, [])
        }
        deepEqual(readConfig({ ...full, NODE_ENV: "production" }).warnings, [])
        // The same trimmed NODE_ENV as AppConfig.nodeEnv; the scheme in any
        // case; and without the other Keycloak variables too.
        for (const env of [
            { ...http, NODE_ENV: "production" },
            { ...http, NODE_ENV: " production " },
            {
                ...full,
                KEYCLOAK_URL: "HTTP://auth.example.com",
                NODE_ENV: "production",
            },
            { KEYCLOAK_URL: "http://auth.example.com", NODE_ENV: "production" },
        ]) {
            throws(
                () => readConfig(env),
                /^Error: KEYCLOAK_URL must use https: with NODE_ENV=production, or the realm's signing keys are fetched without TLS: /,
                JSON.stringify(env),
            )
        }
    })

    test("trims surrounding whitespace on each value", () => {
        deepEqual(
            readConfig({
                KEYCLOAK_URL: "  https://auth.example.com  ",
                KEYCLOAK_REALM: " myrealm ",
                KEYCLOAK_CLIENT_ID: " myclient ",
            }).keycloakAuth,
            {
                url: "https://auth.example.com",
                realm: "myrealm",
                clientId: "myclient",
            },
        )
    })

    test("sets authRealm from KEYCLOAK_REALM alone, without the other variables", () => {
        const config = readConfig({ KEYCLOAK_REALM: "myrealm" })
        equal(config.authRealm, "myrealm")
        equal(config.keycloakAuth, undefined)
        equal(config.warnings.length, 1)
    })

    test("leaves authRealm undefined when KEYCLOAK_REALM is unset", () => {
        equal(readConfig({}).authRealm, undefined)
    })
})

suite("readConfig — host and port", () => {
    test("defaults to localhost:8888", () => {
        const config = readConfig({})
        equal(config.host, "localhost")
        equal(config.port, 8888)
    })

    test("reads HOST and CONTAINER_EXPOSE_PORT", () => {
        const config = readConfig({
            HOST: "0.0.0.0",
            CONTAINER_EXPOSE_PORT: "3000",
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
        equal(readConfig({ CONTAINER_EXPOSE_PORT: "" }).port, 8888)
        equal(readConfig({ CONTAINER_EXPOSE_PORT: "  " }).port, 8888)
    })

    test("accepts integers from 1 to 65535", () => {
        for (const [value, port] of [
            ["1", 1],
            ["65535", 65_535],
            [" 3000 ", 3000],
        ] as const) {
            equal(readConfig({ CONTAINER_EXPOSE_PORT: value }).port, port)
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
                () => readConfig({ CONTAINER_EXPOSE_PORT: value }),
                new RegExp(
                    `^Error: CONTAINER_EXPOSE_PORT must be an integer from 1 to 65535: ${RegExp.escape(value)}$`,
                ),
                value,
            )
        }
    })
})

suite("readConfig — purity", () => {
    test("does not mutate the environment object it is given", () => {
        const env = { TRUST_PROXY: " 10.0.0.0/8 , ::1 ", HOST: " 0.0.0.0 " }
        readConfig(env)
        deepEqual(env, { TRUST_PROXY: " 10.0.0.0/8 , ::1 ", HOST: " 0.0.0.0 " })
    })

    test("returns a fresh warnings array per call", () => {
        const first = readConfig({ KEYCLOAK_REALM: "first" })
        const second = readConfig({ KEYCLOAK_REALM: "second" })
        ok(first.warnings !== second.warnings)
        equal(first.warnings.length, 1)
        equal(second.warnings.length, 1)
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
