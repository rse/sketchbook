/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { createRoot } from "react-dom/client"

import "@excalidraw/excalidraw/index.css"
import "./sketchbook-ui.styl"
import { App }        from "./sketchbook-ui"

/*  the base URL of the Excalidraw assets (fonts)  */
declare global {
    interface Window {
        EXCALIDRAW_ASSET_PATH?: string | string[]
    }
}

/*  load the Excalidraw fonts self-hosted from below the client (instead of from the CDN),
    as an absolute URL, as Excalidraw resolves relative ones against the origin only  */
window.EXCALIDRAW_ASSET_PATH = new URL(".", window.location.href).href

/*  render the rich client  */
createRoot(document.getElementById("root") as HTMLElement).render(<App />)

