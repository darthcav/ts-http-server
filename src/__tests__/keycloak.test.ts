import { equal, match, ok, throws } from "node:assert/strict"
import type { Server } from "node:http"
import { createServer } from "node:http"
import { createServer as createNetServer } from "node:net"
import { after, before, suite, test } from "node:test"
import { getLogger, type LogRecord, reset } from "@logtape/logtape"
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from "jose"
import { createKeycloakVerifier } from "../auth/keycloak.ts"
import { captureLogs, messageOf, portOf, withNodeEnv } from "./helpers.ts"

// ---------------------------------------------------------------------------
// Mock JWKS server + key pair used across all tests in this suite
// ---------------------------------------------------------------------------

suite("createKeycloakVerifier", () => {
    const testRealm = "test-realm"
    const prefixedRealm = "prefixed-realm"
    const brokenRealm = "broken-realm"
    // Set once the mock JWKS server listens on the port the system picks.
    let mockBaseUrl: string
    let issuer: string
    // An http: issuer, which production refuses: nodeEnv is set.
    let options: { issuer: string; audience: string; nodeEnv: string }

    let privateKey!: CryptoKey
    let jwksServer!: Server
    const records: LogRecord[] = []
    const logger = getLogger(["keycloak-test"])

    before(async () => {
        const keyPair = await generateKeyPair("RS256")
        privateKey = keyPair.privateKey
        const publicJwk = await exportJWK(keyPair.publicKey)
        publicJwk.kid = "test-key-1"
        publicJwk.use = "sig"
        publicJwk.alg = "RS256"

        const jwksBody = JSON.stringify({ keys: [publicJwk] })
        // The prefixed realm is served only under the /auth context path, so
        // a JWKS URL that drops the path of the server URL gets a 404.
        const certsPaths = new Set([
            `/realms/${testRealm}/protocol/openid-connect/certs`,
            `/auth/realms/${prefixedRealm}/protocol/openid-connect/certs`,
        ])

        jwksServer = createServer((_req, res) => {
            if (
                _req.url ===
                `/realms/${brokenRealm}/protocol/openid-connect/certs`
            ) {
                res.writeHead(500)
                res.end()
            } else if (certsPaths.has(_req.url ?? "")) {
                res.writeHead(200, { "Content-Type": "application/json" })
                res.end(jwksBody)
            } else {
                res.writeHead(404)
                res.end()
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
    async function validToken(): Promise<string> {
        return new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
    }

    test("returns the payload of a valid signed JWT as its claims", async () => {
        const verify = createKeycloakVerifier(options)
        const claims = await verify(await validToken())
        equal(claims?.["typ"], "Bearer")
        equal(claims?.["aud"], options.audience)
        equal(claims?.["iss"], issuer)
    })

    test("returns undefined for a JWT with wrong issuer", async () => {
        const verify = createKeycloakVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer("https://wrong.example.com/realms/other")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for a JWT with wrong audience", async () => {
        const verify = createKeycloakVerifier(options)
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
        const verify = createKeycloakVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for an expired JWT", async () => {
        const verify = createKeycloakVerifier(options)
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
        const verify = createKeycloakVerifier(options)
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
        const verify = createKeycloakVerifier(options)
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
        const verify = createKeycloakVerifier({ ...options, logger })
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
        const verify = createKeycloakVerifier({ ...options, logger })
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
        const verify = createKeycloakVerifier({ ...options, logger })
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
        const verify = createKeycloakVerifier({ ...options, logger })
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
        const verify = createKeycloakVerifier({ ...options, logger })
        const id = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        const untyped = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(id), undefined)
        equal(await verify(untyped), undefined)
        const logs = takeLogs()
        equal(logs.length, 2)
        equal(logs[0]?.level, "debug")
        equal(
            logs[0]?.message,
            'Bearer token rejected: its typ claim is "ID", not "Bearer"',
        )
        equal(
            logs[1]?.message,
            'Bearer token rejected: its typ claim is missing, not "Bearer"',
        )
    })

    test("returns undefined and logs at warn when the JWKS endpoint answers an error", async () => {
        const verify = createKeycloakVerifier({
            ...options,
            issuer: `${mockBaseUrl}/realms/${brokenRealm}`,
            logger,
        })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${mockBaseUrl}/realms/${brokenRealm}`)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "warning")
        match(
            logs[0]?.message ?? "",
            /^Bearer token not verified against the Keycloak keys of http:\/\/localhost:\d+\/realms\/broken-realm: JOSEError/,
        )
    })

    test("returns undefined and logs at warn when the JWKS endpoint is unreachable", async (t) => {
        const { url, stop } = await brokenEndpoint()
        t.after(stop)
        const unreachable = { ...options, issuer: `${url}/realms/${testRealm}` }
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${url}/realms/${testRealm}`)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await createKeycloakVerifier(unreachable)(token), undefined)
        takeLogs()
        const verify = createKeycloakVerifier({ ...unreachable, logger })
        equal(await verify(token), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "warning")
        match(logs[0]?.message ?? "", /: TypeError: fetch failed \(/)
    })

    test("returns undefined for an ID token of the same client", async () => {
        const verify = createKeycloakVerifier(options)
        const token = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for a logout token without exp", async () => {
        const verify = createKeycloakVerifier(options)
        const token = await new SignJWT({ typ: "Logout" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for an access token without exp or iat", async () => {
        const verify = createKeycloakVerifier(options)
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

    test("returns undefined for a token without a typ claim", async () => {
        const verify = createKeycloakVerifier(options)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(token), undefined)
    })

    test("returns undefined for a malformed token string", async () => {
        const verify = createKeycloakVerifier(options)
        equal(await verify("not-a-real-jwt"), undefined)
    })

    test("fetches the keys under the path of the issuer (e.g. /auth)", async () => {
        const verify = createKeycloakVerifier({
            ...options,
            issuer: `${mockBaseUrl}/auth/realms/${prefixedRealm}`,
        })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${mockBaseUrl}/auth/realms/${prefixedRealm}`)
            .setAudience(options.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal((await verify(token))?.["typ"], "Bearer")
    })

    test("normalizes the issuer: trailing slashes, letter case, empty query", async () => {
        for (const variant of [
            `${issuer}/`,
            `${issuer}//`,
            `${issuer}?`,
            issuer.replace("http://localhost", "HTTP://LOCALHOST"),
        ]) {
            const verify = createKeycloakVerifier({
                ...options,
                issuer: variant,
            })
            equal(
                (await verify(await validToken()))?.["typ"],
                "Bearer",
                variant,
            )
        }
    })
})

suite("createKeycloakVerifier — issuer", () => {
    const audience = "c"

    test("rejects an issuer that is not an http: or https: URL", () => {
        for (const issuer of [
            "auth.example.com/realms/r",
            "ftp://example.com/realms/r",
        ]) {
            throws(
                () => createKeycloakVerifier({ issuer, audience }),
                new RegExp(
                    `^Error: The Keycloak issuer is not an http: or https: URL: ${RegExp.escape(issuer)}$`,
                ),
                issuer,
            )
        }
    })

    test("rejects an issuer with a query or a fragment", () => {
        for (const issuer of [
            "https://auth.example.com/realms/r?x=1",
            "https://auth.example.com/realms/r#top",
        ]) {
            throws(
                () => createKeycloakVerifier({ issuer, audience }),
                new RegExp(
                    `^Error: The Keycloak issuer must not contain a query or a fragment: ${RegExp.escape(issuer)}$`,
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
                () => createKeycloakVerifier({ issuer, audience }),
                (error: unknown) =>
                    error instanceof Error &&
                    error.message ===
                        "The Keycloak issuer must not contain credentials (user:password@)",
                issuer,
            )
        }
    })

    test("rejects an http: issuer in production only", async () => {
        const issuer = "http://auth.example.com/realms/r"
        const message =
            /^Error: The Keycloak issuer must use https: with NODE_ENV=production, or the realm's signing keys are fetched without TLS: http:\/\/auth\.example\.com\/realms\/r$/
        throws(
            () =>
                createKeycloakVerifier({
                    issuer,
                    audience,
                    nodeEnv: "production",
                }),
            message,
        )
        // The scheme in any letter case.
        throws(
            () =>
                createKeycloakVerifier({
                    issuer: "HTTP://auth.example.com/realms/r",
                    audience,
                    nodeEnv: "production",
                }),
            /must use https:/,
        )
        createKeycloakVerifier({ issuer, audience, nodeEnv: "development" })
        createKeycloakVerifier({
            issuer: "https://auth.example.com/realms/r",
            audience,
            nodeEnv: "production",
        })
        // nodeEnv defaults to NODE_ENV.
        await withNodeEnv(" production ", () => {
            throws(() => createKeycloakVerifier({ issuer, audience }), message)
        })
        await withNodeEnv(undefined, () => {
            createKeycloakVerifier({ issuer, audience })
        })
    })
})
