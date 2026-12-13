/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useRef, useState }           from "react"
import { flushSync }                             from "react-dom"
import type { CSSProperties, DragEvent,
    ReactElement, ReactNode }                    from "react"
import { Excalidraw, MainMenu,
    CaptureUpdateAction, exportToBlob,
    hashElementsVersion, newElementWith,
    serializeAsJSON }                            from "@excalidraw/excalidraw"
import type { AppState, BinaryFiles,
    ExcalidrawImperativeAPI,
    ExcalidrawInitialDataState }                 from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement,
    NonDeletedExcalidrawElement }                from "@excalidraw/excalidraw/element/types"
import QRCode                                    from "qrcode"

import { EMPTY_SCENE }                           from "../common/sketchbook-common"
import type { Page, Info, Change }               from "../common/sketchbook-common"
import { Api, parseRoute, routeUrl, shelfKind }  from "./sketchbook-api"
import logoLight                                 from "../../etc/sketchbook-logo-light.svg"
import logoDark                                  from "../../etc/sketchbook-logo-dark.svg"
import { applyTheme, initialTheme }              from "./sketchbook-theme"
import type { Theme }                            from "./sketchbook-theme"

/*  the inactivity in milliseconds after which the current page is saved  */
const AUTOSAVE_DELAY = 1000

/*  the maximum width or height in pixels of the local preview of the current page in its tile  */
const PREVIEW_SIZE = 400

/*  the disabled canvas actions of Excalidraw (also their keyboard shortcuts), as the pages
    live in the book: opening, saving, and exporting scenes, and saving images  */
const UI_OPTIONS = {
    canvasActions: { loadScene: false, saveToActiveFile: false, export: false as const, saveAsImage: false }
}

/*  a QR-Code of the book: the label and the base URL of its way to the service, and its image  */
interface QrCode {
    label: string
    url:   string
    image: string
}

/*  the icons of the QR-Code toggle and the theme toggle (at the top right of the canvas)  */
const QR_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
        <path d="M3 3h8v8H3zm2 2v4h4V5zM13 3h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zM13 13h2v2h-2zm4 0h4v2h-4zm-4 4h2v4h-2zm4 0h2v2h-2zm2 2h2v2h-2z" />
    </svg>
)
const SUN_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 7a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4zM4.2 5.6l1.4-1.4 2.8 2.8-1.4 1.4zM15.6 17l1.4-1.4 2.8 2.8-1.4 1.4zM4.2 18.4l2.8-2.8 1.4 1.4-2.8 2.8zM15.6 7l2.8-2.8 1.4 1.4-2.8 2.8z" />
    </svg>
)
const MOON_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
)

/*  the icon of the button clearing the canvas (the trash can of Excalidraw)  */
const TRASH_ICON = (
    <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d="M3.333 5.833h13.334M8.333 9.167v5M11.667 9.167v5M4.167 5.833l.833 10c0 .92.746 1.667 1.667 1.667h6.666c.92 0 1.667-.746 1.667-1.667l.833-10M7.5 5.833v-2.5c0-.46.373-.833.833-.833h3.334c.46 0 .833.373.833.833v2.5" />
    </svg>
)

/*  the custom type of a dragged page tile  */
const DRAG_TYPE = "application/x-sketchbook-page"

/*  the export of a scene into a PNG (typed here, as its declaration does not resolve)  */
const exportPng = exportToBlob as (opts: {
    elements:          readonly NonDeletedExcalidrawElement[]
    appState:          Partial<AppState>
    files:             BinaryFiles
    mimeType:          string
    maxWidthOrHeight?: number
}) => Promise<Blob>

/*  render a blank white PNG, as Excalidraw cannot export an empty scene  */
const blankPng = (): Promise<Blob> => new Promise((resolve, reject) => {
    const canvas  = document.createElement("canvas")
    canvas.width  = 1
    canvas.height = 1
    const context = canvas.getContext("2d")
    if (context !== null) {
        context.fillStyle = "#ffffff"
        context.fillRect(0, 0, 1, 1)
    }
    canvas.toBlob((blob) => {
        if (blob !== null)
            resolve(blob)
        else
            reject(new Error("failed to render blank PNG"))
    }, "image/png")
})

