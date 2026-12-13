/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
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
    and its "unload" listener (forbidden by the Permissions Policy of Chrome), moved to "pagehide"  */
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
        type:  "unload listener",
        count: 1,
        match: /\(window,(\s*)"unload"(?:\s*\/\*\s*UNLOAD\s*\*\/)?,(\s*)this\.onUnload,/g,
        patch: (_m: string, ...g: string[]) =>
            `(window,${g[0]}"pagehide",${g[1]}this.onUnload,`
    }
]

/*  bundle the rich client with relative URLs only (so it works under any path prefix),
    self-host the Excalidraw fonts next to it (instead of loading them from the CDN),
    and patch Excalidraw (see above)  */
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
            closeBundle () {
                /*  copy the canvas fonts only, as the UI font "Assistant" is bundled through the CSS  */
                fs.cpSync(fonts, path.join(outDir, "fonts"), {
                    recursive: true,
                    filter:    (src) => path.basename(src) !== "Assistant"
                })
            }
        }
    ],
    build: {
        outDir,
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

