/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useCallback, useEffect, useMemo,
    useRef, useState, useSyncExternalStore }     from "react"
import type { ReactElement }                     from "react"
import { Excalidraw, MainMenu, exportToBlob,
    exportToSvg }                                from "@excalidraw/excalidraw"
import type { AppState, BinaryFiles,
    ExcalidrawImperativeAPI,
    ExcalidrawInitialDataState, UIOptions }      from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement,
    NonDeletedExcalidrawElement }                from "@excalidraw/excalidraw/element/types"

import { BLANK_SVG }                             from "../common/sketchbook-common"
import type { PageFormat }                       from "../common/sketchbook-common"
import type { Theme }                            from "./sketchbook-util-theme"

/*  the formats of the exports, and the entries of the export menu, with their labels:
    the formats of the current page, and the PDF of all pages of the book  */
export type ExportFormat = Exclude<PageFormat, "excalidraw">
const EXPORTS: { book: boolean, format: ExportFormat, label: string }[] = [
    { book: false, format: "png", label: "Export page as PNG image" },
    { book: false, format: "svg", label: "Export page as SVG image" },
    { book: false, format: "pdf", label: "Export page as PDF document" },
    { book: true,  format: "pdf", label: "Export book as PDF document" }
]

/*  the disabled canvas actions of Excalidraw (also their keyboard shortcuts), as the pages
    live in the book: opening, saving, and exporting scenes, and saving images  */
const UI_OPTIONS: UIOptions = {
    canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false }
}

/*  the pressure sensitivity of the freedraw tool and the field of it in the properties panel
    (both taken over by it through patches of Excalidraw by the build of the client), off by
    default, remembered in the browser, and observed by its toggles  */
declare global {
    interface Window {
        SKETCHBOOK_PRESSURE?:       boolean
        SKETCHBOOK_PRESSURE_FIELD?: () => ReactElement | null
    }
}
const PRESSURE_KEY = "sketchbook-pressure"
window.SKETCHBOOK_PRESSURE = (() => {
    try {
        return window.localStorage.getItem(PRESSURE_KEY) === "true"
    }
    catch {
        return false
    }
})()
const pressureListeners = new Set<() => void>()
const pressureStore = {
    get: (): boolean => window.SKETCHBOOK_PRESSURE === true,
    set: (pressure: boolean): void => {
        window.SKETCHBOOK_PRESSURE = pressure
        try {
            window.localStorage.setItem(PRESSURE_KEY, String(pressure))
        }
        catch {
            /*  ignore a browser denying the storage  */
        }
        for (const listener of pressureListeners)
            listener()
    },
    subscribe: (listener: () => void): (() => void) => {
        pressureListeners.add(listener)
        return () => { pressureListeners.delete(listener) }
    }
}

/*  the icons of the pressure, QR-Code, and theme toggles (at the top right of the canvas,
    the latter two also at the top right of the dashboard)  */
const PRESSURE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M3 19c4-1 6-5 9-9s6-6 9-6c-2 1-4 3-7 7s-6 8-11 8z" />
    </svg>
)
export const QR_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
        <path d="M3 3h8v8H3zm2 2v4h4V5zM13 3h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zM13 13h2v2h-2zm4 0h4v2h-4zm-4 4h2v4h-2zm4 0h2v2h-2zm2 2h2v2h-2z" />
    </svg>
)
export const SUN_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 7a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4zM4.2 5.6l1.4-1.4 2.8 2.8-1.4 1.4zM15.6 17l1.4-1.4 2.8 2.8-1.4 1.4zM4.2 18.4l2.8-2.8 1.4 1.4-2.8 2.8zM15.6 7l2.8-2.8 1.4 1.4-2.8 2.8z" />
    </svg>
)
export const MOON_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
)

