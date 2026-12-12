/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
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

/*  the shades of a color of the Excalidraw palette, from light to dark  */
type Shades = readonly [ string, string, string, string, string ]

/*  the Excalidraw palette of a color picker: its base colors and its top picks  */
interface Palette {
    palette: Record<string, Shades>
    picks:   Shades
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

/*  expose the ramps as the CSS variables "--color-<ramp>-{1..32}" (dark to light),
    onto which the stylesheet maps its semantic colors of each theme  */
export const applyRamps = (): void => {
    for (const [ name, colors ] of Object.entries(ramps))
        colors.forEach((color, i) => { document.documentElement.style.setProperty(`--color-${name}-${i + 1}`, color) })
}

/*  determine the theme: the explicitly chosen one, or else the one preferred by the browser  */
export const initialTheme = (): Theme => {
    const theme = window.localStorage.getItem(THEME_KEY)
    if (theme === "light" || theme === "dark")
        return theme
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

/*  activate a theme for the stylesheet, remembering it if it was explicitly chosen  */
export const applyTheme = (theme: Theme, chosen = false): void => {
    document.documentElement.dataset.theme = theme
    if (chosen)
        window.localStorage.setItem(THEME_KEY, theme)
}

/*  the color at a position (0: lightest, 24: darkest) of the 25 of the 32 steps of a ramp,
    which the palette samples evenly, including both ends of the ramp  */
const color = (ramp: Ramp, pos: number): string =>
    ramps[ramp][31 - Math.round(31 * pos / 24)]

/*  the shades of the n-th (0-4) color of the palette row of a ramp  */
const shades = (ramp: Ramp, n: number): Shades =>
    [ color(ramp, 5 * n), color(ramp, 5 * n + 1), color(ramp, 5 * n + 2), color(ramp, 5 * n + 3), color(ramp, 5 * n + 4) ]

/*  provide the ramps as the Excalidraw palettes: one row of 5 colors per ramp, each with 5
    shades, and the top picks of each picker; the colors are the ones of the light theme in both
    themes, as Excalidraw renders its dark theme by inverting the colors of the canvas, which
    maps them onto the dark theme on its own (and keeps the PNG renderings of both alike)  */
export const applyPalette = (): void => {
    const palette: Record<string, Shades> = {}
    for (const ramp of Object.keys(ramps) as Ramp[])
        for (let n = 0; n < 5; n++)
            palette[`${ramp}${n + 1}`] = shades(ramp, n)
    window.SKETCHBOOK_PALETTE = {
        elementStroke: {
            palette,
            picks: [ color("grey", 24), color("grey", 14), color("accent", 19), color("accent", 14), color("signal", 14) ]
        },
        elementBackground: {
            palette,
            picks: [ "transparent", color("grey", 1), color("accent", 1), color("accent", 6), color("signal", 1) ]
        }
    }
}

