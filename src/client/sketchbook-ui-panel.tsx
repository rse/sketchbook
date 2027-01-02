/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useMemo, useRef, useState }  from "react"
import type { CSSProperties,
    ReactElement, ReactNode }                    from "react"
import { CaptureUpdateAction,
    hashElementsVersion, newElementWith,
    restoreAppState, serializeAsJSON }           from "@excalidraw/excalidraw"
import type { AppState, BinaryFiles,
    BinaryFileData, DataURL,
    ExcalidrawImperativeAPI,
    ExcalidrawInitialDataState }                 from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement,
    ExcalidrawImageElement, FileId }             from "@excalidraw/excalidraw/element/types"
import QRCode                                    from "qrcode"

import { EMPTY_SCENE, BLANK_SVG, clientHash,
    STYLES, DEFAULT_THEME, DEFAULT_EFFORT,
    ATTACHMENT_TAG, shiftedPage }                from "../common/sketchbook-common"
import type { Page, Info, Change, PieceTag,
    Share }                                      from "../common/sketchbook-common"
import { Api, EMBEDDED, parseRoute, routeUrl,
    readClip, writeClip, watchClip,
    readStyles }                                 from "./sketchbook-api"
import type { Route, BookRef, ShareOptions }     from "./sketchbook-api"
import { applyTheme, initialTheme }              from "./sketchbook-util-theme"
import type { Theme }                            from "./sketchbook-util-theme"
import { notify, onRequest }                     from "./sketchbook-util-embed"
import { Sidebar }                               from "./sketchbook-ui-sidebar"
import { Editor, blankPng, renderPng,
    renderSvg }                                  from "./sketchbook-ui-editor"
import type { ExportFormat, AiSettings }         from "./sketchbook-ui-editor"
import { tileKey, cachedTile, cacheTile,
    samePng }                                    from "./sketchbook-util-cache"
import { explodeSvg }                            from "./sketchbook-util-explode"

/*  the inactivity in milliseconds after which the current page is saved  */
const AUTOSAVE_DELAY = 1000

/*  the maximum width or height in pixels of the local preview of the current page in its tile  */
const PREVIEW_SIZE = 400

/*  the minimum interval in milliseconds between the starts of two local previews  */
const PREVIEW_INTERVAL = 300

/*  the duration in milliseconds of sliding the sidebar out or in
    (its CSS transition, plus a margin)  */
const SLIDE_DURATION = 700

/*  a QR-Code of the book (or dashboard): the label and the base URL of its way to the service,
    and its image  */
export interface QrCode {
    label: string
    url:   string
    image: string
}

/*  generate the QR-Codes of the route, one per base URL the service currently provides for other
    devices (fetched anew, as the tunnel can come and go and change its URL meanwhile),
    carrying a fresh ticket of the service instead of its token (shared with the dashboard)  */
export const qrCodes = async (api: Api, route: Route): Promise<{ info: Info, qrs: QrCode[] }> => {
    const info   = await api.info()
    const ticket = await api.ticket()
    return { info, qrs: await qrImages(info, "", (url) => routeUrl(url, route, ticket)) }
}

/*  generate the QR-Codes of the links below the base URLs the service provides for other devices,
    preceded by the base URL of the browser (honoring the path prefix of a reverse proxy), unless
    loopback or one of them, each shown with its base URL, or else (with a label prefix) with its
    full link  */
const qrImages = async (info: Info, prefix: string, link: (url: string) => string): Promise<QrCode[]> => {
    const current  = new URL(".", window.location.href)
    current.search = ""
    const loopback = /^127\./.test(current.hostname) || current.hostname === "[::1]" || current.hostname === "localhost"
    const bases    = [ { label: "Direct", url: info.directUrl }, { label: "Tunnel", url: info.tunnelUrl } ]
    if (!loopback && bases.every(({ url }) => url === null || new URL(url).href !== current.href))
        bases.unshift({ label: "Current", url: current.href })
    return Promise.all(bases.flatMap(({ label, url }) => url !== null ? [ { label, url } ] : [])
        .map(async ({ label, url }) => ({
            label: prefix + label,
            url:   prefix !== "" ? link(url) : url.replace(/\/$/, ""),
            image: await QRCode.toDataURL(link(url),
                { margin: 1, color: { dark: "#000000ff", light: "#00000000" } })
        })))
}

/*  a confirmation dialog, in the markup of the confirmation dialogs of Excalidraw (like the one
    clearing the canvas), so it is styled like them, closed by the Escape key (not passed to
    Excalidraw) or a click outside of it (shared with the dashboard)  */
export const ConfirmDialog = (props: {
    theme:     Theme
    title:     string
    children:  ReactNode
    onCancel:  () => void
    onConfirm: () => void
}): ReactElement => (
    <div className={`excalidraw excalidraw-modal-container${props.theme === "dark" ? " theme--dark" : ""}`}>
        <div
            className="Modal Dialog confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            onKeyDown={(ev) => {
                if (ev.key === "Escape") {
                    ev.nativeEvent.stopImmediatePropagation()
                    ev.stopPropagation()
                    props.onCancel()
                }
            }}
        >
            <div className="Modal__background" onClick={props.onCancel} />
            <div className="Modal__content" style={{ "--max-width": "550px" } as CSSProperties} tabIndex={0}>
                <div className="Island">
                    <h2 id="confirm-dialog-title" className="Dialog__title">
                        <span className="Dialog__titleContent">{props.title}</span>
                    </h2>
                    <p>{props.children}</p>
                    <div className="confirm-dialog-buttons">
                        <button className="Dialog__action-button" type="button" onClick={props.onCancel}>
                            <div>Cancel</div>
                        </button>
                        <button
                            className="Dialog__action-button Dialog__action-button--danger"
                            type="button"
                            autoFocus={true}
                            onClick={props.onConfirm}
                        >
                            <div>Confirm</div>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </div>
)

/*  the overlay of the QR-Codes of the book or dashboard (or of a warning without any),
    closed by a click (shared with the dashboard)  */
export const QrOverlay = (props: { qrs: QrCode[], onClose: () => void }): ReactElement => (
    <div className="overlay" title="close QR-Codes" onClick={props.onClose}>
        {props.qrs.map((q) => (
            <div className="qr-card" key={q.label}>
                <div className="label">{q.label}</div>
                <img className="qr" src={q.image} alt={`QR-Code (${q.label})`} />
                <div className="url">{q.url}</div>
            </div>
        ))}
        {props.qrs.length === 0 && (
            <div className="qr-card">
                <div className="warning">
                    WARNING: service listens on a loopback address only and has no tunnel,
                    so it is unreachable from other devices
                </div>
            </div>
        )}
    </div>
)

/*  offer a blob as a download under a file name  */
const download = (blob: Blob, name: string): void => {
    const url  = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href     = url
    link.download = name
    link.click()
    window.setTimeout(() => { URL.revokeObjectURL(url) }, 60 * 1000)
}

