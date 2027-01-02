/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { createRoot }               from "react-dom/client"

import "@excalidraw/excalidraw/index.css"
import "@fontsource-variable/source-sans-3"
import "./sketchbook-ui-panel.styl"
import "./sketchbook-ui-sidebar.styl"
import "./sketchbook-ui-editor.styl"
import "./sketchbook-ui-dashboard.styl"
import { clientHash }               from "../common/sketchbook-common"
import type { Info }                from "../common/sketchbook-common"
import { parseRoute }               from "./sketchbook-api"
import { Panel }                    from "./sketchbook-ui-panel"
import { Dashboard }                from "./sketchbook-ui-dashboard"
import { applyRamps, applyPalette,
    applyTheme, initialTheme }      from "./sketchbook-util-theme"

/*  the base URL of the Excalidraw assets (fonts), and the Home Screen web app flag of iOS/iPadOS  */
declare global {
    interface Window {
        EXCALIDRAW_ASSET_PATH?: string | string[]
    }
    interface Navigator {
        standalone?: boolean
    }
}

/*  load the Excalidraw fonts self-hosted from below the client (instead of from the CDN),
    as an absolute URL, as Excalidraw resolves relative ones against the origin only  */
window.EXCALIDRAW_ASSET_PATH = new URL(".", window.location.href).href

/*  provide the color ramps to the stylesheet and the Excalidraw palettes,
    and activate the initial theme before the first rendering  */
applyRamps()
applyPalette()
applyTheme(initialTheme())

/*  mark a Home Screen web app, for its opaque top strip (see stylesheet), where iOS/iPadOS
    signals it through "navigator.standalone" only (as the client has no web app manifest)  */
if (window.matchMedia("(display-mode: standalone)").matches
    || navigator.standalone === true)
    document.documentElement.dataset.standalone = "true"

/*  mark the document while its pointer can hover (a mouse, or a pen like the Apple Pencil
    hovering above an iPad), but not after a touch of a finger (where a hover effect would
    stick), as the media query "hover" reports the primary pointer only (the finger on an iPad)  */
const pointing = (ev: PointerEvent): void => {
    if (ev.pointerType === "touch")
        delete document.documentElement.dataset.hover
    else
        document.documentElement.dataset.hover = "true"
}
window.addEventListener("pointermove", pointing, { passive: true })
window.addEventListener("pointerdown", pointing, { passive: true })

/*  render the rich client: the dashboard for a route without a book, else the panel of the book,
    where a share session (of a share of one book) never gets the dashboard, but its
    book (where the service rejects the dashboard requests of a share session anyway), and an
    embedded client (query parameter "embed") is led back to its book by the panel  */
const render = (): void => {
    createRoot(document.getElementById("root") as HTMLElement).render(
        parseRoute(window.location.hash).dashboard ? <Dashboard /> : <Panel />)
}
const route = parseRoute(window.location.hash)
if (route.dashboard && route.ticket === undefined) {
    fetch(new URL("api/info", window.location.href), { cache: "no-store" })
        .then((response) => response.ok ? response.json() as Promise<Info> : null)
        .then((info) => {
            if (info?.share)
                window.history.replaceState(null, "", clientHash(info.share.shelf, info.share.book, ""))
            render()
        }, render)
}
else
    render()

