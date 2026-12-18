// Bootstrap color modes (`data-bs-theme`). The default, "auto", follows the
// operating system's light or dark preference and its changes. The #color-mode
// button of the views cycles through auto, light, and dark; the choice is kept
// in localStorage. The views load this script in <head>, before the first
// paint, so pages don't flash in the wrong mode.
{
    const modes = ["auto", "light", "dark"]
    const labels = { auto: "Auto", light: "Light", dark: "Dark" }
    const key = "color-mode"
    const dark = matchMedia("(prefers-color-scheme: dark)")

    const read = () => {
        try {
            const stored = localStorage.getItem(key)
            return modes.includes(stored) ? stored : "auto"
        } catch {
            return "auto"
        }
    }
    const save = (mode) => {
        try {
            if (mode === "auto") {
                localStorage.removeItem(key)
            } else {
                localStorage.setItem(key, mode)
            }
        } catch {
            // Storage is blocked: the mode lasts until the page changes.
        }
    }
    const next = (mode) => modes[(modes.indexOf(mode) + 1) % modes.length]

    let mode = read()
    const apply = () => {
        const light = mode === "light" || (mode === "auto" && !dark.matches)
        document.documentElement.dataset.bsTheme = light ? "light" : "dark"
        const button = document.getElementById("color-mode")
        if (!button) {
            return
        }
        for (const icon of button.querySelectorAll("[data-mode]")) {
            icon.toggleAttribute("hidden", icon.dataset.mode !== mode)
        }
        const label = button.querySelector("#color-mode-label")
        if (label) {
            label.textContent = labels[mode]
        }
        button.title = `Switch to ${labels[next(mode)].toLowerCase()} mode`
    }

    apply()
    dark.addEventListener("change", apply)
    // Another tab changed the mode.
    addEventListener("storage", (event) => {
        if (event.key === key || event.key === null) {
            mode = read()
            apply()
        }
    })
    document.addEventListener("DOMContentLoaded", () => {
        const button = document.getElementById("color-mode")
        if (!button) {
            return
        }
        button.addEventListener("click", () => {
            mode = next(mode)
            save(mode)
            apply()
        })
        button.hidden = false
        apply()
    })
}
