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

/*  the color pickers of Excalidraw (as it provides no option for its palettes), with their
    top picks and palette taken from the "SKETCHBOOK_PALETTE" of the client, if set  */
const pickers = [
    {
        type:  "elementStroke/elementBackground",
        count: 2,
        match: /topPicks:(\s*)([\w$]+),(\s*)palette:(\s*)([\w$]+),(\s*)type:(\s*)"(elementStroke|elementBackground)"/g,
        patch: (_m: string, ...g: string[]) =>
            `topPicks:${g[0]}(window.SKETCHBOOK_PALETTE?.${g[7]}.picks ?? ${g[1]}),${g[2]}` +
            `palette:${g[3]}(window.SKETCHBOOK_PALETTE?.${g[7]}.palette ?? ${g[4]}),${g[5]}type:${g[6]}"${g[7]}"`
    }
]

/*  bundle the rich client with relative URLs only (so it works under any path prefix),
    self-host the Excalidraw fonts next to it (instead of loading them from the CDN),
    and let the Excalidraw color pickers take over the palettes of the client  */
export default defineConfig({
    root,
    base:     "./",
    logLevel: "warn",
    plugins:  [
        react(),
        {
            name: "excalidraw-palette",
            transform (code, id) {
                if (!/[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](?:dev|prod)[\\/]index\.js$/.test(id))
                    return null
                for (const picker of pickers) {
                    const found = code.match(picker.match)?.length ?? 0
                    if (found !== picker.count)
                        this.error(`excalidraw-palette: found ${found} instead of ${picker.count} ${picker.type} picker(s)`)
                    code = code.replace(picker.match, picker.patch)
                }
                return { code, map: null }
            }
        },
        {
            name:  "excalidraw-fonts",
            apply: "build",
            closeBundle () {
                fs.cpSync(fonts, path.join(outDir, "fonts"), { recursive: true })
            }
        }
    ],
    build: {
        outDir,
        emptyOutDir:           true,
        chunkSizeWarningLimit: 8 * 1024
    }
})