/*  the settings of the AI generation of a book, remembered in the browser (per book)  */
const aiKey = (route: Route): string => `sketchbook-ai:${route.shelf}/${route.book}`
const readAiSettings = (route: Route): AiSettings => {
    const settings: AiSettings = { style: STYLES[0].id, theme: DEFAULT_THEME, models: {}, effort: DEFAULT_EFFORT, prompt: "" }
    try {
        const stored = JSON.parse(window.localStorage.getItem(aiKey(route)) ?? "{}") as Partial<AiSettings>
        return { ...settings, ...stored }
    }
    catch {
        return settings
    }
}
const writeAiSettings = (route: Route, settings: AiSettings): void => {
    try {
        window.localStorage.setItem(aiKey(route), JSON.stringify(settings))
    }
    catch {
        /*  ignore a browser denying the storage  */
    }
}

/*  the view of a book, remembered in the browser (per book): its last selected page and the
    viewport (scroll position and zoom level) of each of its pages  */
interface Viewport { x: number, y: number, zoom: number }
interface BookView { page?: number, viewports: Record<number, Viewport> }
const viewKey = (route: Route): string => `sketchbook-view:${route.shelf}/${route.book}`
const storedView = (key: string): BookView => {
    try {
        const stored = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Partial<BookView>
        return { viewports: {}, ...stored }
    }
    catch {
        return { viewports: {} }
    }
}

/*  the updates of the views not yet written into the browser (per book), written at most
    every VIEW_DELAY milliseconds (as the viewport changes on every scroll) and once hidden  */
const VIEW_DELAY = 500
const viewUpdates = new Map<string, ((view: BookView) => BookView)[]>()
let viewTimer: number | null = null
const pendingView = (key: string): BookView =>
    (viewUpdates.get(key) ?? []).reduce((view, update) => update(view), storedView(key))
const writeViews = (): void => {
    if (viewTimer !== null) {
        window.clearTimeout(viewTimer)
        viewTimer = null
    }
    for (const key of viewUpdates.keys()) {
        try {
            window.localStorage.setItem(key, JSON.stringify(pendingView(key)))
        }
        catch {
            /*  ignore a browser denying the storage  */
        }
    }
    viewUpdates.clear()
}
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden")
        writeViews()
})
window.addEventListener("pagehide", writeViews)
const readView = (route: Route): BookView =>
    pendingView(viewKey(route))
const updateView = (route: Route, update: (view: BookView) => BookView): void => {
    const key     = viewKey(route)
    const updates = viewUpdates.get(key) ?? []
    updates.push(update)
    viewUpdates.set(key, updates)
    if (viewTimer === null)
        viewTimer = window.setTimeout(writeViews, VIEW_DELAY)
}

/*  follow a renumbering of the pages by this client in the remembered viewports of the book,
    by mapping each page to its new number (or to 0 for a removed page)  */
const renumberView = (route: Route, renumber: (page: number) => number): void => {
    updateView(route, (view) => ({ ...view, viewports: Object.fromEntries(Object.entries(view.viewports)
        .flatMap(([ page, viewport ]) => {
            const to = renumber(Number(page))
            return to > 0 ? [ [ to, viewport ] as const ] : []
        })) }))
}

/*  the version of a scene: of its elements and of the canvas settings stored with it (grid and
    background), so that a change of these settings alone is saved, too  */
const sceneVersion = (elements: readonly ExcalidrawElement[],
    appState: Pick<AppState, "gridModeEnabled" | "gridSize" | "gridStep" | "viewBackgroundColor">): string =>
    [ hashElementsVersion(elements), appState.gridModeEnabled, appState.gridSize,
        appState.gridStep, appState.viewBackgroundColor ].join(":")

/*  determine whether an element is part of the preview of an attachment (by its tag)  */
const isAttachment = (el: ExcalidrawElement): boolean =>
    (el.customData as { sketchbook?: unknown } | undefined)?.sketchbook === ATTACHMENT_TAG.sketchbook

/*  the kind of a piece of the cut preview of an attachment (also tagged as the preview), where
    a background stays locked on the explosion of the pieces  */
type PieceKind = PieceTag["piece"]
const pieceOf = (el: ExcalidrawElement): PieceKind | undefined =>
    isAttachment(el) ? (el.customData as Partial<PieceTag>).piece : undefined

/*  the minimum share of the width and height of the preview of an attachment covered by a
    piece of it which makes it a background  */
const BACKGROUND_SHARE = 0.95

/*  a random id of an element, a group, or a file (also outside of a secure context)  */
const randomId = (): string =>
    Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => b.toString(16).padStart(2, "0")).join("")

/*  cut the locked preview of an SVG attachment among the elements of a page into its pieces,
    each an image at its original place and stacking order, still inside its frame, with a
    background locked, and the other pieces nested into the groups of the SVG (holding at least
    two of them) and either assembled (all of them grouped, so they move as a whole, or by
    group within it) or exploded (movable by group), replacing the preview (marked as deleted,
    so the replacement can be undone), or null without such a preview  */
const cutPreview = async (elements: readonly ExcalidrawElement[], attachment: Blob,
    assembled: boolean): Promise<{ elements: ExcalidrawElement[], files: BinaryFileData[] } | null> => {
    const image = elements.find((el) => el.type === "image" && !el.isDeleted && el.locked
        && isAttachment(el) && pieceOf(el) === undefined)
    if (image?.type !== "image" || !attachment.type.startsWith("image/svg"))
        return null
    const pieces = await explodeSvg(await attachment.text(), image.width, image.height)
    if (pieces.length === 0)
        return null
    const now     = Date.now()
    const groupId = randomId()
    const kinds   = pieces.map((p): PieceKind => p.width >= image.width * BACKGROUND_SHARE
        && p.height >= image.height * BACKGROUND_SHARE ? "background" : "content")

    /*  the ids of the groups of the SVG holding at least two content pieces  */
    const members = new Map<string, number>()
    pieces.forEach((p, i) => {
        if (kinds[i] === "content")
            for (const group of p.groups)
                members.set(group, (members.get(group) ?? 0) + 1)
    })
    const groupIds = new Map([ ...members ].filter(([ , n ]) => n > 1).map(([ group ]) => [ group, randomId() ]))

    /*  the pieces as images (each with its own file) at the place of the preview  */
    const files: BinaryFileData[] = []
    const parts = pieces.map((p, i): ExcalidrawImageElement => {
        const fileId = randomId() as FileId
        const kind   = kinds[i]
        files.push({ id: fileId, mimeType: "image/svg+xml", dataURL: p.dataURL as DataURL, created: now })
        return {
            ...image,
            id:            randomId(),
            fileId,
            x:             image.x + p.x,
            y:             image.y + p.y,
            width:         p.width,
            height:        p.height,
            scale:         [ 1, 1 ],
            crop:          null,
            locked:        kind === "background",
            index:         null,
            groupIds:      kind === "content" ? [ ...p.groups.flatMap((group) => groupIds.get(group) ?? []).reverse(),
                ...(assembled ? [ groupId ] : []) ] : [],
            boundElements: null,
            customData:    { ...ATTACHMENT_TAG, piece: kind, index: p.path, box: [ p.x, p.y, p.width, p.height ],
                origin: [ image.x, image.y ] } satisfies PieceTag,
            seed:          Math.floor(Math.random() * 2 ** 31),
            version:       1,
            versionNonce:  Math.floor(Math.random() * 2 ** 31),
            updated:       now
        }
    })
    return {
        elements: elements.flatMap<ExcalidrawElement>((el) => el === image ? [ newElementWith(el, { isDeleted: true }), ...parts ] : [ el ]),
        files
    }
}

