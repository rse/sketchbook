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

/*  bundle the rich client with relative URLs only (so it works under any path prefix),
    and self-host the Excalidraw fonts next to it (instead of loading them from the CDN)  */
export default defineConfig({
    root,
    base:     "./",
    logLevel: "warn",
    plugins:  [
        react(),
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

