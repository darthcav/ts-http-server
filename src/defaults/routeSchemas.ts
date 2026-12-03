import { isDeepStrictEqual } from "node:util"
import { isRuntimeObject } from "@darthcav/ts-utils/core"
import type { SwaggerTransformObject } from "@fastify/swagger"
import type { Payload } from "@hapi/boom"
import type { FastifySchema } from "fastify"
import type { OpenAPIV3_1 } from "openapi-types"
import type { HealthReport } from "./defaultRoutes.ts"

// ---------------------------------------------------------------------------
// JSON schemas of the default routes. Fastify serializes the responses with
// them, and `@fastify/swagger` builds the OpenAPI document from them, so the
// document cannot drift from the routes.
// ---------------------------------------------------------------------------

/** The keys of the properties that `T` requires. */
export type RequiredKeys<T> = {
    [K in keyof T]-?: Pick<T, K> extends Required<Pick<T, K>> ? K : never
}[keyof T]

/**
 * An object schema for the type `T`: `properties` must name every property
 * of `T` and no other, and `required` every property `T` requires and no
 * other, as `{ key: true }` entries. A property added to, removed from or
 * made optional in `T` fails the typecheck until the schema follows it.
 *
 * @param schema - The schema, without `type`, with `required` as a record.
 * @returns The schema with `type: "object"` and `required` as a list.
 */
export function objectSchema<T>(
    schema: Omit<
        OpenAPIV3_1.NonArraySchemaObject,
        "type" | "properties" | "required"
    > & {
        properties: { [K in keyof T]-?: OpenAPIV3_1.SchemaObject }
        required: { [K in RequiredKeys<T>]: true }
    },
): OpenAPIV3_1.NonArraySchemaObject {
    const { required, ...rest } = schema
    return { ...rest, type: "object", required: Object.keys(required) }
}

/** The body of a Boom error response. */
type ErrorPayload = Pick<Payload, "statusCode" | "error" | "message">

/** One check result of a {@link HealthReport}. */
type HealthCheckEntry = NonNullable<HealthReport["checks"]>[string][number]

/** The JSON body of every error response: Boom's payload. */
const errorBody: OpenAPIV3_1.SchemaObject = objectSchema<ErrorPayload>({
    title: "Error",
    description: "JSON body of an error response.",
    required: { statusCode: true, error: true, message: true },
    properties: {
        statusCode: { description: "HTTP status code.", type: "integer" },
        error: { description: "HTTP status reason phrase.", type: "string" },
        message: {
            description:
                "Error message: the reason phrase (a generic message for 500), unless the error carries a client-facing message.",
            type: "string",
        },
    },
})

/**
 * A response with the {@link errorBody} as `application/json`. Error pages
 * rendered as HTML are strings, which Fastify sends without serializing.
 */
export function errorResponse(description: string): {
    description: string
    content: { "application/json": { schema: OpenAPIV3_1.SchemaObject } }
} {
    return {
        description,
        content: { "application/json": { schema: errorBody } },
    }
}

/**
 * The health statuses, from best to worst: the overall status of the
 * `/health` report is the worst of its checks. The `HealthStatus` type is
 * derived from it.
 */
export const HEALTH_STATUSES = ["pass", "warn", "fail"] as const

/** The status of a health report or of one check. */
const healthStatus = {
    type: "string",
    enum: [...HEALTH_STATUSES],
} satisfies OpenAPIV3_1.SchemaObject

/** The integer figure of a memory report, in bytes. */
const bytes = (description: string): OpenAPIV3_1.SchemaObject => ({
    description,
    type: "integer",
})

/**
 * The `/health` report, per the IETF "Health Check Response Format for HTTP
 * APIs" draft, with the runtime environment and memory figures. Each object
 * schema is checked against its part of {@link HealthReport}.
 */