/*  a confirmation dialog, in the markup of the confirmation dialogs of Excalidraw (like the one
    clearing the canvas), so it is styled like them, closed by the Escape key (not passed to
    Excalidraw) or a click outside of it  */
const ConfirmDialog = (props: {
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

/*  the overlay of the QR-Codes of the book (or of a warning without any), closed by a click  */
const QrOverlay = (props: { qrs: QrCode[], onClose: () => void }): ReactElement => (
    <div className="overlay" title="close QR-Codes" onClick={props.onClose}>
        {props.qrs.map((q) => (
            <div className="qr-card" key={q.label}>
                <div className="label">{q.label}</div>
                <img className="qr" src={q.image} alt={`QR-Code of the book (${q.label})`} />
                <div className="url">{q.url}</div>
            </div>
        ))}
        {props.qrs.length === 0 && (
            <div className="qr-card">
                <div className="warning">
                    WARNING: service listens on a loopback address only and has no tunnel,
                    so the book is unreachable from other devices
                </div>
            </div>
        )}
    </div>
)

/*  the rich client: a panel with the info, the page tiles, and the add tab,
    next to the Excalidraw canvas of the current page, which is saved automatically  */
export const App = () => {
    const [ route ] = useState(() => parseRoute(window.location.hash))
    const [ api ]   = useState(() => new Api(route))

    const [ pages,    setPages    ] = useState<Page[]>([])
    const [ current,  setCurrent  ] = useState(0)
    const [ scene,    setScene    ] = useState<{ key: number, data: ExcalidrawInitialDataState } | null>(null)
    const [ tiles,    setTiles    ] = useState<Record<number, string>>({})
    const [ info,     setInfo     ] = useState<Info | null>(null)
    const [ qrs,      setQrs      ] = useState<QrCode[] | null>(null)
    const [ theme,    setTheme    ] = useState<Theme>(initialTheme)
    const [ error,    setError    ] = useState("")
    const [ dragged,  setDragged  ] = useState<number | null>(null)
    const [ target,   setTarget   ] = useState<number | null>(null)
    const [ editing,  setEditing  ] = useState<number | null>(null)
    const [ removal,  setRemoval  ] = useState<Page | null>(null)
    const [ clearing, setClearing ] = useState(false)

    /*  the input field of the alias of a page during its in-place editing  */
    const aliasInput = useRef<HTMLInputElement | null>(null)

    /*  start the in-place editing of the alias of a page, rendering and focusing its input field
        synchronously within the tap or click, as touch devices (especially iOS) show their
        on-screen keyboard only for a focus within a user gesture  */
    const editAlias = (page: number): void => {
        flushSync(() => { setEditing(page) })
        aliasInput.current?.focus()
    }

    /*  the mutable state used by the callbacks: the Excalidraw API, the pages, the current page,
        the scene version and the scene JSON last loaded or saved, the autosave timer, whether
        a local edit is pending, the number of creations, deletions, and moves of pages caused
        by this client (which it already followed itself), the queues of the change events and
        of the saves, and whether a local preview is rendering or, after that, has to be
        rendered again  */
    const excalidraw = useRef<ExcalidrawImperativeAPI | null>(null)
    const pagesRef   = useRef<Page[]>([])
    const currentRef = useRef(0)
    const version    = useRef(0)
    const lastJson   = useRef("")
    const timer      = useRef<number | null>(null)
    const dirty      = useRef(false)
    const local      = useRef(0)
    const queue      = useRef(Promise.resolve())
    const saving     = useRef(Promise.resolve())
    const previewing = useRef(false)
    const repreview  = useRef(false)

    /*  run an action, reporting its failure  */
    const run = (action: () => Promise<void>): void => {
        action().then(() => { setError("") }).catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err))
        })
    }

    /*  refresh the tiles of some or all pages, except the one of the current page
        while a local edit is pending, as its local preview is newer then  */
    const refreshTiles = async (list: Page[]): Promise<void> => {
        if (dirty.current)
            list = list.filter((p) => p.page !== currentRef.current)
        const urls = await Promise.all(list.map(async (p) => [ p.page, URL.createObjectURL(await api.png(p.page)) ] as const))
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

    /*  refresh the list of pages  */
    const refreshPages = async (): Promise<Page[]> => {
        const list = await api.pages()
        pagesRef.current = list
        setPages(list)
        return list
    }

    /*  show a page in the canvas, from its scene JSON (re-mounting the canvas)  */
    const show = (page: number, json: string): void => {
        const data = JSON.parse(json) as { elements?: ExcalidrawElement[], appState?: Partial<AppState>, files?: BinaryFiles }
        version.current    = hashElementsVersion(data.elements ?? [])
        lastJson.current   = json
        currentRef.current = page
        setCurrent(page)
        setScene((old) => ({
            key:  (old?.key ?? 0) + 1,
            data: { elements: data.elements ?? [], appState: data.appState ?? {}, files: data.files ?? {}, scrollToContent: true }
        }))
    }

    /*  save the current page (scene and rendering), if a local edit is pending  */
    const store = async (): Promise<void> => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current)
            timer.current = null
        }
        const editor = excalidraw.current
        if (editor === null || !dirty.current)
            return
        dirty.current = false
        try {
            const page     = currentRef.current
            const elements = editor.getSceneElements()
            const appState = editor.getAppState()
            const files    = editor.getFiles()
            const json     = serializeAsJSON(elements, appState, files, "local")
            const png      = elements.length > 0 ?
                await exportPng({ elements, appState: { ...appState, exportBackground: true }, files, mimeType: "image/png" }) :
                await blankPng()
            lastJson.current = json
            await api.save(page, json, png)
        }
        catch (err: unknown) {
            dirty.current = true
            throw err
        }
    }

    /*  save the current page after any save still in progress (so none overtakes a removal or move)  */
    const save = (): Promise<void> => {
        saving.current = saving.current.then(store, store)
        return saving.current
    }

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
            const page     = currentRef.current
            const elements = editor.getSceneElements()
            const appState = editor.getAppState()
            const files    = editor.getFiles()
            const png      = elements.length > 0 ?
                await exportPng({ elements, appState: { ...appState, exportBackground: true },
                    files, mimeType: "image/png", maxWidthOrHeight: PREVIEW_SIZE }) :
                await blankPng()
            const url = URL.createObjectURL(png)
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

    /*  track the changes of the canvas, previewing them instantly, saving after the inactivity
        delay, and keep the disabled library (which Excalidraw opens through its sidebar) and the
        disabled Mermaid-to-Excalidraw tool (which it opens through its text-to-diagram dialog) closed  */
    const onChange = (elements: readonly ExcalidrawElement[], appState: AppState): void => {
        if (appState.openSidebar?.name === "default" && appState.openSidebar.tab !== "search")
            excalidraw.current?.updateScene({ appState: { openSidebar: null } })
        if (appState.openDialog?.name === "ttd")
            excalidraw.current?.updateScene({ appState: { openDialog: null } })
        const v = hashElementsVersion(elements)
        if (v === version.current)
            return
        version.current = v
        dirty.current   = true
        run(preview)
        if (timer.current !== null)
            window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => { run(save) }, AUTOSAVE_DELAY)
    }

    /*  select a page, saving the current one first  */
    const select = async (page: number): Promise<void> => {
        await save()
        show(page, await api.scene(page))
    }

    /*  add a new, empty page after the last one and select it  */
    const add = async (): Promise<void> => {
        await save()
        const page = pagesRef.current.length + 1
        local.current++
        await api.save(page, EMPTY_SCENE, await blankPng())
        await refreshTiles(await refreshPages())
        show(page, await api.scene(page))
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

    /*  remove a page (after its confirmation) and select its successor (or else its predecessor)  */
    const remove = async (page: number): Promise<void> => {
        setRemoval(null)
        await save()
        local.current++
        await api.remove(page)
        const list = await refreshPages()
        await refreshTiles(list)
        const next = currentRef.current > page || currentRef.current > list.length ? currentRef.current - 1 : currentRef.current
        show(next, await api.scene(next))
    }

    /*  finish the in-place editing of the alias of a page, setting or (if empty) removing it  */
    const rename = async (page: number, alias: string): Promise<void> => {
        setEditing(null)
        if (alias === (pagesRef.current.find((p) => p.page === page)?.alias ?? ""))
            return
        await save()
        await api.patch(page, { alias: alias !== "" ? alias : null })
        await refreshPages()
    }

    /*  move a page to another position, keeping the current page selected  */
    const move = async (page: number, to: number): Promise<void> => {
        await save()
        local.current++
        await api.patch(page, { page: to })
        await refreshTiles(await refreshPages())
        const cur = currentRef.current
        currentRef.current = cur === page ? to : page < cur && to >= cur ? cur - 1 : page > cur && to <= cur ? cur + 1 : cur
        setCurrent(currentRef.current)
    }

    /*  switch between the light and the dark theme (of both the panel and the canvas)  */
    const toggleTheme = (): void => {
        const next = theme === "dark" ? "light" : "dark"
        applyTheme(next, true)
        setTheme(next)
    }

    /*  drag a tile, carrying its page and book as custom type (also across browser tabs)  */
    const onDragStart = (ev: DragEvent, page: number): void => {
        ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ shelf: route.shelf, book: route.book, page }))
        ev.dataTransfer.effectAllowed = "move"
        setDragged(page)
    }

    /*  accept only a dragged tile over a tile, marking the latter as the drop target  */
    const onDragOver = (ev: DragEvent, page: number): void => {
        if (!ev.dataTransfer.types.includes(DRAG_TYPE))
            return
        ev.preventDefault()
        ev.dataTransfer.dropEffect = "move"
        setTarget(page)
    }

    /*  drop a dragged tile of the same book onto a tile, moving its page to the position of the latter  */
    const onDrop = (ev: DragEvent, page: number): void => {
        ev.preventDefault()
        setTarget(null)
        const data = ev.dataTransfer.getData(DRAG_TYPE)
        run(async () => {
            const from = JSON.parse(data) as { shelf: string, book: string, page: number }
            if (from.shelf === route.shelf && from.book === route.book && from.page !== page)
                await move(from.page, page)
        })
    }

    /*  the classes of a tile, marking the side of the drop target the dragged page lands on
        (or the entire drop target for a tile dragged from another browser tab)  */
    const tileClass = (page: number): string => {
        let cls = page === current ? "tile current" : "tile"
        if (page === dragged)
            cls += " dragged"
        else if (page === target)
            cls += dragged === null ? " drop" : dragged < page ? " drop-after" : " drop-before"
        return cls
    }

    /*  process a change of the book (also caused by this client): refresh the tiles, follow a
        foreign deletion before or of the current page, and reload a foreign change of the current page,
        but only if no local edit is pending (otherwise the next autosave overwrites it)  */
    const onEvent = async (change: Change | null): Promise<void> => {
        const list = await refreshPages()
        if (change !== null && change.op !== "update" && change.op !== "rename" && local.current > 0) {
            local.current--
            await refreshTiles(list)
            return
        }
        if (change?.op === "delete" && change.page < currentRef.current) {
            currentRef.current--
            setCurrent(currentRef.current)
        }
        else if (change?.op === "delete" && change.page === currentRef.current)
            dirty.current = false
        await refreshTiles(change?.op === "update" ? list.filter((p) => p.page === change.page) : list)
        if (dirty.current && change?.op === "delete")
            run(preview)
        if (dirty.current || currentRef.current === 0 || (change?.op === "update" && change.page !== currentRef.current))
            return
        const page = Math.min(currentRef.current, list.length)
        const json = await api.scene(page)
        if (page !== currentRef.current || json !== lastJson.current)
            show(page, json)
    }

    /*  open the book and subscribe to its changes  */
    useEffect(() => {
        run(async () => {
            const list = await api.open()
            pagesRef.current = list
            setPages(list)
            const start = route.page ?? list.find((p) => p.alias === route.alias)?.page ?? 1
            const page  = list.some((p) => p.page === start) ? start : 1
            show(page, await api.scene(page))
            await refreshTiles(list)
            setInfo(await api.info())
        })
        const enqueue = (change: Change | null): void => {
            queue.current = queue.current.then(() => onEvent(change)).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : String(err))
            })
        }
        const unsubscribe = api.events((change) => { enqueue(change) }, () => {
            local.current = 0
            if (currentRef.current > 0)
                enqueue(null)
        })

        /*  save a pending edit once the client is hidden, and reload on a changed route  */
        const onHide = (): void => {
            if (document.visibilityState === "hidden")
                run(save)
        }
        const onRoute = (): void => { window.location.reload() }
        document.addEventListener("visibilitychange", onHide)
        window.addEventListener("hashchange", onRoute)
        return () => {
            unsubscribe()
            document.removeEventListener("visibilitychange", onHide)
            window.removeEventListener("hashchange", onRoute)
        }
    }, [])

    /*  show the QR-Codes of the book, one per base URL the service currently provides for other
        devices (fetched anew, as the tunnel can come and go and change its URL meanwhile),
        carrying a fresh ticket of the service instead of its token  */
    const showQrs = async (): Promise<void> => {
        const latest = await api.info()
        const ticket = await api.ticket()
        setInfo(latest)
        const bases = [ { label: "Direct", url: latest.directUrl }, { label: "Tunnel", url: latest.tunnelUrl } ]
        setQrs(await Promise.all(bases.flatMap(({ label, url }) => url !== null ? [ { label, url } ] : [])
            .map(async ({ label, url }) => ({
                label,
                url:   url.replace(/\/$/, ""),
                image: await QRCode.toDataURL(routeUrl(url, route, ticket),
                    { margin: 1, color: { dark: "#000000ff", light: "#00000000" } })
            }))))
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

    /*  block the shortcut of the disabled laser pointer tool of Excalidraw ("K", as it provides
        no option to disable this tool), before it reaches Excalidraw  */
    useEffect(() => {
        const onKey = (ev: KeyboardEvent): void => {
            const el = ev.target
            if (el instanceof HTMLElement && (el.isContentEditable || [ "INPUT", "TEXTAREA" ].includes(el.tagName)))
                return
            if (ev.key === "k" && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
                ev.preventDefault()
                ev.stopImmediatePropagation()
            }
        }
        window.addEventListener("keydown", onKey, true)
        return () => { window.removeEventListener("keydown", onKey, true) }
    }, [])

    /*  render the panel, the canvas, the overlay of the QR-Codes, and the confirmations  */
    return (
        <div className="app">
            <div className="panel">
                <img className="logo" src={theme === "dark" ? logoDark : logoLight} alt="SketchBook" />
                <div className="info">
                    <div className="book">
                        <div className="shelf"><span className="prefix">Shelf:</span> {shelfKind(route.shelf)}</div>
                        <span className="prefix">Book:</span> {route.book}
                    </div>
                    {error !== "" && <div className="error">ERROR: {error}</div>}
                </div>
                <div className="tiles">
                    {pages.map((p) => (
                        <div
                            key={p.page}
                            className={tileClass(p.page)}
                            draggable={editing !== p.page}
                            onClick={() => { run(() => select(p.page)) }}
                            onDragStart={(ev) => { onDragStart(ev, p.page) }}
                            onDragOver={(ev) => { onDragOver(ev, p.page) }}
                            onDragLeave={() => { setTarget((old) => old === p.page ? null : old) }}
                            onDrop={(ev) => { onDrop(ev, p.page) }}
                            onDragEnd={() => {
                                setDragged(null)
                                setTarget(null)
                            }}
                        >
                            <img src={tiles[p.page]} alt={`page ${p.page}`} draggable={false} />
                            {editing === p.page ? (
                                <div className="label">
                                    {p.page} ·{" "}
                                    <input
                                        ref={aliasInput}
                                        className="alias"
                                        defaultValue={p.alias ?? ""}
                                        placeholder="alias"
                                        onClick={(ev) => { ev.stopPropagation() }}
                                        onKeyDown={(ev) => {
                                            if (ev.key === "Enter")
                                                ev.currentTarget.blur()
                                            else if (ev.key === "Escape") {
                                                ev.currentTarget.value = p.alias ?? ""
                                                ev.currentTarget.blur()
                                            }
                                        }}
                                        onBlur={(ev) => {
                                            const alias = ev.currentTarget.value.trim()
                                            run(() => rename(p.page, alias))
                                        }}
                                    />
                                </div>
                            ) : (
                                <div className="label">{p.page}{p.alias !== undefined ? ` · ${p.alias}` : ""}</div>
                            )}
                            <div className="actions" onClick={(ev) => { ev.stopPropagation() }}>
                                <button
                                    title="rename"
                                    onClick={() => { editAlias(p.page) }}
                                >✎
                                </button>
                                <button
                                    title="remove"
                                    disabled={pages.length === 1}
                                    onClick={() => { setRemoval(p) }}
                                >✕
                                </button>
                            </div>
                        </div>
                    ))}
                    <button className="add" title="add page" onClick={() => { run(add) }}>+</button>
                </div>
                <div className="footer">
                    <b>SketchBook</b> {info?.version ?? ""}<br />
                    Copyright &copy; 2026 Dr. Ralf S. Engelschall<br />
                    Licensed under Apache-2.0
                </div>
            </div>
            <div className="canvas">
                {scene !== null && (
                    <Excalidraw
                        key={scene.key}
                        initialData={scene.data}
                        theme={theme}
                        aiEnabled={false}
                        UIOptions={UI_OPTIONS}
                        onChange={onChange}
                        excalidrawAPI={(editor) => { excalidraw.current = editor }}
                        renderTopRightUI={() => (
                            <div className="toggles">
                                {info !== null && (
                                    <button
                                        className={qrs !== null ? "dropdown-menu-button active" : "dropdown-menu-button"}
                                        title={qrs !== null ? "hide QR-Codes" : "show QR-Codes"}
                                        onClick={() => {
                                            if (qrs !== null)
                                                setQrs(null)
                                            else
                                                run(showQrs)
                                        }}
                                    >
                                        {QR_ICON}
                                    </button>
                                )}
                                <button
                                    className="dropdown-menu-button"
                                    title={theme === "dark" ? "switch to light theme" : "switch to dark theme"}
                                    onClick={toggleTheme}
                                >
                                    {theme === "dark" ? SUN_ICON : MOON_ICON}
                                </button>
                            </div>
                        )}
                    >
                        {/*  an empty main menu (instead of the default one), whose trigger is hidden,
                            but keeps its place for the button clearing the canvas below  */}
                        <MainMenu />
                    </Excalidraw>
                )}

                {/*  the button clearing the canvas, at the place of the main menu trigger of
                    Excalidraw (in its markup, so it is styled like its other buttons)  */}
                {scene !== null && (
                    <div className={`excalidraw canvas-actions${theme === "dark" ? " theme--dark" : ""}`}>
                        <button
                            className="dropdown-menu-button"
                            title="clear canvas"
                            onClick={() => { setClearing(true) }}
                        >
                            {TRASH_ICON}
                        </button>
                    </div>
                )}
            </div>
            {qrs !== null && <QrOverlay qrs={qrs} onClose={() => { setQrs(null) }} />}

            {/*  the confirmations of the removal of a page and of the clearing of the canvas  */}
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
        </div>
    )
}

