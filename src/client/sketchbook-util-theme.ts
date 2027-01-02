/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { parse, generate } from "@rse/mrcs"

/*  the color theme of the rich client  */
export type Theme = "light" | "dark"

/*  the tone of the accent ramp (whose complement is the tone of the signal ramp)  */
const TONE = "#336699"

/*  the color ramps (after MRCS): a grey base ramp, an accent ramp, and a signal ramp,
    each of 32 colors from dark (index 0) to light (index 31)  */
const ramps = {
    grey:   generate(parse("#808080/32")),
    accent: generate(parse(`${TONE}/32`)),
    signal: generate(parse(`${TONE}^/32`))
}
type Ramp = keyof typeof ramps

/*  the Excalidraw palette of a color picker: its colors (without shades) and its top picks  */
interface Palette {
    palette: Record<string, string>
    picks:   readonly [ string, string, string, string, string ]
}

/*  the Excalidraw palettes of the stroke and background color pickers
    (taken over by them through a patch of Excalidraw by the build of the client)  */
declare global {
    interface Window {
        SKETCHBOOK_PALETTE?: Record<"elementStroke" | "elementBackground", Palette>
    }
}

/*  the storage key of the explicitly chosen theme  */
const THEME_KEY = "sketchbook-theme"

/*  the storage of the explicitly chosen theme, if the browser grants access to it  */
const storage = ((): Storage | null => {
    try {
        return window.localStorage
    }
    catch {
        return null
    }
})()

/*  expose the ramps as the CSS variables "--color-<ramp>-{1..32}" (dark to light),
    onto which the stylesheet maps its semantic colors of each theme  */
export const applyRamps = (): void => {
    for (const [ name, colors ] of Object.entries(ramps))
        for (const [ i, value ] of colors.entries())
            document.documentElement.style.setProperty(`--color-${name}-${i + 1}`, value)
}

/*  determine the theme: the one passed by the query parameter "theme" of the URL (e.g. by an
    embedding tool), else the explicitly chosen one, or else the one preferred by the browser  */
export const initialTheme = (): Theme => {
    const passed = new URLSearchParams(window.location.search).get("theme")
    if (passed === "light" || passed === "dark")
        return passed
    const theme = storage?.getItem(THEME_KEY)
    if (theme === "light" || theme === "dark")
        return theme
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

/*  activate a theme for the stylesheet, remembering it if it was explicitly chosen  */
export const applyTheme = (theme: Theme, chosen = false): void => {
    document.documentElement.dataset.theme = theme
    if (chosen) {
        try {
            storage?.setItem(THEME_KEY, theme)
        }
        catch {
            /*  the stored theme is a mere convenience  */
        }
    }
}

/*  the color at a step (1: darkest, 32: lightest) of a ramp  */
const color = (ramp: Ramp, step: number): string =>
    ramps[ramp][step - 1]

/*  the Excalidraw palette of 4 grey colors, the accent color, and the signal color, plus a
    darker and a lighter variant of the latter two, at the steps of the grey ramp and the steps
    (darker, regular, lighter) of the accent and signal ramps, in the order of the picker grid
    (rows of 5 colors), which keeps the keyboard shortcuts of the regular colors  */
type PaletteColors = Record<"grey1" | "grey2" | "grey3" | "grey4" | "accent" | "signal"
    | "accentDark" | "accentLight" | "signalDark" | "signalLight", string>
type Steps = readonly [ number, number, number ]
const palette = (greys: readonly [ number, number, number, number ], accent: Steps, signal: Steps): PaletteColors => ({
    grey1:       color("grey",   greys[0]),
    grey2:       color("grey",   greys[1]),
    grey3:       color("grey",   greys[2]),
    grey4:       color("grey",   greys[3]),
    accent:      color("accent", accent[1]),
    signal:      color("signal", signal[1]),
    accentDark:  color("accent", accent[0]),
    accentLight: color("accent", accent[2]),
    signalDark:  color("signal", signal[0]),
    signalLight: color("signal", signal[2])
})

/*  provide the ramps as the Excalidraw palettes: dark colors for the strokes and light colors
    for the backgrounds; the colors are the ones of the light theme in both themes, as Excalidraw
    renders its dark theme by inverting the colors of the canvas, which maps them onto the dark
    theme on its own (and keeps the PNG renderings of both alike); the strokes additionally
    get a full red (after all others), the color of the refinement instructions of the AI generation  */
export const applyPalette = (): void => {
    const stroke     = { ...palette([ 12, 20, 28, 30 ], [  8, 16, 24 ], [ 12, 20, 28 ]), red: "#ff0000" }
    const background = palette([ 32, 30, 28, 12 ], [ 24, 28, 32 ], [ 24, 28, 32 ])
    window.SKETCHBOOK_PALETTE = {
        elementStroke: {
            palette: stroke,
            picks:   [ stroke.grey1, stroke.grey2, stroke.grey3, stroke.accent, stroke.signal ]
        },
        elementBackground: {
            palette: background,
            picks:   [ "transparent", background.grey1, background.grey3, background.accent, background.signal ]
        }
    }
}