const healthReport: OpenAPIV3_1.SchemaObject = objectSchema<HealthReport>({
    title: "HealthReport",
    description:
        'Service health report following the IETF "Health Check Response Format for HTTP APIs" draft, with runtime information.',
    required: {
        status: true,
        timestamp: true,
        uptime: true,
        environment: true,
    },
    properties: {
        status: { ...healthStatus, description: "Overall service status." },
        version: { description: "Version of the service.", type: "string" },
        releaseId: {
            description: "Release identifier of the running build.",
            type: "string",
        },
        serviceId: { description: "Name of the service.", type: "string" },
        description: {
            description: "Description of the service.",
            type: "string",
        },
        timestamp: {
            description: "Time the report was generated.",
            type: "string",
            format: "date-time",
        },
        uptime: { description: "Process uptime in seconds.", type: "number" },
        checks: {
            description:
                "Check results by check name. Omitted when no checks are configured.",
            type: "object",
            additionalProperties: {
                type: "array",
                items: objectSchema<HealthCheckEntry>({
                    required: { status: true, time: true },
                    properties: {
                        status: {
                            ...healthStatus,
                            description: "Status of the checked component.",
                        },
                        componentId: {
                            description:
                                "Identifier of the component instance.",
                            type: "string",
                        },
                        componentType: {
                            description: "Type of component, e.g. datastore.",
                            type: "string",
                        },
                        observedValue: {
                            description:
                                "Observed value of the measurement, of any JSON type.",
                        },
                        observedUnit: {
                            description: "Unit of the observed value, e.g. ms.",
                            type: "string",
                        },
                        output: {
                            description:
                                "Free-form output, e.g. Check failed or Check timed out.",
                            type: "string",
                        },
                        time: {
                            description: "Time the check was evaluated.",
                            type: "string",
                            format: "date-time",
                        },
                    },
                }),
            },
        },
        environment: objectSchema<HealthReport["environment"]>({
            description: "Runtime environment.",
            required: {
                nodeVersion: true,
                platform: true,
                arch: true,
                pid: true,
                nodeEnv: true,
            },
            properties: {
                nodeVersion: {
                    description: "Node.js version.",
                    type: "string",
                },
                platform: { description: "Operating system.", type: "string" },
                arch: { description: "CPU architecture.", type: "string" },
                pid: { description: "Process identifier.", type: "integer" },
                nodeEnv: {
                    description: "NODE_ENV when the routes were created.",
                    type: "string",
                },
            },
        }),
        memory: objectSchema<NonNullable<HealthReport["memory"]>>({
            description:
                "Process memory usage. Omitted when Node.js cannot read it.",
            required: {
                rss: true,
                heapTotal: true,
                heapUsed: true,
                external: true,
            },
            properties: {
                rss: bytes("Resident set size."),
                heapTotal: bytes("Total heap allocated."),
                heapUsed: bytes("Heap in use."),
                external: bytes("Memory of C++ objects bound to JavaScript."),
            },
        }),
    },
})

/** A `/health` response with the {@link healthReport}. */
const healthResponse = (description: string) =>
    ({
        description,
        content: { "application/health+json": { schema: healthReport } },
    }) as const

/** The body of `GET /api/`. */
const welcomeMessage = {
    title: "WelcomeMessage",
    type: "object",
    required: ["message"],
    properties: {
        message: { description: "Welcome message text.", type: "string" },
    },
} satisfies OpenAPIV3_1.SchemaObject

/** The schema of `GET /api/`. */
export const apiIndexSchema: FastifySchema = {
    operationId: "getApiIndex",
    summary: "Returns a welcome message",
    tags: ["index"],
    response: {
        200: {
            description: "Welcome message",
            content: { "application/json": { schema: welcomeMessage } },
        },
        406: errorResponse("The request does not accept application/json"),
    },
}

/** The schema of `GET /health`. */
export const healthSchema: FastifySchema = {
    operationId: "getHealth",
    summary: "Returns the service health and environment status",
    tags: ["health"],
    response: {
        200: healthResponse("Health report (overall status pass or warn)"),
        503: healthResponse("Health report when a check fails (status fail)"),
    },
}

/**
 * The schema of the route answering `405 Method Not Allowed` on a path,
 * tagged `tag`. It has no `operationId`: the route serves several methods,
 * and each would get the same one.
 */
export function methodNotAllowedSchema(tag: string): FastifySchema {
    return {
        summary: "Not allowed on this path",
        tags: [tag],
        response: {
            405: {
                ...errorResponse("Method not allowed"),
                headers: {
                    Allow: {
                        description: "The methods the path accepts.",
                        type: "string",
                    },
                },
            },
        },
    }
}

/** The schema of the routes left out of the OpenAPI document. */
export const hiddenSchema: FastifySchema = { hide: true }

/**
 * The schemas the OpenAPI document shares in `components.schemas`, by title:
 * the ones the default routes repeat.
 */
export const SHARED_SCHEMAS: Record<string, OpenAPIV3_1.SchemaObject> = {
    Error: errorBody,
    HealthReport: healthReport,
    WelcomeMessage: welcomeMessage,
}

/**
 * Copies `value` with each of the {@link SHARED_SCHEMAS} replaced by a
 * `$ref` to its `components.schemas` entry. A schema is replaced only when
 * it equals the shared one, so a route schema of the caller that reuses a
 * title stays inline.
 */
function share(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(share)
    }
    if (!isRuntimeObject(value)) {
        return value
    }
    const title = value["title"]
    if (
        typeof title === "string" &&
        isDeepStrictEqual(value, SHARED_SCHEMAS[title])
    ) {
        return { $ref: `#/components/schemas/${title}` }
    }
    return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, share(entry)]),
    )
}

/**
 * A `@fastify/swagger` `transformObject` that references the
 * {@link SHARED_SCHEMAS} with `$ref` in the operations, instead of inlining
 * them in every response; the `openapi` options put them in
 * `components.schemas`. Swagger 2.0 documents are returned unchanged.
 */
export const shareSchemas: SwaggerTransformObject = (documentObject) => {
    if (!("openapiObject" in documentObject)) {
        return documentObject.swaggerObject
    }
    const { openapiObject } = documentObject
    return Object.assign({}, openapiObject, {
        paths: share(openapiObject.paths),
    })
}
