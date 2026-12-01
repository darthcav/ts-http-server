import { equal } from "node:assert/strict"
import type { Server } from "node:http"
import { createServer } from "node:http"
import { after, before, suite, test } from "node:test"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { createKeycloakVerifier, keycloakRealmUrl } from "../auth/keycloak.ts"

// ---------------------------------------------------------------------------
// Mock JWKS server + key pair used across all tests in this suite
// ---------------------------------------------------------------------------

suite("createKeycloakVerifier", () => {
    const mockPort = 19010
    const mockBaseUrl = `http://localhost:${mockPort}`
    const testRealm = "test-realm"
    const issuer = `${mockBaseUrl}/realms/${testRealm}`
    const prefixedRealm = "prefixed-realm"
    const config = {
        url: mockBaseUrl,
        realm: testRealm,
        clientId: "test-client",
    }

    let privateKey!: CryptoKey
    let jwksServer!: Server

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
            if (certsPaths.has(_req.url ?? "")) {
                res.writeHead(200, { "Content-Type": "application/json" })
                res.end(jwksBody)
            } else {
                res.writeHead(404)
                res.end()
            }
        })
        await new Promise<void>((resolve) => {
            jwksServer.listen(mockPort, resolve)
        })
    })

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            jwksServer.close((err) => (err ? reject(err) : resolve()))
        })
    })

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

    test("returns false for undefined Authorization header", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify(undefined), false)
    })

    test("returns false when Authorization does not start with 'Bearer '", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify("Basic abc123"), false)
        equal(await verify("bearer token"), false)
    })

    test("returns true for a valid signed JWT", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify(`Bearer ${await validToken()}`), true)
    })

    test("returns false for a JWT with wrong issuer", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer("https://wrong.example.com/realms/other")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for a JWT with wrong audience", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience("some-other-client")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for a JWT with no audience", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for an expired JWT", async () => {
        const verify = createKeycloakVerifier(config)
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setIssuedAt(now - 120)
            .setExpirationTime(now - 60)
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for an ID token of the same client", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({ typ: "ID" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for a logout token without exp", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({ typ: "Logout" })
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1", typ: "JWT" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for an access token without exp or iat", async () => {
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
        equal(await verify(`Bearer ${noExp}`), false)
        equal(await verify(`Bearer ${noIat}`), false)
    })

    test("returns false for a token without a typ claim", async () => {
        const verify = createKeycloakVerifier(config)
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
            .setIssuer(issuer)
            .setAudience(config.clientId)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey)
        equal(await verify(`Bearer ${token}`), false)
    })

    test("returns false for a malformed token string", async () => {
        const verify = createKeycloakVerifier(config)
        equal(await verify("Bearer not-a-real-jwt"), false)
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
        equal(await verify(`Bearer ${token}`), true)
    })

    test("strips trailing slash from base URL", async () => {
        const verify = createKeycloakVerifier({
            ...config,
            url: `${mockBaseUrl}/`,
        })
        equal(await verify(`Bearer ${await validToken()}`), true)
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
})
