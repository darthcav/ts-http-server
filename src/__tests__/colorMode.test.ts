import { deepEqual, equal } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"
import { runInNewContext } from "node:vm"

// ---------------------------------------------------------------------------
// Color mode suite
//
// Runs src/public/js/color-mode.js against a minimal stand-in for the browser:
// the system preference, localStorage, and the #color-mode button.
// ---------------------------------------------------------------------------

const script = readFileSync(
    join(import.meta.dirname, "..", "public", "js", "color-mode.js"),
    "utf8",
)

type Listener = (event?: unknown) => void

/** Loads the script in a fake page, then fires `DOMContentLoaded`. */
function page(options: {
    systemDark: boolean
    stored?: string
    withoutLabel?: boolean
}) {
    const storage = new Map<string, string>()
    if (options.stored) {
        storage.set("color-mode", options.stored)
    }
    const listeners = new Map<string, Listener>()
    const system = {
        matches: options.systemDark,
        change: (() => {}) as Listener,
    }
    const icons = ["auto", "light", "dark"].map((mode) => ({
        dataset: { mode },
        hidden: false,
        toggleAttribute(_name: string, force: boolean) {
            this.hidden = force
        },
    }))
    const label = { textContent: "" }
    const button = {
        hidden: true,
        title: "",
        click: (() => {}) as Listener,
        querySelectorAll: () => icons,
        querySelector: () => (options.withoutLabel ? null : label),
        addEventListener: (_type: string, listener: Listener) => {
            button.click = listener
        },
    }
    const root = { dataset: {} as Record<string, string> }
    runInNewContext(script, {
        matchMedia: () => ({
            get matches() {
                return system.matches
            },
            addEventListener: (_type: string, listener: Listener) => {
                system.change = listener
            },
        }),
        localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key),
        },
        addEventListener: (type: string, listener: Listener) =>
            listeners.set(type, listener),
        document: {
            documentElement: root,
            getElementById: () => button,
            addEventListener: (type: string, listener: Listener) =>
                listeners.set(type, listener),
        },
    })
    listeners.get("DOMContentLoaded")?.()
    const state = () => ({
        theme: root.dataset["bsTheme"],
        label: label.textContent,
        icon: icons.filter((icon) => !icon.hidden).map((i) => i.dataset.mode),
        stored: storage.get("color-mode"),
    })
    return { button, system, storage, listeners, state }
}

suite("color-mode.js", () => {
    test("still switches the mode when the button has no label", () => {
        const { button, state } = page({
            systemDark: false,
            withoutLabel: true,
        })
        button.click()
        deepEqual(state(), {
            theme: "light",
            label: "",
            icon: ["light"],
            stored: "light",
        })
        equal(button.title, "Switch to dark mode")
    })

    test("defaults to the system mode and shows the button", () => {
        for (const systemDark of [false, true]) {
            const { button, state } = page({ systemDark })
            equal(button.hidden, false)
            deepEqual(state(), {
                theme: systemDark ? "dark" : "light",
                label: "Auto",
                icon: ["auto"],
                stored: undefined,
            })
            equal(button.title, "Switch to light mode")
        }
    })

    test("follows changes of the system mode in auto mode only", () => {
        const { button, system, state } = page({ systemDark: false })
        system.matches = true
        system.change()
        equal(state().theme, "dark")
        button.click() // light
        system.matches = false
        system.change()
        system.matches = true
        system.change()
        equal(state().theme, "light")
    })

    test("the button cycles through auto, light, and dark, and remembers it", () => {
        const { button, state } = page({ systemDark: true })
        button.click()
        deepEqual(state(), {
            theme: "light",
            label: "Light",
            icon: ["light"],
            stored: "light",
        })
        equal(button.title, "Switch to dark mode")
        button.click()
        deepEqual(state(), {
            theme: "dark",
            label: "Dark",
            icon: ["dark"],
            stored: "dark",
        })
        equal(button.title, "Switch to auto mode")
        button.click()
        deepEqual(state(), {
            theme: "dark",
            label: "Auto",
            icon: ["auto"],
            stored: undefined,
        })
    })

    test("starts with the stored mode, and ignores unknown values", () => {
        equal(
            page({ systemDark: true, stored: "light" }).state().theme,
            "light",
        )
        equal(page({ systemDark: false, stored: "dark" }).state().label, "Dark")
        equal(page({ systemDark: true, stored: "sepia" }).state().label, "Auto")
    })

    test("takes the mode another tab stored", () => {
        const { storage, listeners, state } = page({ systemDark: false })
        storage.set("color-mode", "dark")
        listeners.get("storage")?.({ key: "other" })
        equal(state().theme, "light")
        listeners.get("storage")?.({ key: "color-mode" })
        equal(state().theme, "dark")
    })
})
