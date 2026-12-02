import { equal, match, ok, throws } from "node:assert/strict"
import type { Server } from "node:http"
import { createServer } from "node:http"
import { createServer as createNetServer } from "node:net"
import { after, before, suite, test } from "node:test"
import { configure, getLogger, type LogRecord, reset } from "@logtape/logtape"
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from "jose"
import { createKeycloakVerifier, keycloakRealmUrl } from "../auth/keycloak.ts"
import { portOf } from "./helpers.ts"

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
    let config: { url: string; realm: string; clientId: string }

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
        config = { url: mockBaseUrl, realm: testRealm, clientId: "test-client" }
        await configure({
            sinks: {
                memory: (record: LogRecord) => {
                    records.push(record)
                },
            },
            loggers: [
                { category: [], sinks: ["memory"], lowestLevel: "debug" },
                {
                    category: ["logtape", "meta"],
                    sinks: [],
                    parentSinks: "override",
                },
            ],
            reset: true,
        })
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
            message: record.message.join(""),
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
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
    }

    test("returns undefined for an undefined Authorization header", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify(undefined), undefined)
    })

    test("returns undefined without Bearer credentials", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify("Basic abc123"), undefined)
        equal(await verify("Bearer"), undefined)
        equal(await verify("Bearer "), undefined)
        equal(await verify(`Bearer ${await validToken()} extra`), undefined)
        equal(await verify(`Token ${await validToken()}`), undefined)
    })

    test("accepts the Bearer scheme in any letter case", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await validToken()
        equal((await verify(`bearer ${token}`))?.["typ"], "Bearer")
        equal((await verify(`BEARER ${token}`))?.["typ"], "Bearer")
        equal((await verify(`bEaReR  ${token}`))?.["typ"], "Bearer")
    })

    test("returns the payload of a valid signed JWT as its claims", async () => {
        const verify = createKeycloakVerifier(config)
        const claims = await verify(`Bearer ${await validToken()}`)
        equal(claims?.["typ"], "Bearer")
        equal(claims?.["aud"], config.clientId)
        equal(claims?.["iss"], `${mockBaseUrl}/realms/${config.realm}`)
    })

    test("returns undefined for a JWT with wrong issuer", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer("https://wrong.example.com/realms/other")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for a JWT with wrong audience", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience("some-other-client")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for a JWT with no audience", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for an expired JWT", async () => {
        const verify = createKeycloakVerifier(config)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt(now - 120)
            .setExpirationTime(now - 60)
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("accepts a token expired within the 5 s clock tolerance", async () => {
        const verify = createKeycloakVerifier(config)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt(now - 60)
            .setExpirationTime(now - 2)
            .sign(privateKey)
        equal((await verify(`Bearer ${token}`))?.["typ"], "Bearer")
    })

    test("returns undefined for a token expired beyond the clock tolerance", async () => {
        const verify = createKeycloakVerifier(config)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt(now - 60)
            .setExpirationTime(now - 10)
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for an HS256 token and logs it at debug", async () => {
        const verify = createKeycloakVerifier(config, { logger })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "HS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(new TextEncoder().encode("a shared secret of 32 bytes ...."))
        takeLogs()
        equal(await verify(`Bearer ${token}`), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(logs[0]?.message ?? "", /^Bearer token rejected: .*alg/)
        ok(!logs[0]?.message.includes(token))
    })

    test("returns undefined for an unsecured (alg none) token", async () => {
        const verify = createKeycloakVerifier(config, { logger })
        const token = new UnsecuredJWT({ typ: "Bearer" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .encode()
        takeLogs()
        equal(await verify(`Bearer ${token}`), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
    })

    test("returns undefined for a token signed with an unknown key and logs it at debug", async () => {
        const verify = createKeycloakVerifier(config, { logger })
        const other = await generateKeyPair("RS256")
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "unknown-key" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(other.privateKey)
        takeLogs()
        equal(await verify(`Bearer ${token}`), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(
            logs[0]?.message ?? "",
            /^Bearer token rejected: JWKSNoMatchingKey/,
        )
    })

    test("logs a rejected claim at debug", async () => {
        const verify = createKeycloakVerifier(config, { logger })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience("some-other-client")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(`Bearer ${token}`), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "debug")
        match(logs[0]?.message ?? "", /^Bearer token rejected: .*"aud"/)
    })

    test("logs a token of another type at debug", async () => {
        const verify = createKeycloakVerifier(config, { logger })
        const id = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        const untyped = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(`Bearer ${id}`), undefined)
        equal(await verify(`Bearer ${untyped}`), undefined)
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
        const verify = createKeycloakVerifier(
            { ...config, realm: brokenRealm },
            { logger },
        )
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${mockBaseUrl}/realms/${brokenRealm}`)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        takeLogs()
        equal(await verify(`Bearer ${token}`), undefined)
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
        const unreachable = { ...config, url }
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${url}/realms/${testRealm}`)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(
            await createKeycloakVerifier(unreachable)(`Bearer ${token}`),
            undefined,
        )
        takeLogs()
        const verify = createKeycloakVerifier(unreachable, { logger })
        equal(await verify(`Bearer ${token}`), undefined)
        const logs = takeLogs()
        equal(logs.length, 1)
        equal(logs[0]?.level, "warning")
        match(logs[0]?.message ?? "", /: TypeError: fetch failed \(/)
    })

    test("returns undefined for an ID token of the same client", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for a logout token without exp", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({ typ: "Logout" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for an access token without exp or iat", async () => {
        const verify = createKeycloakVerifier(config)
        const noExp = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .sign(privateKey)
        const noIat = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${noExp}`), undefined)
        equal(await verify(`Bearer ${noIat}`), undefined)
    })

    test("returns undefined for a token without a typ claim", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), undefined)
    })

    test("returns undefined for a malformed token string", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify("Bearer not-a-real-jwt"), undefined)
    })

    test("keeps the path of the server URL (e.g. /auth) for the JWKS and issuer", async () => {
        const verify = createKeycloakVerifier({
            ...config,
            url: `${mockBaseUrl}/auth/`,
            realm: prefixedRealm,
        })
        const token = await new SignJWT({ typ: "Bearer" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(`${mockBaseUrl}/auth/realms/${prefixedRealm}`)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal((await verify(`Bearer ${token}`))?.["typ"], "Bearer")
    })

    test("strips trailing slash from base URL", async () => {
        const verify = createKeycloakVerifier({
            ...config,
            url: `${mockBaseUrl}/`,
        })
        equal((await verify(`Bearer ${await validToken()}`))?.["typ"], "Bearer")
    })
})

suite("keycloakRealmUrl", () => {
    test("appends /realms/<realm> to the server URL", () => {
        equal(
            keycloakRealmUrl({ url: "https://auth.example.com", realm: "r" }),
            "https://auth.example.com/realms/r",
        )
    })

    test("drops a trailing slash and keeps a path prefix", () => {
        equal(
            keycloakRealmUrl({ url: "https://example.com/auth/", realm: "r" }),
            "https://example.com/auth/realms/r",
        )
    })

    test("drops every trailing slash, so the issuer has no empty segment", () => {
        equal(
            keycloakRealmUrl({ url: "https://example.com//", realm: "r" }),
            "https://example.com/realms/r",
        )
    })

    test("keeps a path prefix behind a port and lowercases the host", () => {
        equal(
            keycloakRealmUrl({
                url: "HTTPS://Auth.Example.com:8443/auth",
                realm: "r",
            }),
            "https://auth.example.com:8443/auth/realms/r",
        )
    })

    test("percent-encodes the realm", () => {
        equal(
            keycloakRealmUrl({
                url: "https://example.com",
                realm: "my realm%",
            }),
            "https://example.com/realms/my%20realm%25",
        )
    })

    test("rejects a realm that would change the realm URL", () => {
        for (const realm of [
            "a/b",
            "a\\b",
            "a?b",
            "a#b",
            "../master",
            "",
            ".",
            "..",
        ]) {
            const config = { url: "https://example.com", realm, clientId: "c" }
            throws(
                () => keycloakRealmUrl(config),
                /The Keycloak realm must not be empty, "\." or "\.\."/,
                realm,
            )
            throws(
                () => createKeycloakVerifier(config),
                /The Keycloak realm must not be empty/,
                realm,
            )
        }
    })

    test("rejects a URL that is not http: or https:", () => {
        for (const url of ["auth.example.com", "ftp://auth.example.com"]) {
            throws(
                () => keycloakRealmUrl({ url, realm: "r" }),
                new RegExp(
                    `^Error: The Keycloak URL is not an http: or https: URL: ${RegExp.escape(url)}$`,
                ),
                url,
            )
        }
    })

    test("rejects a URL with a query or a fragment", () => {
        for (const url of [
            "https://auth.example.com?x=1",
            "https://auth.example.com/auth#top",
        ]) {
            const config = { url, realm: "r", clientId: "c" }
            throws(
                () => keycloakRealmUrl(config),
                new RegExp(
                    `^Error: The Keycloak URL must not contain a query or a fragment: ${RegExp.escape(url)}$`,
                ),
                url,
            )
            throws(
                () => createKeycloakVerifier(config),
                /query or a fragment/,
                url,
            )
        }
    })

    test("rejects a URL with credentials without repeating them", () => {
        for (const url of [
            "https://user:secret@auth.example.com",
            "https://user@auth.example.com",
        ]) {
            throws(
                () => keycloakRealmUrl({ url, realm: "r" }),
                (error: unknown) =>
                    error instanceof Error &&
                    error.message ===
                        "The Keycloak URL must not contain credentials (user:password@)",
                url,
            )
        }
    })
})