/*  the icons of the exit, add, clone, copy, and paste buttons of the sidebar and dashboard  */
export const EXIT_ICON = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M8 7l-5 5 5 5M3 12h12" />
    </svg>
)
export const ADD_ICON = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v8M8 12h8" />
    </svg>
)
export const CLONE_ICON = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M4 16V5a1 1 0 0 1 1-1h11M14.5 11.5v6M11.5 14.5h6" />
    </svg>
)
export const COPY_ICON = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M4 16V5a1 1 0 0 1 1-1h11" />
    </svg>
)
export const PASTE_ICON = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="2" width="8" height="4" rx="1" />
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    </svg>
)

/*  the icon of the export menu toggle (in the stroke style of the trash can below)  */
const EXPORT_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 3.333v9.167M6.667 9.167 10 12.5l3.333-3.333M4.167 16.667h11.666" />
    </svg>
)

/*  the icon of the import button (the export icon, upside down)  */
const IMPORT_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 12.5V3.333M6.667 6.667 10 3.333l3.333 3.334M4.167 16.667h11.666" />
    </svg>
)

/*  the icon of the button clearing the canvas (the trash can of Excalidraw)  */
const TRASH_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.333 5.833h13.334M8.333 9.167v5M11.667 9.167v5M4.167 5.833l.833 10c0 .92.746 1.667 1.667 1.667h6.666c.92 0 1.667-.746 1.667-1.667l.833-10M7.5 5.833v-2.5c0-.46.373-.833.833-.833h3.334c.46 0 .833.373.833.833v2.5" />
    </svg>
)

/*  the export of a scene into a PNG (typed here, as its declaration does not resolve)  */
const exportPng = exportToBlob as (opts: {
    elements:          readonly NonDeletedExcalidrawElement[]
    appState:          Partial<AppState>
    files:             BinaryFiles
    mimeType:          string
    maxWidthOrHeight?: number
}) => Promise<Blob>

