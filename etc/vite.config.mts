/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs           from "node:fs"
import * as path         from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { defineConfig }  from "vite"
import react             from "@vitejs/plugin-react"

/*  the client sources, the client output, and the Excalidraw fonts  */
const root   = fileURLToPath(new URL("../src/client/", import.meta.url))
const outDir = fileURLToPath(new URL("../dst/client/", import.meta.url))
const fonts  = path.join(path.dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")), "fonts")

/*  the patches of Excalidraw: the color pickers (as it provides no option for its palettes),
    with their top picks and palette taken from the "SKETCHBOOK_PALETTE" of the client, if set,
    the stroke width picker, preceded by the "SKETCHBOOK_STROKE_WIDTHS" of the client,
    the pressure of the freedraw tool, real or simulated only if "SKETCHBOOK_PRESSURE" of the
    client is set, else a constant one (for a uniform stroke width), with the field of it from
    "SKETCHBOOK_PRESSURE_FIELD" of the client in the properties panel (at the place of the
    "changeStrokeShape" action, which Excalidraw renders, but does not define), its "unload"
    listener (forbidden by the Permissions Policy of Chrome), moved to "pagehide", and the laser
    pointer tool in its view mode, drawing instead of panning and keeping its cursor  */
const patches = [
    {
        type:  "elementStroke/elementBackground picker",
        count: 2,
        match: /topPicks:(\s*)([\w$]+),(\s*)palette:(\s*)([\w$]+),(\s*)type:(\s*)"(elementStroke|elementBackground)"/g,
        patch: (_m: string, ...g: string[]) =>
            `topPicks:${g[0]}(window.SKETCHBOOK_PALETTE?.${g[7]}.picks ?? ${g[1]}),${g[2]}` +
            `palette:${g[3]}(window.SKETCHBOOK_PALETTE?.${g[7]}.palette ?? ${g[4]}),${g[5]}type:${g[6]}"${g[7]}"`
    },
    {
        type:  "stroke width picker",
        count: 1,
        match: /options:(\s*)\[(\s*\{\s*value:\s*[\w$]+\.thin,)/g,
        patch: (_m: string, ...g: string[]) =>
            `options:${g[0]}[...(window.SKETCHBOOK_STROKE_WIDTHS ?? []),${g[1]}`
    },
    {
        type:  "freedraw pressure simulation",
        count: 1,
        match: /([\w$]+)\.pressure(\s*)===(\s*)(0?\.5)\b/g,
        patch: (_m: string, ...g: string[]) =>
            `(window.SKETCHBOOK_PRESSURE === true && ${g[0]}.pressure${g[1]}===${g[2]}${g[3]})`
    },
    {
        type:  "freedraw pressure",
        count: 3,
        match: /([\w$]+)\.pressure(\s*)\]/g,
        patch: (_m: string, ...g: string[]) =>
            `(window.SKETCHBOOK_PRESSURE === true ? ${g[0]}.pressure : 0.5)${g[1]}]`
    },
    {
        type:  "freedraw pressure field",
        count: 1,
        match: /([\w$]+)\("changeStrokeShape"\)/g,
        patch: (_m: string, ...g: string[]) =>
            `(window.SKETCHBOOK_PRESSURE_FIELD?.() ?? ${g[0]}("changeStrokeShape"))`
    },
    {
        type:  "unload listener",
        count: 1,
        match: /\(window,(\s*)"unload"(?:\s*\/\*\s*UNLOAD\s*\*\/)?,(\s*)this\.onUnload,/g,
        patch: (_m: string, ...g: string[]) =>
            `(window,${g[0]}"pagehide",${g[1]}this.onUnload,`
    },
    {
        type:  "view mode laser pointer cursor",
        count: 2,
        match: /this\.state\.viewModeEnabled(\)\s*\{\s*|\?)([\w$]+\(\s*this\.interactiveCanvas,\s*[\w$]+\.GRAB\s*\))/g,
        patch: (_m: string, ...g: string[]) =>
            `(this.state.viewModeEnabled && this.state.activeTool.type !== "laser")${g[0]}${g[1]}`
    },
    {
        type:  "view mode laser pointer panning",
        count: 1,
        match: /(\|\|\s*)this\.state\.viewModeEnabled(\s*\)\s*\)\s*\)?\s*(?:\{|return\s*!1))/g,
        patch: (_m: string, ...g: string[]) =>
            `${g[0]}(this.state.viewModeEnabled && this.state.activeTool.type !== "laser")${g[1]}`
    }
]

/*  the number of font URIs of Excalidraw flattened during a build  */
let fontUris = 0

/*  bundle the rich client with relative URLs only (so it works under any path prefix) into a
    flat directory, self-host the Excalidraw fonts in it (instead of loading them from the CDN),
    copy the style examples into it, and patch Excalidraw (see above)  */
export default defineConfig({
    root,
    base:     "./",
    logLevel: "warn",
    plugins:  [
        react(),
        {
            name: "excalidraw-patches",
            transform (code, id) {
                if (!/[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](?:dev|prod)[\\/]index\.js$/.test(id))
                    return null
                for (const patch of patches) {
                    const found = code.match(patch.match)?.length ?? 0
                    if (found !== patch.count)
                        this.error(`excalidraw-patches: found ${found} instead of ${patch.count} ${patch.type}(s)`)
                    code = code.replace(patch.match, patch.patch)
                }
                return { code, map: null }
            }
        },
        {
            name:  "excalidraw-fonts",
            apply: "build",
            buildStart () {
                fontUris = 0
            },
            transform (code, id) {
                /*  flatten the font URIs "./fonts/<family>/<file>" of Excalidraw into "./<file>"  */
                if (!/[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](?:dev|prod)[\\/].+\.js$/.test(id))
                    return null
                const match = /(["'`])\.\/fonts\/[\w-]+\//g
                const found = code.match(match)?.length ?? 0
                if (found === 0)
                    return null
                fontUris += found
                return { code: code.replace(match, "$1./"), map: null }
            },
            buildEnd () {
                if (fontUris === 0)
                    this.error("excalidraw-fonts: found no font URIs")
            },
            closeBundle () {
                /*  copy the files of the canvas fonts flat next to the client, but not the UI font
                    "Assistant" (bundled through the CSS), the fonts of old scenes only (the deprecated
                    "Virgil" and "Cascadia"), of the server-side rendering only ("Liberation"), and the
                    CJK fallback of "Excalifont" ("Xiaolai", as CJK text is not supported)  */
                const skip = [ "Assistant", "Virgil", "Cascadia", "Liberation", "Xiaolai" ]
                for (const family of fs.readdirSync(fonts)) {
                    if (skip.includes(family))
                        continue
                    for (const file of fs.readdirSync(path.join(fonts, family)))
                        fs.copyFileSync(path.join(fonts, family, file), path.join(outDir, file))
                }
            }
        },
        {
            name:  "style-examples",
            apply: "build",
            closeBundle () {
                /*  copy the example images of the styles of the AI generation flat next to the
                    client, where the rich client shows them and the service passes them to the agent  */
                for (const file of fs.readdirSync(root))
                    if (/^sketchbook-style-[\w-]+\.svg$/.test(file))
                        fs.copyFileSync(path.join(root, file), path.join(outDir, file))
            }
        }
    ],
    build: {
        outDir,
        assetsDir:             "",
        emptyOutDir:           true,
        chunkSizeWarningLimit: 16 * 1024,
        rolldownOptions: {
            output: {
                /*  bundle all code into a single JavaScript file (instead of more than 100 lazily
                    loaded chunks), where Excalidraw detects its font subsetting worker in the main
                    chunk and falls back to subsetting fonts on the main thread  */
                codeSplitting: false
            }
        }
    }
})

