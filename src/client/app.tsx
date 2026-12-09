/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useMemo, useRef, useState }  from "react"
import { Excalidraw, exportToBlob,
    hashElementsVersion, serializeAsJSON }       from "@excalidraw/excalidraw"
import type { AppState, BinaryFiles,
    ExcalidrawImperativeAPI,
    ExcalidrawInitialDataState }                 from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement,
    NonDeletedExcalidrawElement }                from "@excalidraw/excalidraw/element/types"
import QRCode                                    from "qrcode"

import { EMPTY_SCENE }                           from "../common/sketchbook-common"
import type { Page, Info, Change }               from "../common/sketchbook-common"
import { Api, parseRoute, routeUrl }             from "./api"

/*  the inactivity in milliseconds after which the current page is saved  */
const AUTOSAVE_DELAY = 2000

/*  the export of a scene into a PNG (typed here, as its declaration does not resolve)  */
const exportPng = exportToBlob as (opts: {
    elements: readonly NonDeletedExcalidrawElement[]
    appState: Partial<AppState>
    files:    BinaryFiles
    mimeType: string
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

/*  the rich client: a panel with the page tiles, the add tab, and the info,
    next to the Excalidraw canvas of the current page, which is saved automatically  */
export const App = () => {
    const route = useMemo(() => parseRoute(window.location.hash), [])
    const api   = useMemo(() => new Api(route), [ route ])

    const [ pages,   setPages   ] = useState<Page[]>([])
    const [ current, setCurrent ] = useState(0)
    const [ scene,   setScene   ] = useState<{ key: number, data: ExcalidrawInitialDataState } | null>(null)
    const [ tiles,   setTiles   ] = useState<Record<number, string>>({})
    const [ info,    setInfo    ] = useState<Info | null>(null)
    const [ qr,      setQr      ] = useState("")
    const [ error,   setError   ] = useState("")

    /*  the mutable state used by the callbacks: the Excalidraw API, the pages, the current page,
        the scene version and the scene JSON last loaded or saved, the autosave timer, whether
        a local edit is pending, the number of renumbering changes caused by this client (which
        it already followed itself), and the queue of the change events  */
    const excalidraw = useRef<ExcalidrawImperativeAPI | null>(null)
    const pagesRef   = useRef<Page[]>([])
    const currentRef = useRef(0)
    const version    = useRef(0)
    const lastJson   = useRef("")
    const timer      = useRef<number | null>(null)
    const dirty      = useRef(false)
    const local      = useRef(0)
    const queue      = useRef(Promise.resolve())

    /*  run an action, reporting its failure  */
    const run = (action: () => Promise<void>): void => {
        action().then(() => { setError("") }).catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err))
        })
    }

    /*  refresh the tiles of some or all pages  */
    const refreshTiles = async (list: Page[]): Promise<void> => {
        const urls = await Promise.all(list.map(async (p) => [ p.page, URL.createObjectURL(await api.png(p.page)) ] as const))
        setTiles((old) => {
            const tiles = { ...old }
            for (const [ page, url ] of urls) {
                if (tiles[page] !== undefined)
                    URL.revokeObjectURL(tiles[page])
                tiles[page] = url
            }
            return tiles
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
        setScene((old) => ({ key: (old?.key ?? 0) + 1, data: {
            elements: data.elements ?? [], appState: data.appState ?? {}, files: data.files ?? {}, scrollToContent: true } }))
    }

    /*  save the current page (scene and rendering), if a local edit is pending  */
    const save = async (): Promise<void> => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current)
            timer.current = null
        }
        const editor = excalidraw.current
        if (editor === null || !dirty.current)
            return
        dirty.current = false
        const page     = currentRef.current
        const elements = editor.getSceneElements()
        const appState = editor.getAppState()
        const files    = editor.getFiles()
        const json     = serializeAsJSON(elements, appState, files, "local")
        const png      = elements.length > 0 ?
            await exportPng({ elements, appState: { ...appState, exportBackground: true }, files, mimeType: "image/png" }) :
            await blankPng()
        lastJson.current = json
        try {
            await api.save(page, json, png)
        }
        catch (err: unknown) {
            dirty.current = true
            throw err
        }
    }

    /*  track the changes of the canvas, saving after the inactivity delay  */
    const onChange = (elements: readonly ExcalidrawElement[]): void => {
        const v = hashElementsVersion(elements)
        if (v === version.current)
            return
        version.current = v
        dirty.current   = true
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

    /*  remove a page and select its successor (or else its predecessor)  */
    const remove = async (page: number): Promise<void> => {
        if (!window.confirm(`Remove page ${page}?`))
            return
        await save()
        local.current++
        await api.remove(page)
        const list = await refreshPages()
        await refreshTiles(list)
        const next = currentRef.current > page || currentRef.current > list.length ? currentRef.current - 1 : currentRef.current
        show(next, await api.scene(next))
    }

    /*  set or remove the alias of a page  */
    const rename = async (page: Page): Promise<void> => {
        const alias = window.prompt(`Alias of page ${page.page} (empty to remove):`, page.alias ?? "")
        if (alias === null)
            return
        await save()
        await api.patch(page.page, { alias: alias !== "" ? alias : null })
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

    /*  process a change of the book (also caused by this client): refresh the tiles, follow a
        foreign renumbering of the current page, and reload a foreign change of the current page,
        but only if no local edit is pending (otherwise the next autosave overwrites it)  */
    const onEvent = async (change: Change | null): Promise<void> => {
        const list = await refreshPages()
        await refreshTiles(change?.op === "update" ? list.filter((p) => p.page === change.page) : list)
        if (change !== null && change.op !== "update" && change.op !== "rename" && local.current > 0) {
            local.current--
            return
        }
        if (change?.op === "delete" && change.page < currentRef.current) {
            currentRef.current--
            setCurrent(currentRef.current)
        }
        if (dirty.current)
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
            const info = await api.info()
            setInfo(info)
            setQr(await QRCode.toDataURL(routeUrl(info.publicUrl, route), { margin: 1 }))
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

    /*  render the panel and the canvas  */
    return (
        <div className="app">
            <div className="panel">
                <div className="tiles">
                    {pages.map((p) => (
                        <div
                            key={p.page}
                            className={p.page === current ? "tile current" : "tile"}
                            onClick={() => { run(() => select(p.page)) }}
                        >
                            <img src={tiles[p.page]} alt={`page ${p.page}`} />
                            <div className="label">{p.page}{p.alias !== undefined ? ` · ${p.alias}` : ""}</div>
                            <div className="actions" onClick={(ev) => { ev.stopPropagation() }}>
                                <button
                                    title="move up"
                                    disabled={p.page === 1}
                                    onClick={() => { run(() => move(p.page, p.page - 1)) }}
                                >▲
                                </button>
                                <button
                                    title="move down"
                                    disabled={p.page === pages.length}
                                    onClick={() => { run(() => move(p.page, p.page + 1)) }}
                                >▼
                                </button>
                                <button
                                    title="rename"
                                    onClick={() => { run(() => rename(p)) }}
                                >✎
                                </button>
                                <button
                                    title="remove"
                                    disabled={pages.length === 1}
                                    onClick={() => { run(() => remove(p.page)) }}
                                >✕
                                </button>
                            </div>
                        </div>
                    ))}
                    <button className="add" title="add page" onClick={() => { run(add) }}>+</button>
                </div>
                <div className="info">
                    <div className="book">{route.book}</div>
                    {qr !== "" && <img className="qr" src={qr} alt="QR-Code of the book" />}
                    {info?.loopback === true && (
                        <div className="warning">
                            WARNING: service listens on a loopback address only,
                            so the QR-Code is unreachable from other devices
                        </div>
                    )}
                    {error !== "" && <div className="error">ERROR: {error}</div>}
                </div>
            </div>
            <div className="canvas">
                {scene !== null && (
                    <Excalidraw
                        key={scene.key}
                        initialData={scene.data}
                        onChange={onChange}
                        excalidrawAPI={(editor) => { excalidraw.current = editor }}
                    />
                )}
            </div>
        </div>
    )
}