/*  the rich client: a panel with the sidebar (info, page tiles, and add tab) next to the
    editor (the Excalidraw canvas of the current page, which is saved automatically)  */
export const Panel = (): ReactElement => {
    const route = useMemo(() => parseRoute(window.location.hash), [])
    const api   = useMemo(() => new Api(route), [ route ])

    const [ pages,    setPages    ] = useState<Page[]>([])
    const [ current,  setCurrent  ] = useState(0)
    const [ scene,    setScene    ] = useState<{ key: number, data: ExcalidrawInitialDataState } | null>(null)
    const [ tiles,    setTiles    ] = useState<Record<number, string>>({})
    const [ info,     setInfo     ] = useState<Info | null>(null)
    const [ qrs,      setQrs      ] = useState<QrCode[] | null>(null)
    const [ theme,    setTheme    ] = useState<Theme>(initialTheme)
    const [ error,    setError    ] = useState("")
    const [ removal,  setRemoval  ] = useState<Page | null>(null)
    const [ clearing, setClearing ] = useState(false)
    const [ incoming, setIncoming ] = useState<File | null>(null)
    const [ gone,     setGone     ] = useState(false)
    const [ clip,     setClip     ] = useState<BookRef | null>(readClip)
    const [ attached, setAttached ] = useState<Blob | null>(null)
    const [ pending,  setPending  ] = useState<File | null>(null)
    const [ stamp,    setStamp    ] = useState(0)
    const [ running,  setRunning  ] = useState(false)
    const [ aiConfig, setAiConfig ] = useState<AiSettings>(() => readAiSettings(route))
    const [ bare,     setBare     ] = useState(false)

    /*  the mutable state used by the callbacks: the Excalidraw API, the pages, the current page,
        the scene version and the scene JSON last loaded or saved, the autosave timer, whether
        a local edit is pending (and announced to an embedding page), whether a pointer is
        pressed (other than by its secondary button), the number of creations, deletions, and
        moves of pages caused by this client (which it already followed itself), the pages of
        the saves by this client (whose updates it shows already), the queues of the change
        events, of the saves, and of the additions of pages, the time of the last start and the
        timer of a local preview, whether it is rendering or, after that, has to be rendered
        again, whether the book is removed, the renderings shown in the tiles (unless a local
        preview), whether they were refreshed from the service already (superseding the cached
        ones), the abort of a running AI generation, and whether the book is opened through a
        read-only share  */
    const excalidraw = useRef<ExcalidrawImperativeAPI | null>(null)
    const pagesRef   = useRef<Page[]>([])
    const currentRef = useRef(0)
    const version    = useRef("")
    const lastJson   = useRef("")
    const timer      = useRef<number | null>(null)
    const dirty      = useRef(false)
    const announced  = useRef(false)
    const pressed    = useRef(false)
    const local      = useRef(0)
    const echoes     = useRef<number[]>([])
    const queue      = useRef(Promise.resolve())
    const saving     = useRef(Promise.resolve())
    const adding     = useRef(Promise.resolve())
    const previewed  = useRef(0)
    const deferred   = useRef<number | null>(null)
    const previewing = useRef(false)
    const repreview  = useRef(false)
    const removed    = useRef(false)
    const shownPngs  = useRef(new Map<number, Blob>())
    const refreshed  = useRef(false)
    const generation = useRef<AbortController | null>(null)
    const viewOnly   = useRef(false)
    const guest      = (info?.share ?? null) !== null
    const readOnly   = guest && info?.share?.mode !== "read-write"

    /*  run an action, reporting its failure  */
    const run = (action: () => Promise<void>): void => {
        action().then(() => { setError("") }).catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err))
        })
    }

    /*  show renderings in the tiles of some pages  */
    const showTiles = (pngs: (readonly [ number, Blob ])[]): void => {
        for (const page of [ ...shownPngs.current.keys() ])
            if (page > pagesRef.current.length)
                shownPngs.current.delete(page)
        for (const [ page, png ] of pngs)
            shownPngs.current.set(page, png)
        const urls = pngs.map(([ page, png ]) => [ page, URL.createObjectURL(png) ] as const)
        setTiles((old) => {
            /*  keep only the tiles of existing pages, releasing those of pages gone meanwhile  */
            const next: Record<number, string> = {}
            for (const [ page, url ] of Object.entries(old)) {
                if (Number(page) <= pagesRef.current.length)
                    next[Number(page)] = url
                else
                    URL.revokeObjectURL(url)
            }
            for (const [ page, url ] of urls) {
                if (next[page] !== undefined)
                    URL.revokeObjectURL(next[page])
                next[page] = url
            }
            return next
        })
    }

    /*  show the cached tiles of the pages at once, unless refreshed from the service already  */
    const cachedTiles = async (list: Page[]): Promise<void> => {
        const cached = await Promise.all(list.map((p) => cachedTile(tileKey(route.shelf, route.book, p.page))))
        if (!refreshed.current)
            showTiles(list.flatMap((p, i) => cached[i] !== null ? [ [ p.page, cached[i].png ] as const ] : []))
    }

    /*  refresh the tiles of some or all pages (caching them, but replacing only the changed ones
        in the display), except the one of the current page while a local edit is pending,
        as its local preview is newer then  */
    const refreshTiles = async (list: Page[]): Promise<void> => {
        if (dirty.current)
            list = list.filter((p) => p.page !== currentRef.current)
        const pngs = await Promise.all(list.map((p) => api.png(p.page)))
        for (const [ i, p ] of list.entries())
            cacheTile(tileKey(route.shelf, route.book, p.page), pngs[i]).catch(() => {
                /*  ignore a failing cache, as it only speeds up the display  */
            })
        const same = await Promise.all(list.map((p, i) => {
            const shown = shownPngs.current.get(p.page)
            return shown !== undefined ? samePng(shown, pngs[i]) : Promise.resolve(false)
        }))
        refreshed.current = true
        showTiles(list.flatMap((p, i) => !same[i] ? [ [ p.page, pngs[i] ] as const ] : []))
    }

    /*  refresh the list of pages  */
    const refreshPages = async (): Promise<Page[]> => {
        const list = await api.pages()
        pagesRef.current = list
        setPages(list)
        return list
    }

    /*  show a page in the canvas, from its scene JSON (re-mounting the canvas), at its remembered
        viewport (else, or on request, fitted to its content), with the thinnest stroke width for
        all tools (instead of the "bold" one of Excalidraw), as long as not chosen otherwise (as
        the scene does not store it)  */
    const show = (page: number, json: string, fit = false): void => {
        const data     = JSON.parse(json) as { elements?: ExcalidrawElement[], appState?: Partial<AppState>, files?: BinaryFiles }
        const viewport = !fit ? readView(route).viewports[page] : undefined
        const restored = viewport !== undefined ? { scrollX: viewport.x, scrollY: viewport.y,
            zoom: { value: viewport.zoom } as AppState["zoom"] } : {}
        version.current    = sceneVersion(data.elements ?? [], restoreAppState(data.appState, null))
        lastJson.current   = json
        currentRef.current = page
        setCurrent(page)
        setScene((old) => ({
            key:  (old?.key ?? 0) + 1,
            data: { elements: data.elements ?? [], appState: { currentItemStrokeWidth: 1, ...data.appState, ...restored },
                files: data.files ?? {}, scrollToContent: viewport === undefined }
        }))
    }

    /*  remember the viewport of the current page, as changed by the user or on showing the page  */
    const onScroll = (x: number, y: number, zoom: number): void => {
        const page = currentRef.current
        if (page > 0)
            updateView(route, (view) => ({ ...view, viewports: { ...view.viewports, [page]: { x, y, zoom } } }))
    }

    /*  save the current page (scene and rendering), if a local edit is pending
        (but never for a removed book, as the save would re-create it, or a read-only share)  */
    const store = async (): Promise<void> => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current)
            timer.current = null
        }
        const editor = excalidraw.current
        if (editor === null || !dirty.current || removed.current || viewOnly.current)
            return
        dirty.current = false
        try {
            const json = serializeAsJSON(editor.getSceneElements(), editor.getAppState(), editor.getFiles(), "local")
            const png  = await renderPng(editor)
            const svg  = await renderSvg(editor)

            /*  determine the page only after the renderings, as a change by another client
                may have shifted it meanwhile, and expect the change event of its update
                (which may arrive before the save completes)  */
            const page = currentRef.current
            lastJson.current = json
            echoes.current.push(page)
            await api.save(page, json, png, svg).catch((err: unknown) => {
                const i = echoes.current.lastIndexOf(page)
                if (i >= 0)
                    echoes.current.splice(i, 1)
                throw err
            })
            cacheTile(tileKey(route.shelf, route.book, page), png).catch(() => {
                /*  ignore a failing cache, as it only speeds up the display  */
            })
            if (!dirty.current)
                announced.current = false
            notify("saved", { page })
        }
        catch (err: unknown) {
            dirty.current = true
            notify("error", { page: currentRef.current, message: err instanceof Error ? err.message : String(err) })
            throw err
        }
    }

    /*  announce a pending local edit to an embedding page (once until it is saved)  */
    const announce = (): void => {
        if (announced.current)
            return
        announced.current = true
        notify("dirty", { page: currentRef.current })
    }

    /*  save the current page after any save still in progress (so none overtakes a removal or move)  */
    const save = (): Promise<void> => {
        saving.current = saving.current.then(store, store)
        return saving.current
    }
    const saveRef = useRef(save)
    saveRef.current = save

    /*  render the current canvas locally into the tile of the current page, coalescing the
        changes during a rendering into one subsequent rendering  */
    const preview = async (): Promise<void> => {
        const editor = excalidraw.current
        if (editor === null)
            return
        if (previewing.current) {
            repreview.current = true
            return
        }
        previewing.current = true
        try {
            const page = currentRef.current
            const png  = await renderPng(editor, PREVIEW_SIZE)
            const url  = URL.createObjectURL(png)
            shownPngs.current.delete(page)
            setTiles((old) => {
                if (old[page] !== undefined)
                    URL.revokeObjectURL(old[page])
                return { ...old, [page]: url }
            })
        }
        finally {
            previewing.current = false
            if (repreview.current) {
                repreview.current = false
                run(preview)
            }
        }
    }

    /*  schedule a local preview, at most one per interval (it renders the canvas as of its start)  */
    const schedulePreview = (): void => {
        if (deferred.current !== null)
            return
        const wait = Math.max(0, previewed.current + PREVIEW_INTERVAL - Date.now())
        deferred.current = window.setTimeout(() => {
            deferred.current  = null
            previewed.current = Date.now()
            run(preview)
        }, wait)
    }

    /*  track the changes of the canvas, previewing them throttled and saving after the inactivity
        delay, but during a stroke or drag of the pointer only at its end, to keep the pointer
        events (especially those of a pen) free of the costly renderings (where the pressed
        pointer is tracked by itself, as Excalidraw keeps it "down" after a secondary button
        press, i.e., during its context menu), and follow the view and Zen modes of Excalidraw,
        which slide the sidebar out (except the view mode of a read-only share, which is permanent)  */
    const onChange = (elements: readonly ExcalidrawElement[], appState: AppState): void => {
        setBare((appState.viewModeEnabled && !viewOnly.current) || appState.zenModeEnabled)
        const v = sceneVersion(elements, appState)
        if (v === version.current)
            return
        if ((appState.cursorButton === "down" && pressed.current) || appState.newElement !== null) {
            dirty.current = true
            announce()
            if (timer.current !== null) {
                window.clearTimeout(timer.current)
                timer.current = null
            }
            if (deferred.current !== null) {
                window.clearTimeout(deferred.current)
                deferred.current = null
            }
            return
        }
        version.current = v
        dirty.current   = true
        announce()
        schedulePreview()
        if (timer.current !== null)
            window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => { run(save) }, AUTOSAVE_DELAY)
    }

    /*  the location hash of a page of the book  */
    const pageHash = (page: number): string => clientHash(route.shelf, route.book, String(page))

    /*  show a page navigated to by the user, recording it in the history of the browser  */
    const visit = async (page: number): Promise<void> => {
        show(page, await api.scene(page))
        if (parseRoute(window.location.hash).page !== page)
            window.history.pushState(null, "", pageHash(page))
    }

    /*  select a page, saving the current one first  */
    const select = async (page: number): Promise<void> => {
        await save()
        await visit(page)
    }

    /*  perform a creation, deletion, or move of a page, counting it as caused by this client
        (unless it fails, as then no change event follows), reporting its result  */
    const perform = async <T,>(action: () => Promise<T>): Promise<T> => {
        local.current++
        try {
            return await action()
        }
        catch (err: unknown) {
            local.current--
            throw err
        }
    }

    /*  add a new, empty page after the last one and select it, after any addition still in
        progress (so two quick additions do not pick the same page)  */
    const add = (): Promise<void> => {
        const append = async (): Promise<void> => {
            await save()
            const page = pagesRef.current.length + 1
            const png  = await blankPng()
            await perform(() => api.save(page, EMPTY_SCENE, png, BLANK_SVG))
            await refreshTiles(await refreshPages())
            await visit(page)
        }
        adding.current = adding.current.then(append, append)
        return adding.current
    }

    /*  clear the canvas (after its confirmation) like Excalidraw does it, by marking all
        elements as deleted, as an undoable change (which the autosave then picks up)  */
    const clear = (): void => {
        setClearing(false)
        const editor = excalidraw.current
        if (editor === null)
            return
        editor.updateScene({
            elements:      editor.getSceneElementsIncludingDeleted().map((el) => newElementWith(el, { isDeleted: true })),
            captureUpdate: CaptureUpdateAction.IMMEDIATELY
        })
    }

    /*  remove a page (after its confirmation), following the shift of the current page at once
        (so no autosave meanwhile writes into another page), and, if the current page itself was
        removed, select its successor (or else its predecessor)  */
    const remove = async (page: number): Promise<void> => {
        setRemoval(null)
        await save()
        await perform(() => api.remove(page))
        renumberView(route, (p) => p === page ? 0 : p > page ? p - 1 : p)
        const hit = currentRef.current === page
        if (currentRef.current > page) {
            currentRef.current--
            setCurrent(currentRef.current)
        }
        const list = await refreshPages()
        await refreshTiles(list)
        if (hit && currentRef.current === page) {
            dirty.current = false
            const next = Math.min(page, list.length)
            show(next, await api.scene(next))
        }
    }

    /*  mark the book as removed (by another client), dropping a pending local edit  */
    const vanish = (): void => {
        removed.current = true
        dirty.current   = false
        if (timer.current !== null) {
            window.clearTimeout(timer.current)
            timer.current = null
        }
        setGone(true)
    }

    /*  set or (if empty) remove the alias of a page  */
    const rename = async (page: number, alias: string): Promise<void> => {
        if (alias === (pagesRef.current.find((p) => p.page === page)?.alias ?? ""))
            return
        await save()
        await api.patch(page, { alias: alias !== "" ? alias : null })
        await refreshPages()
    }

    /*  follow the insertion of a page by this client in the remembered viewports and, before
        (or at) the current page, at once (so no autosave meanwhile writes into another page)  */
    const inserted = (page: number): void => {
        if (page > 0)
            renumberView(route, (p) => p >= page ? p + 1 : p)
        if (page > 0 && page <= currentRef.current) {
            currentRef.current++
            setCurrent(currentRef.current)
        }
    }

    /*  clone a page (directly after it) and select the copy  */
    const clone = async (page: number): Promise<void> => {
        await save()
        const cloned = (await perform(() => api.clone(page))).page ?? page
        inserted(cloned)
        await refreshTiles(await refreshPages())
        await visit(cloned)
    }

    /*  copy a page into the clipboard  */
    const copy = (page: number): void => {
        writeClip({ shelf: route.shelf, book: route.book, page })
    }

    /*  paste the page of the clipboard (directly after its original within this book,
        else after the last page) and select it  */
    const paste = async (): Promise<void> => {
        const from = readClip()
        if (from?.page === undefined)
            return
        const source = api.of(from.shelf, from.book)
        const page   = from.page
        await save()
        const pasted = (await perform(() => source.clone(page, { shelf: route.shelf, book: route.book }))).page ?? 0
        inserted(pasted)
        await refreshTiles(await refreshPages())
        await visit(pasted)
    }

    /*  move a page to another position, keeping the current page selected (following its shift
        at once, so no autosave meanwhile writes into another page)  */
    const move = async (page: number, to: number): Promise<void> => {
        await save()
        await perform(() => api.patch(page, { page: to }))
        renumberView(route, (p) => shiftedPage(p, page, to))
        currentRef.current = shiftedPage(currentRef.current, page, to)
        setCurrent(currentRef.current)
        await refreshTiles(await refreshPages())
    }

    /*  export the current page (saved first) as a download, named after the book and the page,
        where a page still lacking its SVG rendering (as saved before its introduction) is saved
        once more, so the SVG and the PDF (generated from it) can be exported  */
    const exportPage = async (format: ExportFormat): Promise<void> => {
        await save()
        const page = pagesRef.current.find((p) => p.page === currentRef.current)
        if (page === undefined)
            return
        let blob = format === "png" ? null : await api.file(page.page, "svg").catch(() => null)
        if (format !== "png" && blob === null && !viewOnly.current) {
            dirty.current = true
            await save()
        }
        if (format !== "svg" || blob === null)
            blob = await api.file(page.page, format)
        download(blob, `${route.book}-${page.page}${page.alias !== undefined ? `-${page.alias}` : ""}.${format}`)
    }

    /*  import an SVG or PNG file into the current page (saved first), replacing its content
        (converted and rendered by the service), and show the imported page  */
    const importPage = async (file: File): Promise<void> => {
        setIncoming(null)
        await save()
        const page = currentRef.current
        const type = /\.svg$/i.test(file.name) ? "image/svg+xml" : /\.png$/i.test(file.name) ? "image/png" : file.type
        await api.import(page, new Blob([ file ], { type }))
        show(page, await api.scene(page), true)
    }

    /*  import a file into the current page, after its confirmation unless the page is empty  */
    const requestImport = (file: File): void => {
        if ((excalidraw.current?.getSceneElements().length ?? 0) > 0)
            setIncoming(file)
        else
            run(() => importPage(file))
    }

    /*  export all pages of the book (with the current page saved first) as a PDF download  */
    const exportBook = async (): Promise<void> => {
        await save()
        download(await api.pdf(), `${route.book}.pdf`)
    }

    /*  offer the attachment of the current page as a download, named after the book and the page  */
    const downloadAttachment = (): void => {
        const page = pagesRef.current.find((p) => p.page === currentRef.current)
        if (attached === null || page === undefined)
            return
        download(attached, `${route.book}-${page.page}${page.alias !== undefined ? `-${page.alias}` : ""}@.` +
            (attached.type.startsWith("image/svg") ? "svg" : "png"))
    }

    /*  store an SVG or PNG file as the attachment of the current page (saved first), whose
        preview then replaces its content, and show the page with its preview  */
    const attachPage = async (file: File): Promise<void> => {
        setPending(null)
        await save()
        const page = currentRef.current
        const type = /\.svg$/i.test(file.name) ? "image/svg+xml" : /\.png$/i.test(file.name) ? "image/png" : file.type
        await api.attach(page, new Blob([ file ], { type }))
        show(page, await api.scene(page), true)
        setAttached(await api.attachment(page))
    }

    /*  attach a file to the current page, after its confirmation unless the page is empty  */
    const requestAttach = (file: File): void => {
        if ((excalidraw.current?.getSceneElements().length ?? 0) > 0)
            setPending(file)
        else
            run(() => attachPage(file))
    }

    /*  remove the attachment of the current page (saved first) and its preview from the canvas
        (as an undoable change, which the autosave then picks up), keeping all other elements,
        also those drawn into the frame of the preview  */
    const detachPage = async (): Promise<void> => {
        await save()
        await api.detach(currentRef.current)
        setAttached(null)
        const editor = excalidraw.current
        if (editor === null)
            return
        const elements = editor.getSceneElementsIncludingDeleted()
        const frames   = new Set(elements.filter((el) => el.type === "frame" && isAttachment(el)).map((el) => el.id))
        editor.updateScene({
            elements:      elements.map((el) => isAttachment(el) ? newElementWith(el, { isDeleted: true }) :
                el.frameId !== null && frames.has(el.frameId) ? newElementWith(el, { frameId: null }) : el),
            captureUpdate: CaptureUpdateAction.IMMEDIATELY
        })
    }

    /*  explode the preview of the SVG attachment of the current page into its pieces (movable
        by their groups, except a background): remove the outermost group shared by all its pieces
        (the one of the assembled pieces), or else cut its locked preview into them (as an undoable
        change, which the autosave then picks up)  */
    const explodePage = async (): Promise<void> => {
        const editor = excalidraw.current
        if (editor === null)
            return
        const elements = editor.getSceneElementsIncludingDeleted()
        const content  = elements.filter((el) => !el.isDeleted && pieceOf(el) === "content")
        const outer    = content[0]?.groupIds.at(-1)
        if (outer !== undefined && content.every((el) => el.groupIds.at(-1) === outer)) {
            const shared = new Set(content)
            editor.updateScene({
                elements:      elements.map((el) => shared.has(el) ? newElementWith(el, { groupIds: el.groupIds.slice(0, -1) }) : el),
                captureUpdate: CaptureUpdateAction.IMMEDIATELY
            })
            return
        }
        const cut = attached !== null ? await cutPreview(elements, attached, false) : null
        if (cut === null)
            throw new Error("no unexploded preview of an SVG attachment on this page")
        editor.addFiles(cut.files)
        editor.updateScene({ elements: cut.elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
    }

    /*  assemble the pieces of the preview of the SVG attachment of a page into its scene JSON
        (dropping the replaced preview), or null without such a preview  */
    const assemble = async (page: number, json: string): Promise<string | null> => {
        const attachment = await api.attachment(page)
        const data       = JSON.parse(json) as { elements?: ExcalidrawElement[], files?: BinaryFiles }
        const cut        = attachment !== null ? await cutPreview(data.elements ?? [], attachment, true) : null
        if (cut === null)
            return null
        return JSON.stringify({ ...data, elements: cut.elements.filter((el) => !el.isDeleted),
            files: { ...data.files, ...Object.fromEntries(cut.files.map((f) => [ f.id, f ])) } })
    }

    /*  generate the new content of the current page (saved first) by the AI agent of the service,
        in the selected built-in or own style (else the first built-in one), into the page itself
        or a new page appended to the book (whose creation is caused by this client, so it never
        shifts the shown page), and show this page with the preview of the generated attachment
        assembled from its pieces (saved soon), where the generated content supersedes a local
        edit of the page made meanwhile, and a cancellation is no failure  */
    const generate = async (append: boolean): Promise<void> => {
        await save()
        const controller = new AbortController()
        generation.current = controller
        setRunning(true)
        try {
            const model   = aiConfig.models[info?.agent ?? ""]?.trim() ?? ""
            const own     = readStyles().find((s) => s.id === aiConfig.style)
            const style   = own !== undefined ? { label: own.label, format: own.format, data: own.data } :
                STYLES.some((s) => s.id === aiConfig.style) ? aiConfig.style : STYLES[0].id
            const request = (): Promise<Page> => api.generate(currentRef.current, {
                style,
                theme:  aiConfig.theme,
                prompt: aiConfig.prompt,
                append,
                ...(model !== "" ? { model } : {}),
                effort: aiConfig.effort
            }, controller.signal)
            const { page } = await (append ? perform(request) : request())
            if (append)
                await refreshTiles(await refreshPages())
            else {
                if (page === currentRef.current) {
                    dirty.current = false
                    if (timer.current !== null) {
                        window.clearTimeout(timer.current)
                        timer.current = null
                    }
                }
                await refreshTiles(pagesRef.current.filter((p) => p.page === page))
            }
            if (page !== currentRef.current)
                await save()
            const json      = await api.scene(page)
            const assembled = await assemble(page, json)
            show(page, assembled ?? json, true)
            if (assembled !== null) {
                dirty.current = true
                announce()
                if (timer.current !== null)
                    window.clearTimeout(timer.current)
                timer.current = window.setTimeout(() => { run(save) }, AUTOSAVE_DELAY)
            }
        }
        catch (err: unknown) {
            if (!controller.signal.aborted)
                throw err
        }
        finally {
            generation.current = null
            setRunning(false)
        }
    }

    /*  change the settings of the AI generation, remembering them for the book  */
    const configureAi = (settings: AiSettings): void => {
        setAiConfig(settings)
        writeAiSettings(route, settings)
    }

    /*  switch between the light and the dark theme (of both the sidebar and the editor)  */
    const toggleTheme = (): void => {
        const next = theme === "dark" ? "light" : "dark"
        applyTheme(next, true)
        setTheme(next)
    }

    /*  process a change of the book (unless caused by this client): refresh the tiles, follow a
        foreign creation, deletion, or move shifting the current page, and reload a foreign change
        of the current page, but only if no local edit is pending (otherwise the next autosave
        overwrites it), follow a renaming of the book (dropping a pending local edit, as its save
        would re-create the book under its old name), and ignore all changes once the book is
        removed  */
    const onEvent = async (change: Change | null): Promise<void> => {
        if (change?.op === "remove" && change.to !== undefined && !removed.current) {
            removed.current = true
            dirty.current   = false
            window.location.hash = clientHash(route.shelf, change.to, String(currentRef.current))
        }
        else if (change?.op === "remove" && !removed.current)
            vanish()
        if (removed.current)
            return
        if (change === null || change.op !== "update" || (change.attachment === true && change.page === currentRef.current))
            setStamp((old) => old + 1)

        /*  skip the update of a save and the creation, deletion, or move of a page by this client,
            as it shows the saved page and refreshed the pages and tiles after its change already  */
        const echo = change?.op === "update" && change.attachment !== true ? echoes.current.indexOf(change.page) : -1
        if (echo >= 0) {
            echoes.current.splice(echo, 1)
            return
        }
        if (change !== null && change.op !== "update" && change.op !== "rename" && local.current > 0) {
            local.current--
            return
        }

        /*  follow a shift of the current page at once, before any refreshing, as the service
            has renumbered the pages already (so no autosave meanwhile writes into another page)  */
        if (change?.op === "delete" && change.page < currentRef.current) {
            currentRef.current--
            setCurrent(currentRef.current)
        }
        else if (change?.op === "delete" && change.page === currentRef.current)
            dirty.current = false
        else if (change?.op === "move" && change.from !== undefined) {
            currentRef.current = shiftedPage(currentRef.current, change.from, change.page)
            setCurrent(currentRef.current)
        }
        else if (change?.op === "create" && change.page > 0 && change.page <= currentRef.current) {
            currentRef.current++
            setCurrent(currentRef.current)
        }
        const list = await refreshPages()
        if (change?.op !== "rename")
            await refreshTiles(change?.op === "update" ? list.filter((p) => p.page === change.page) : list)

        /*  await a save in progress, as a reload during it would show a scene
            the save then overwrites  */
        await saving.current.catch(() => { /*  failure already reported by the caller of the save  */ })
        if (dirty.current || currentRef.current === 0 || (change?.op === "update" && change.page !== currentRef.current))
            return
        const cur  = currentRef.current
        const page = Math.min(cur, list.length)
        const json = await api.scene(page)
        if (dirty.current || currentRef.current !== cur)
            return
        if (page !== cur || json !== lastJson.current)
            show(page, json)
    }

    /*  serve the requests of an embedding page: "flush" saves a pending local edit right away
        (after any save still in progress) and replies "flushed" once all is saved, telling
        the embedding page "ready" first  */
    useEffect(() => {
        const unsubscribe = onRequest(async (request) => {
            if (request.type !== "flush")
                return { type: "unknown", id: request.id }
            return saveRef.current().then(() => ({ type: "flushed", id: request.id, ok: true }), (err: unknown) =>
                ({ type: "flushed", id: request.id, ok: false, message: err instanceof Error ? err.message : String(err) }))
        })
        notify("ready")
        return unsubscribe
    }, [])

    /*  open the book (only reading it through a read-only share, where the session of any
        share is led back to its book from any other one) and subscribe to its changes  */
    useEffect(() => {
        run(async () => {
            const about = await api.info()
            const share = about.share ?? null
            if (share !== null && (share.shelf !== route.shelf || share.book !== route.book)) {
                window.history.replaceState(null, "", clientHash(share.shelf, share.book, ""))
                window.location.reload()
                return
            }
            viewOnly.current = share !== null && share.mode !== "read-write"
            setInfo(about)
            const list = viewOnly.current ? await api.pages() : await api.open()
            pagesRef.current = list
            setPages(list)
            run(() => cachedTiles(list))
            const start = route.page ?? (route.alias !== undefined ?
                list.find((p) => p.alias === route.alias)?.page : readView(route).page) ?? 1
            const page  = list.some((p) => p.page === start) ? start : 1
            show(page, await api.scene(page))
            await refreshTiles(list)
        })

        /*  process the change events strictly one after another, reporting their failures  */
        const enqueue = (change: Change | null): void => {
            queue.current = queue.current.then(() => onEvent(change)).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : String(err))
            })
        }
        const unsubscribe = api.events((change) => { enqueue(change) }, () => {
            local.current  = 0
            echoes.current = []
            if (currentRef.current > 0)
                enqueue(null)
        })

        /*  save a pending edit once the client is hidden, and (after saving it) show the page of a
            changed route within the book (like on the back and forward buttons), else reload,
            but lead an embedded client back to its book (unless following its renaming)  */
        const onHide = (): void => {
            if (document.visibilityState === "hidden")
                run(save)
        }
        const onRoute = (): void => {
            const hash  = window.location.hash
            const next  = parseRoute(hash)
            const other = next.dashboard || next.shelf !== route.shelf || next.book !== route.book
            if (EMBEDDED && other && next.ticket === undefined && !removed.current) {
                window.history.replaceState(null, "", currentRef.current > 0 ?
                    pageHash(currentRef.current) : clientHash(route.shelf, route.book, ""))
                return
            }
            if (other || next.ticket !== undefined) {
                run(() => save().finally(() => { window.location.reload() }))
                return
            }
            run(async () => {
                await save()
                const target = next.page ?? (next.alias !== undefined ?
                    pagesRef.current.find((p) => p.alias === next.alias)?.page : readView(route).page) ?? 1
                const page   = pagesRef.current.some((p) => p.page === target) ? target : 1
                if (page !== currentRef.current)
                    show(page, await api.scene(page))
                if (window.location.hash === hash && next.page !== page)
                    window.history.replaceState(null, "", pageHash(page))
            })
        }

        /*  track the pressed pointer (in the capture phase, i.e., before Excalidraw)  */
        const onPress   = (ev: PointerEvent): void => { pressed.current = ev.button !== 2 }
        const onRelease = (): void => { pressed.current = false }
        document.addEventListener("visibilitychange", onHide)
        window.addEventListener("hashchange", onRoute)
        window.addEventListener("pointerdown", onPress, true)
        window.addEventListener("pointerup", onRelease, true)
        window.addEventListener("pointercancel", onRelease, true)
        window.addEventListener("blur", onRelease, true)
        const unwatch = watchClip(setClip)
        return () => {
            unsubscribe()
            unwatch()
            document.removeEventListener("visibilitychange", onHide)
            window.removeEventListener("hashchange", onRoute)
            window.removeEventListener("pointerdown", onPress, true)
            window.removeEventListener("pointerup", onRelease, true)
            window.removeEventListener("pointercancel", onRelease, true)
            window.removeEventListener("blur", onRelease, true)
        }
    }, [])

    /*  keep the page number of the location in step with the current page (also on its
        renumbering), without a history entry of its own, and remember it as the last selected
        page of the book  */
    useEffect(() => {
        if (current > 0 && parseRoute(window.location.hash).page !== current)
            window.history.replaceState(null, "", pageHash(current))
        if (current > 0)
            updateView(route, (view) => ({ ...view, page: current }))
    }, [ current ])

    /*  load the attachment of the current page, anew on every change of it or of the pages  */
    useEffect(() => {
        if (current === 0)
            return
        let valid = true
        api.attachment(current).then((blob) => {
            if (valid)
                setAttached(blob)
        }).catch(() => {
            if (valid)
                setAttached(null)
        })
        return () => { valid = false }
    }, [ current, stamp ])

    /*  show the QR-Codes of the book  */
    const showQrs = async (): Promise<void> => {
        const { info: latest, qrs: codes } = await qrCodes(api, route)
        setInfo(latest)
        setQrs(codes)
    }

    /*  show the QR-Codes of a share of the book, carrying its ticket instead of one of the
        service, and copy its first link into the clipboard (if the browser grants it)  */
    const showShare = async (share: Share): Promise<void> => {
        const latest = await api.info()
        const codes  = await qrImages(latest, `Share "${share.label}" (${share.mode}), `, (url) =>
            url.replace(/\/*$/, "/") + clientHash(share.shelf, share.book, "", share.id))
        setInfo(latest)
        setQrs(codes)
        if (codes.length > 0)
            navigator.clipboard?.writeText(codes[0].url).catch(() => {
                /*  ignore a browser denying the clipboard, as the links are shown anyway  */
            })
    }

    /*  create a share of the book and show its QR-Codes  */
    const createShare = async (opts: ShareOptions): Promise<void> => {
        await showShare(await api.share(opts))
    }

    /*  close the overlay of the QR-Codes also by the Escape key  */
    useEffect(() => {
        if (qrs === null)
            return
        const onKey = (ev: KeyboardEvent): void => {
            if (ev.key === "Escape")
                setQrs(null)
        }
        window.addEventListener("keydown", onKey, true)
        return () => { window.removeEventListener("keydown", onKey, true) }
    }, [ qrs ])

    /*  switch the theme also by the shortcut of Excalidraw (Alt+Shift+D, by the physical key,
        as Alt alters the character on macOS), which it disables itself with the theme given  */
    useEffect(() => {
        const onKey = (ev: KeyboardEvent): void => {
            const el = ev.target
            if (el instanceof HTMLElement && (el.isContentEditable || [ "INPUT", "TEXTAREA" ].includes(el.tagName)))
                return
            if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && ev.code === "KeyD") {
                ev.preventDefault()
                toggleTheme()
            }
        }
        window.addEventListener("keydown", onKey, true)
        return () => { window.removeEventListener("keydown", onKey, true) }
    }, [ theme ])

    /*  while the sidebar slides out or in (in the view and Zen modes of Excalidraw), and hence
        the canvas grows or shrinks at its left edge, scroll the canvas along on every frame of
        the transition, so the drawing stays in place on the screen  */
    const panel = useRef<HTMLDivElement | null>(null)
    useEffect(() => {
        const sidebar = panel.current?.querySelector(":scope > .sidebar") ?? null
        if (sidebar === null)
            return
        let edge  = sidebar.getBoundingClientRect().right
        let frame = 0
        const end = Date.now() + SLIDE_DURATION
        const step = (): void => {
            const right  = sidebar.getBoundingClientRect().right
            const editor = excalidraw.current
            if (right !== edge && editor !== null) {
                const state = editor.getAppState()
                editor.updateScene({ appState: { scrollX: state.scrollX - (right - edge) / state.zoom.value } })
            }
            edge = right
            if (Date.now() < end)
                frame = window.requestAnimationFrame(step)
        }
        frame = window.requestAnimationFrame(step)
        return () => { window.cancelAnimationFrame(frame) }
    }, [ bare ])

    /*  render the sidebar, the editor, the overlay of the QR-Codes, the confirmations,
        and the notice of a removed book  */
    return (
        <div className={`panel${bare ? " bare" : ""}`} ref={panel}>
            <Sidebar
                shelf={route.shelf}
                book={route.book}
                theme={theme}
                version={info?.version ?? ""}
                error={error}
                pages={pages}
                tiles={tiles}
                current={current}
                pastable={clip?.page !== undefined}
                guest={guest}
                pinned={guest || EMBEDDED}
                readOnly={readOnly}
                run={run}
                onInfo={() => api.bookInfo()}
                onShares={() => api.shares()}
                onShare={createShare}
                onShowShare={(share) => { run(() => showShare(share)) }}
                onRevoke={(id) => api.revoke(id)}
                onSelect={select}
                onAdd={add}
                onMove={move}
                onRename={rename}
                onClone={clone}
                onCopy={copy}
                onPaste={paste}
                onRemove={(page) => { setRemoval(page) }}
            />
            <Editor
                scene={scene}
                theme={theme}
                readOnly={readOnly}
                qrAvailable={info !== null && !guest}
                qrActive={qrs !== null}
                onApi={(editor) => { excalidraw.current = editor }}
                onChange={onChange}
                onScroll={onScroll}
                onExport={(format) => { run(() => exportPage(format)) }}
                onExportBook={() => { run(exportBook) }}
                onImport={requestImport}
                onToggleQrs={() => {
                    if (qrs !== null)
                        setQrs(null)
                    else
                        run(showQrs)
                }}
                onToggleTheme={toggleTheme}
                onClear={() => { setClearing(true) }}
                attachment={attached}
                agent={info?.agent ?? null}
                generating={running}
                aiSettings={aiConfig}
                onAiSettings={configureAi}
                onDownloadAttachment={downloadAttachment}
                onUploadAttachment={requestAttach}
                onRemoveAttachment={() => { run(detachPage) }}
                onExplodeAttachment={() => { run(explodePage) }}
                onGenerate={({ append }) => { run(() => generate(append)) }}
                onCancelGenerate={() => { generation.current?.abort() }}
            />
            {qrs !== null && <QrOverlay qrs={qrs} onClose={() => { setQrs(null) }} />}

            {/*  the confirmations of the removal of a page, of the clearing of the canvas,
                and of the import and the attachment into a non-empty page  */}
            {removal !== null && (
                <ConfirmDialog
                    theme={theme}
                    title="Remove page"
                    onCancel={() => { setRemoval(null) }}
                    onConfirm={() => { run(() => remove(removal.page)) }}
                >
                    This will remove page {removal.page}
                    {removal.alias !== undefined ? ` (${removal.alias})` : ""}.
                    Are you sure?
                </ConfirmDialog>
            )}
            {clearing && (
                <ConfirmDialog
                    theme={theme}
                    title="Clear canvas"
                    onCancel={() => { setClearing(false) }}
                    onConfirm={clear}
                >
                    This will clear the whole canvas. Are you sure?
                </ConfirmDialog>
            )}
            {incoming !== null && (
                <ConfirmDialog
                    theme={theme}
                    title="Import image"
                    onCancel={() => { setIncoming(null) }}
                    onConfirm={() => { run(() => importPage(incoming)) }}
                >
                    This will replace the whole content of page {current} with
                    the image &quot;{incoming.name}&quot;. Are you sure?
                </ConfirmDialog>
            )}
            {pending !== null && (
                <ConfirmDialog
                    theme={theme}
                    title="Attach image"
                    onCancel={() => { setPending(null) }}
                    onConfirm={() => { run(() => attachPage(pending)) }}
                >
                    This will replace the whole content of page {current} with
                    the preview of the attachment &quot;{pending.name}&quot;. Are you sure?
                </ConfirmDialog>
            )}

            {/*  the notice of the removed book (not closable), offering to re-create it empty
                (but not through a share)  */}
            {gone && (
                <div className="overlay gone">
                    <div className="notice-card">
                        <div className="label">Book removed</div>
                        <div>The book &quot;{route.book}&quot; was removed.</div>
                        {!guest && (
                            <button type="button" onClick={() => { window.location.reload() }}>
                                Re-create empty book
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}