/*  render a blank white PNG, as Excalidraw cannot export an empty scene  */
export const blankPng = (): Promise<Blob> => new Promise((resolve, reject) => {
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

/*  render the current scene of the editor into a PNG, optionally limited in its width or height  */
export const renderPng = (editor: ExcalidrawImperativeAPI, maxWidthOrHeight?: number): Promise<Blob> => {
    const elements = editor.getSceneElements()
    if (elements.length === 0)
        return blankPng()
    return exportPng({ elements, appState: { ...editor.getAppState(), exportBackground: true },
        files: editor.getFiles(), mimeType: "image/png", maxWidthOrHeight })
}

/*  the export of a scene into an SVG (typed here, like the export into a PNG)  */
const exportSvg = exportToSvg as (opts: {
    elements:          readonly NonDeletedExcalidrawElement[]
    appState:          Partial<AppState>
    files:             BinaryFiles
}) => Promise<SVGSVGElement>

/*  render the current scene of the editor into an SVG (with its fonts inlined)  */
export const renderSvg = async (editor: ExcalidrawImperativeAPI): Promise<string> => {
    const elements = editor.getSceneElements()
    if (elements.length === 0)
        return BLANK_SVG
    const svg = await exportSvg({ elements, appState: { ...editor.getAppState(), exportBackground: true },
        files: editor.getFiles() })
    return `${new XMLSerializer().serializeToString(svg)}\n`
}

/*  the options of the pressure field in the properties panel of the freedraw tool: a uniform
    stroke width (the centerline of the pressure icon) or a pressure-sensitive one  */
const PRESSURE_OPTIONS = [
    {
        value: false,
        title: "Uniform",
        icon: (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M3 19c4-1 6-5 9-9s6-6 9-6" />
            </svg>
        )
    },
    {
        value: true,
        title: "Pressure-sensitive",
        icon: (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M3 19c4-1 6-5 9-9s6-6 9-6c-2 1-4 3-7 7s-6 8-11 8z" />
            </svg>
        )
    }
]

/*  the pressure field in the properties panel of the freedraw tool, in the markup of the
    fields of Excalidraw (like its stroke width)  */
const PressureField = (): ReactElement => {
    const pressure = useSyncExternalStore(pressureStore.subscribe, pressureStore.get)
    return (
        <fieldset>
            <legend>Pressure</legend>
            <div className="buttonList">
                {PRESSURE_OPTIONS.map((o) => (
                    <label key={o.title} className={pressure === o.value ? "active" : undefined} title={o.title}>
                        <input
                            type="radio"
                            name="sketchbook-pressure"
                            checked={pressure === o.value}
                            onChange={() => { pressureStore.set(o.value) }}
                        />
                        {o.icon}
                    </label>
                ))}
            </div>
        </fieldset>
    )
}

/*  the editor: the Excalidraw canvas of the current page (re-mounted per scene), with the
    pressure, QR-Code, and theme toggles at its top right and the export menu toggle, the
    import button, and the clear button at its top left  */
export const Editor = (props: {
    scene:         { key: number, data: ExcalidrawInitialDataState } | null
    theme:         Theme
    qrAvailable:   boolean
    qrActive:      boolean
    onApi:         (editor: ExcalidrawImperativeAPI) => void
    onChange:      (elements: readonly ExcalidrawElement[], appState: AppState) => void
    onExport:      (format: ExportFormat) => void
    onExportBook:  () => void
    onImport:      (file: File) => void
    onToggleQrs:   () => void
    onToggleTheme: () => void
    onClear:       () => void
}): ReactElement => {
    /*  the Excalidraw API, the open export menu with its toggle, and the file picker of the import  */
    const excalidraw = useRef<ExcalidrawImperativeAPI | null>(null)
    const exportMenu = useRef<HTMLDivElement | null>(null)
    const importFile = useRef<HTMLInputElement | null>(null)
    const [ exporting, setExporting ] = useState(false)

    /*  the latest props, for the callbacks passed to Excalidraw, which hence stay stable,
        so Excalidraw is not re-rendered on each re-rendering of the editor (e.g., by a preview)  */
    const latest = useRef(props)
    latest.current = props

    /*  close the open export menu by a click outside of it or by the Escape key  */
    useEffect(() => {
        if (!exporting)
            return
        const onPointer = (ev: PointerEvent): void => {
            if (!(ev.target instanceof Node && exportMenu.current?.contains(ev.target)))
                setExporting(false)
        }
        const onKey = (ev: KeyboardEvent): void => {
            if (ev.key === "Escape") {
                ev.stopImmediatePropagation()
                setExporting(false)
            }
        }
        window.addEventListener("pointerdown", onPointer, true)
        window.addEventListener("keydown", onKey, true)
        return () => {
            window.removeEventListener("pointerdown", onPointer, true)
            window.removeEventListener("keydown", onKey, true)
        }
    }, [ exporting ])

    /*  keep the disabled library (which Excalidraw opens through its sidebar) and the disabled
        Mermaid-to-Excalidraw tool (which it opens through its text-to-diagram dialog) closed,
        and pass the changes of the canvas on  */
    const onChange = useCallback((elements: readonly ExcalidrawElement[], appState: AppState): void => {
        if (appState.openSidebar?.name === "default" && appState.openSidebar.tab !== "search")
            excalidraw.current?.updateScene({ appState: { openSidebar: null } })
        if (appState.openDialog?.name === "ttd")
            excalidraw.current?.updateScene({ appState: { openDialog: null } })
        latest.current.onChange(elements, appState)
    }, [])

    /*  take over the Excalidraw API  */
    const onApi = useCallback((editor: ExcalidrawImperativeAPI): void => {
        excalidraw.current = editor
        latest.current.onApi(editor)
    }, [])

    /*  the pressure sensitivity of the freedraw tool, and its field in the properties panel,
        provided to the patched Excalidraw, which renders it on its next rendering, but only
        for the freedraw tool (not for selected freedraw elements, as they keep their pressure)  */
    const pressure = useSyncExternalStore(pressureStore.subscribe, pressureStore.get)
    useEffect(() => {
        window.SKETCHBOOK_PRESSURE_FIELD = () =>
            excalidraw.current?.getAppState().activeTool.type === "freedraw" ? <PressureField /> : null
        return () => { window.SKETCHBOOK_PRESSURE_FIELD = undefined }
    }, [])

    /*  the pressure, QR-Code, and theme toggles at the top right of the canvas  */
    const { qrAvailable, qrActive, theme } = props
    const renderTopRightUI = useCallback(() => (
        <div className="toggles">
            <button
                className={`dropdown-menu-button${pressure ? " active" : ""}`}
                title={pressure ? "disable pressure sensitivity of pencil" : "enable pressure sensitivity of pencil"}
                onClick={() => { pressureStore.set(!pressure) }}
            >
                {PRESSURE_ICON}
            </button>
            {qrAvailable && (
                <button
                    className={`dropdown-menu-button${qrActive ? " active" : ""}`}
                    title={qrActive ? "hide QR-Codes" : "show QR-Codes"}
                    onClick={() => { latest.current.onToggleQrs() }}
                >
                    {QR_ICON}
                </button>
            )}
            <button
                className="dropdown-menu-button"
                title={theme === "dark" ? "switch to light theme" : "switch to dark theme"}
                onClick={() => { latest.current.onToggleTheme() }}
            >
                {theme === "dark" ? SUN_ICON : MOON_ICON}
            </button>
        </div>
    ), [ pressure, qrAvailable, qrActive, theme ])

    /*  an empty main menu (instead of the default one), whose trigger is hidden, but keeps its
        place for the export menu toggle and the clear button below (memoized, as a new child
        element would re-render Excalidraw)  */
    const mainMenu = useMemo(() => <MainMenu />, [])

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

    /*  render the canvas with its toggles, and the export menu toggle and the button clearing it  */
    return (
        <div className="editor">
            {props.scene !== null && (
                <Excalidraw
                    key={props.scene.key}
                    initialData={props.scene.data}
                    theme={props.theme}
                    aiEnabled={false}
                    UIOptions={UI_OPTIONS}
                    onChange={onChange}
                    excalidrawAPI={onApi}
                    renderTopRightUI={renderTopRightUI}
                >
                    {mainMenu}
                </Excalidraw>
            )}

            {/*  the export menu toggle, the import button (with its hidden file picker), and the
                button clearing the canvas, at the place of the main menu trigger of Excalidraw
                (in its markup, so they are styled like its other buttons, and the export menu
                like its dropdown menus)  */}
            {props.scene !== null && (
                <div className={`excalidraw canvas-actions${props.theme === "dark" ? " theme--dark" : ""}`}>
                    <div className="export" ref={exportMenu}>
                        <button
                            className={`dropdown-menu-button${exporting ? " active" : ""}`}
                            title="export page or book"
                            onClick={() => { setExporting(!exporting) }}
                        >
                            {EXPORT_ICON}
                        </button>
                        {exporting && (
                            <div className="dropdown-menu">
                                <div className="Island dropdown-menu-container">
                                    {EXPORTS.map((e) => (
                                        <button
                                            key={e.label}
                                            className="dropdown-menu-item dropdown-menu-item-base"
                                            onClick={() => {
                                                setExporting(false)
                                                if (e.book)
                                                    props.onExportBook()
                                                else
                                                    props.onExport(e.format)
                                            }}
                                        >
                                            <div className="dropdown-menu-item__text">{e.label}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                    <button
                        className="dropdown-menu-button"
                        title="import SVG or PNG image into page"
                        onClick={() => { importFile.current?.click() }}
                    >
                        {IMPORT_ICON}
                    </button>
                    <input
                        ref={importFile}
                        type="file"
                        accept=".svg,.png,image/svg+xml,image/png"
                        style={{ display: "none" }}
                        onChange={(ev) => {
                            const file = ev.target.files?.[0]
                            ev.target.value = ""
                            if (file !== undefined)
                                props.onImport(file)
                        }}
                    />
                    <button
                        className="dropdown-menu-button"
                        title="clear canvas"
                        onClick={props.onClear}
                    >
                        {TRASH_ICON}
                    </button>
                </div>
            )}
        </div>
    )
}

