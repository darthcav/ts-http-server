import { equal, match, ok, throws } from "node:assert/strict"
import type { Server } from "node:http"
import { createServer } from "node:http"
import { createServer as createNetServer } from "node:net"
import { after, before, suite, test } from "node:test"
import { getLogger, type LogRecord, reset } from "@logtape/logtape"
import {
    exportJWK,
    generateKeyPair,
    type JWTHeaderParameters,
    type JWTPayload,
    SignJWT,
    UnsecuredJWT,
} from "jose"
import { createOidcVerifier } from "../auth/oidc.ts"
import { captureLogs, messageOf, portOf, withNodeEnv } from "./helpers.ts"

const DISCOVERY = "/.well-known/openid-configuration"

// ---------------------------------------------------------------------------
// Mock OpenID Connect provider (discovery documents and JWKS) + key pair
// used across all tests in this suite
// ---------------------------------------------------------------------------

suite("createOidcVerifier", () => {
    const testRealm = "test-realm"
    // Set once the mock provider listens on the port the system picks.
    let mockBaseUrl: string
    let issuer: string
    // An http: issuer, which production refuses: nodeEnv is set.
    let options: { issuer: string; audience: string; nodeEnv: string }

    let privateKey!: CryptoKey
    let jwksServer!: Server
    /** The number of requests per path. */
    const requests = new Map<string, number>()
    /** Whether the key set of /flaky answers 500. */
    let flakyDown = false
    const records: LogRecord[] = []
    const logger = getLogger(["oidc-test"])

    before(async () => {
        const keyPair = await generateKeyPair("RS256")
        privateKey = keyPair.privateKey
        const publicJwk = await exportJWK(keyPair.publicKey)
        publicJwk.kid = "test-key-1"
        publicJwk.use = "sig"
        publicJwk.alg = "RS256"
        const jwksBody = JSON.stringify({ keys: [publicJwk] })

        /** A discovery document naming `issuerPath` and `jwksPath`. */
        const discovery = (issuerPath: string, jwksPath: string) => () =>
            JSON.stringify({
                issuer: `${mockBaseUrl}${issuerPath}`,
                jwks_uri: `${mockBaseUrl}${jwksPath}`,
            })
        /** The provider of the realm path, as Keycloak lays it out. */
        const realm = (path: string): [string, () => string | number][] => [
            [
                `${path}${DISCOVERY}`,
                discovery(path, `${path}/protocol/openid-connect/certs`),
            ],
            [`${path}/protocol/openid-connect/certs`, () => jwksBody],
        ]
        // A number answers with that status, a string with a 200 JSON body.
        const responses = new Map<string, () => string | number>([
            ...realm(`/realms/${testRealm}`),
            // Served only under the /auth context path.
            ...realm("/auth/realms/prefixed-realm"),
            [
                `/realms/broken-realm${DISCOVERY}`,
                discovery("/realms/broken-realm", "/broken-certs"),
            ],
            ["/broken-certs", () => 500],
            [`/flaky${DISCOVERY}`, discovery("/flaky", "/flaky-certs")],
            ["/flaky-certs", () => (flakyDown ? 500 : jwksBody)],
            [`/failing${DISCOVERY}`, () => 503],
            [`/other-issuer${DISCOVERY}`, discovery("/elsewhere", "/certs")],
            [
                `/no-jwks${DISCOVERY}`,
                () => JSON.stringify({ issuer: `${mockBaseUrl}/no-jwks` }),
            ],
            [
                `/ftp-jwks${DISCOVERY}`,
                () =>
                    JSON.stringify({
                        issuer: `${mockBaseUrl}/ftp-jwks`,
                        jwks_uri: "ftp://localhost/certs",
                    }),
            ],
            [
                `/https-jwks${DISCOVERY}`,
                () =>
                    JSON.stringify({
                        issuer: `${mockBaseUrl}/https-jwks`,
                        jwks_uri: `${mockBaseUrl.replace("http:", "https:")}/certs`,
                    }),
            ],
            [`/not-an-object${DISCOVERY}`, () => JSON.stringify("text")],
            // An issuer with a trailing slash, as Auth0's.
            [`/slash${DISCOVERY}`, discovery("/slash/", "/certs")],
            ["/certs", () => jwksBody],
        ])

        jwksServer = createServer((req, res) => {
            const path = req.url ?? ""
            requests.set(path, (requests.get(path) ?? 0) + 1)
            const body = responses.get(path)?.() ?? 404
            if (typeof body === "number") {
                res.writeHead(body)
                res.end()
            } else {
                res.writeHead(200, { "Content-Type": "application/json" })
                res.end(body)
            }
        })
        await new Promise<void>((resolve) => {
            jwksServer.listen(0, "localhost", resolve)
        })
        const port = portOf(jwksServer)
        mockBaseUrl = `http://localhost:${port}`
        issuer = `${mockBaseUrl}/realms/${testRealm}`
        options = { issuer, audience: "test-client", nodeEnv: "test" }
        await captureLogs(records, "debug")
    })

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            jwksServer.close((err) => (err ? reject(err) : resolve()))
        })
        await reset()
    })

    /** Returns the messages logged since the last call, with their level. */
    function takeLogs(): { level: string; message: string }[] {
        const logs = records.map((record) => ({
            level: record.level,
            message: messageOf(record),
        }))
        records.length = 0
        return logs
    }

    /**
     * Starts a server that closes every connection at once, so a fetch to it
     * fails, and returns its URL and a function that stops it. Unlike a
     * released port, which another test process can take, it stays failing.
     */
    async function brokenEndpoint(): Promise<{
        url: string
        stop: () => Promise<void>
    }> {
        const broken = createNetServer((socket) => socket.destroy())
        await new Promise<void>((resolve) => {
            broken.listen(0, "localhost", resolve)
        })
        const port = portOf(broken)
        return {
            url: `http://localhost:${port}`,
            stop: () =>
                new Promise<void>((resolve) => {
                    broken.close(() => resolve())
                }),
        }
    }

    /** Creates a valid access token signed with the test key. */
    function validToken(): Promise<string> {
        return tokenOf(issuer, { typ: "Bearer" })
    }

    /**
     * Creates a token of `tokenIssuer` for the test audience, valid for an
     * hour, with the given payload and extra header parameters.
     */
    async function tokenOf(
        tokenIssuer: string,
        payload: JWTPayload = {},
        header: Partial<JWTHeaderParameters> = {},
    ): Promise<string> {
        return new SignJWT(payload)
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", ...header })
            .setIssuer(tokenIssuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
    }

    /**
     * Verifies a token of `issuerPath` with a verifier for it, and returns
     * the result and what it logged.
     */
    async function verifyAt(issuerPath: string): Promise<{
        claims: unknown
        logs: { level: string; message: string }[]
    }> {
        const verify = createOidcVerifier({
            ...options,
            issuer: `${mockBaseUrl}${issuerPath}`,
            logger,
        })
        const token = await tokenOf(`${mockBaseUrl}${issuerPath}`)
        takeLogs()
        const claims = await verify(token)
        return { claims, logs: takeLogs() }
    }

    test("returns the payload of a valid signed JWT as its claims", async () => {
        const verify = createOidcVerifier(options)
        const claims = await verify(await validToken())
        equal(claims?.["typ"], "Bearer")
        equal(claims?.["aud"], options.audience)
        equal(claims?.["iss"], issuer)
    })

    test("returns undefined for a JWT with wrong issuer", async () => {
        const verify = createOidcVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer("https://wrong.example.com/realms/other")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for a JWT with wrong audience", async () => {
        const verify = createOidcVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience("some-other-client")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for a JWT with no audience", async () => {
        const verify = createOidcVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for an expired JWT", async () => {
        const verify = createOidcVerifier(options)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt(now - 120)
            .setExpirationTime(now - 60)
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("accepts a token expired within the 5 s clock tolerance", async () => {
        const verify = createOidcVerifier(options)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt(now - 60)
            .setExpirationTime(now - 2)
            .sign(privateKey)
        equal((await verify(token))?.["typ"], "Bearer")
    })

    test("returns undefined for a token expired beyond the clock tolerance", async () => {
        const verify = createOidcVerifier(options)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt(now - 60)
            .setExpirationTime(now - 10)
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for an HS256 token and logs it at debug", async () => {
        const verify = createOidcVerifier({ ...options, logger })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "HS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(new TextEncoder().encode("a shared secret of 32 bytes ...."))
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(logs[0]?.message ?? "", /^Bearer token rejected: .*alg/)
        ok(!logs[0]?.message.includes(token))
    })

    test("returns undefined for an unsecured (alg none) token", async () => {
        const verify = createOidcVerifier({ ...options, logger })
        const token = new UnsecuredJWT({ typ: "Bearer" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .encode()
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
    })

    test("returns undefined for a token signed with an unknown key and logs it at debug", async () => {
        const verify = createOidcVerifier({ ...options, logger })
        const other = await generateKeyPair("RS256")
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "unknown-key" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(other.privateKey)
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(
            logs[0]?.message ?? "",
            /^Bearer token rejected: JWKSNoMatchingKey/,
        )
    })

    test("logs a rejected claim at debug", async () => {
        const verify = createOidcVerifier({ ...options, logger })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience("some-other-client")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(logs[0]?.message ?? "", /^Bearer token rejected: .*"aud"/)
    })

    test("logs a token of another type at debug", async () => {
        const verify = createOidcVerifier({ ...options, logger })
        const id = await tokenOf(issuer, { typ: "ID" })
        const logout = await tokenOf(issuer, {}, { typ: "logout+jwt" })
        takeLogs()
        equal(await verify(id), undefined)
        equal(await verify(logout), undefined)
        const logs = takeLogs()
        equal(logs.length, 2)
        equal(logs[0]?.level, "debug")
        equal(
            logs[0]?.message,
            'Bearer token rejected: its typ claim is "ID", not "Bearer"',
        )
        equal(
            logs[1]?.message,
            'Bearer token rejected: its typ header is "logout+jwt", not at+jwt or JWT',
        )
    })

    test("accepts the access token types of other providers", async () => {
        const verify = createOidcVerifier(options)
        for (const [payload, header] of [
            // No typ claim, no typ header.
            [{}, {}],
            [{}, { typ: "JWT" }],
            [{}, { typ: "at+jwt" }],
            [{}, { typ: "application/AT+JWT" }],
        ] as const) {
            const claims = await verify(await tokenOf(issuer, payload, header))
            equal(claims?.["iss"], issuer, JSON.stringify(header))
        }
    })

    test("returns undefined and logs at warn when the JWKS endpoint answers an error", async () => {
        const verify = createOidcVerifier({
            ...options,
            issuer: `${mockBaseUrl}/realms/broken-realm`,
            logger,
        })
        const token = await tokenOf(`${mockBaseUrl}/realms/broken-realm`, {
            typ: "Bearer",
        })
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "warning")
        match(
            logs[0]?.message ?? "",
            /^Bearer token not verified against the keys of http:\/\/localhost:\d+\/realms\/broken-realm: JOSEError/,
        )
    })

    test("returns undefined and logs at warn when the JWKS endpoint is unreachable", async (t) => {
        const { url, stop } = await brokenEndpoint()
        t.after(stop)
        const unreachable = { ...options, issuer: `${url}/realms/${testRealm}` }
        const token = await tokenOf(`${url}/realms/${testRealm}`, {
            typ: "Bearer",
        })
        equal(await createOidcVerifier(unreachable)(token), undefined)
        takeLogs()
        const verify = createOidcVerifier({ ...unreachable, logger })
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "warning")
        match(logs[0]?.message ?? "", /: TypeError: fetch failed \(/)
    })

    test("returns undefined for an ID token of the same client", async () => {
        const verify = createOidcVerifier(options)
        const token = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for an access token without exp or iat", async () => {
        const verify = createOidcVerifier(options)
        const noExp = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .sign(privateKey)
        const noIat = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(noExp), undefined)
        equal(await verify(noIat), undefined)
    })

    test("returns undefined for a malformed token string", async () => {
        const verify = createOidcVerifier(options)
        equal(await verify("not-a-real-jwt"), undefined)
    })

    test("reads the discovery document under the path of the issuer (e.g. /auth)", async () => {
        const verify = createOidcVerifier({
            ...options,
            issuer: `${mockBaseUrl}/auth/realms/prefixed-realm`,
        })
        const token = await tokenOf(
            `${mockBaseUrl}/auth/realms/prefixed-realm`,
            { typ: "Bearer" },
        )
        equal((await verify(token))?.["typ"], "Bearer")
    })

    test("compares the issuer as given: a trailing slash is part of it", async () => {
        const { claims, logs } = await verifyAt("/slash/")
        equal(
            (claims as JWTPayload | undefined)?.["iss"],
            `${mockBaseUrl}/slash/`,
        )
        equal(logs.length, 0)
        // The same issuer without the slash is another one.
        const verify = createOidcVerifier({
            ...options,
            issuer: `${mockBaseUrl}/slash`,
        })
        equal(await verify(await tokenOf(`${mockBaseUrl}/slash/`)), undefined)
    })

    test("logs at warn when the discovery document cannot be read", async () => {
        const failing = await verifyAt("/failing")
        equal(failing.claims, undefined)
        equal(failing.logs.length, 1)
        equal(failing.logs[0]?.level, "warning")
        match(
            failing.logs[0]?.message ?? "",
            /^Bearer token not verified against the keys of http:\/\/localhost:\d+\/failing: Error: http:\/\/localhost:\d+\/failing\/\.well-known\/openid-configuration answered 503$/,
        )
    })

    test("logs at warn when the discovery document names another issuer", async () => {
        for (const [path, named] of [
            [
                "/other-issuer",
                /names another issuer: "http:\/\/localhost:\d+\/elsewhere"$/,
            ],
            ["/not-an-object", /names another issuer: none$/],
        ] as const) {
            const { claims, logs } = await verifyAt(path)
            equal(claims, undefined, path)
            equal(logs[0]?.level, "warning", path)
            match(logs[0]?.message ?? "", named, path)
        }
    })

    test("logs at warn when the discovery document has no usable jwks_uri", async () => {
        for (const [path, value] of [
            ["/no-jwks", "none"],
            ["/ftp-jwks", '"ftp://localhost/certs"'],
        ] as const) {
            const { claims, logs } = await verifyAt(path)
            equal(claims, undefined, path)
            equal(logs[0]?.level, "warning", path)
            ok(
                logs[0]?.message.endsWith(
                    `has no jwks_uri of the https: scheme or the issuer's: ${value}`,
                ),
                logs[0]?.message,
            )
        }
    })

    test("accepts an https: jwks_uri of an http: issuer", async () => {
        // The mock provider speaks no TLS: the key set request fails, after
        // the discovery document was accepted.
        const { claims, logs } = await verifyAt("/https-jwks")
        equal(claims, undefined)
        equal(logs[0]?.level, "warning")
        ok(!logs[0]?.message.includes("jwks_uri"), logs[0]?.message)
    })

    test("reads the discovery document once, and retries a failure after 10 s", async (t) => {
        const path = `/realms/${testRealm}${DISCOVERY}`
        const before = requests.get(path) ?? 0
        const verify = createOidcVerifier(options)
        const tokens = await Promise.all([validToken(), validToken()])
        await Promise.all(tokens.map(verify))
        await verify(await validToken())
        equal(requests.get(path), before + 1)

        t.mock.timers.enable({ apis: ["Date"], now: Date.now() })
        const failingPath = `/failing${DISCOVERY}`
        const failing = createOidcVerifier({
            ...options,
            issuer: `${mockBaseUrl}/failing`,
        })
        const token = await tokenOf(`${mockBaseUrl}/failing`)
        const failed = requests.get(failingPath) ?? 0
        equal(await failing(token), undefined)
        equal(await failing(token), undefined)
        equal(requests.get(failingPath), failed + 1)
        t.mock.timers.tick(9_999)
        equal(await failing(token), undefined)
        equal(requests.get(failingPath), failed + 1)
        t.mock.timers.tick(1)
        equal(await failing(token), undefined)
        equal(requests.get(failingPath), failed + 2)
    })

    test("asks a failing key set again only after 10 s", async (t) => {
        const brokenRealm = `${mockBaseUrl}/realms/broken-realm`
        const verify = createOidcVerifier({
            ...options,
            issuer: brokenRealm,
            logger,
        })
        const token = await tokenOf(brokenRealm, { typ: "Bearer" })
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() })
        const failed = requests.get("/broken-certs") ?? 0
        takeLogs()
        equal(await verify(token), undefined)
        equal(await verify(token), undefined)
        equal(requests.get("/broken-certs"), failed + 1)
        match(
            takeLogs()[1]?.message ?? "",
            /: Error: http:\/\/localhost:\d+\/broken-certs is not asked until \d{4}-\d{2}-\d{2}T[\d:.]+Z, after a failure$/,
        )
        t.mock.timers.tick(10_000)
        equal(await verify(token), undefined)
        equal(requests.get("/broken-certs"), failed + 2)
    })

    test("verifies with the cached keys while the key set fails", async (t) => {
        const flaky = `${mockBaseUrl}/flaky`
        const verify = createOidcVerifier({ ...options, issuer: flaky })
        const token = await tokenOf(flaky, { typ: "Bearer" })
        const unknownKey = await tokenOf(
            flaky,
            { typ: "Bearer" },
            { kid: "rotated-key" },
        )
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() })
        ok(await verify(token))
        flakyDown = true
        t.after(() => {
            flakyDown = false
        })
        // jose refetches the keys for an unknown key 30 s after a fetch.
        t.mock.timers.tick(30_000)
        const fetched = requests.get("/flaky-certs") ?? 0
        equal(await verify(unknownKey), undefined)
        equal(requests.get("/flaky-certs"), fetched + 1)
        ok(await verify(token))
        equal(await verify(unknownKey), undefined)
        equal(requests.get("/flaky-certs"), fetched + 1)
    })
})

