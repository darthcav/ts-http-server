import { asString } from "@darthcav/ts-utils/core"
import type { PackageMetadata } from "../types.ts"
import omitUndefined from "./omitUndefined.ts"

/**
 * Returns the `name`, `version` and `description` of the package metadata
 * that the default routes and the OpenAPI document show, each omitted
 * when it is not a string (a JavaScript caller can pass
 * anything).
 *
 * @param pkg - The package metadata (`locals.pkg`), if any.
 * @returns The string fields.
 */
export default function packageInfo(
    pkg: PackageMetadata | undefined,
): Pick<PackageMetadata, "name" | "version" | "description"> {
    return omitUndefined({
        name: asString(pkg?.name),
        version: asString(pkg?.version),
        description: asString(pkg?.description),
    })
}