suite("createOidcVerifier — issuer", () => {
    const audience = "c"

    test("rejects an issuer that is not an http: or https: URL", () => {
        for (const issuer of [
            "auth.example.com/realms/r",
            "ftp://example.com/realms/r",
        ]) {
            throws(
                () => createOidcVerifier({ issuer, audience }),
                new RegExp(
                    `^Error: The OIDC issuer is not an http: or https: URL: ${RegExp.escape(issuer)}$`,
                ),
                issuer,
            )
        }
    })

    test("rejects an issuer with a query or a fragment", () => {
        for (const issuer of [
            "https://auth.example.com/realms/r?x=1",
            "https://auth.example.com/realms/r#top",
            "https://auth.example.com/realms/r?",
        ]) {
            throws(
                () => createOidcVerifier({ issuer, audience }),
                new RegExp(
                    `^Error: The OIDC issuer must not contain a query or a fragment: ${RegExp.escape(issuer)}$`,
                ),
                issuer,
            )
        }
    })

    test("rejects an issuer with credentials without repeating them", () => {
        for (const issuer of [
            "https://user:secret@auth.example.com/realms/r",
            "https://user@auth.example.com/realms/r",
        ]) {
            throws(
                () => createOidcVerifier({ issuer, audience }),
                (error: unknown) =>
                    error instanceof Error &&
                    error.message ===
                        "The OIDC issuer must not contain credentials (user:password@)",
                issuer,
            )
        }
    })

    test("rejects an http: issuer in production only", async () => {
        const issuer = "http://auth.example.com/realms/r"
        const message =
            /^Error: The OIDC issuer must use https: with NODE_ENV=production, or the provider's signing keys are fetched without TLS: http:\/\/auth\.example\.com\/realms\/r$/
        throws(
            () =>
                createOidcVerifier({
                    issuer,
                    audience,
                    nodeEnv: "production",
                }),
            message,
        )
        // The scheme in any letter case.
        throws(
            () =>
                createOidcVerifier({
                    issuer: "HTTP://auth.example.com/realms/r",
                    audience,
                    nodeEnv: "production",
                }),
            /must use https:/,
        )
        createOidcVerifier({ issuer, audience, nodeEnv: "development" })
        createOidcVerifier({
            issuer: "https://auth.example.com/realms/r",
            audience,
            nodeEnv: "production",
        })
        // nodeEnv defaults to NODE_ENV.
        await withNodeEnv(" production ", () => {
            throws(() => createOidcVerifier({ issuer, audience }), message)
        })
        await withNodeEnv(undefined, () => {
            createOidcVerifier({ issuer, audience })
        })
    })
})
