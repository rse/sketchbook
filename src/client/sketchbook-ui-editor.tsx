/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useCallback, useEffect, useMemo,
    useRef, useState, useSyncExternalStore }     from "react"
import { flushSync }                             from "react-dom"
import type { ReactElement }                     from "react"
import { Excalidraw, Footer, MainMenu,
    exportToBlob, exportToSvg }                  from "@excalidraw/excalidraw"
import type { AppState, BinaryFiles,
    ExcalidrawImperativeAPI,
    ExcalidrawInitialDataState, UIOptions }      from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement,
    NonDeletedExcalidrawElement }                from "@excalidraw/excalidraw/element/types"

import { AGENT_EFFORTS, AGENT_MODELS,
    BLANK_SVG, STYLES, THEMES, themeRamps }      from "../common/sketchbook-common"
import type { AgentEffort, PageFormat }          from "../common/sketchbook-common"
import { readStyles, writeStyles, base64 }       from "./sketchbook-api"
import type { OwnStyle }                         from "./sketchbook-api"
import type { Theme }                            from "./sketchbook-util-theme"

/*  the settings of the AI generation: the style, the theme, the model per agent tool (empty
    for the default model of the tool), the effort ("auto" for the default effort of the tool),
    and the prompt  */
export interface AiSettings {
    style:  string
    theme:  string
    models: Record<string, string>
    effort: AgentEffort | "auto"
    prompt: string
}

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

/*  the additional stroke widths, thinner than the ones of Excalidraw, in its properties panel
    (taken over by it through a patch of Excalidraw by the build of the client)  */
declare global {
    interface Window {
        SKETCHBOOK_STROKE_WIDTHS?: { value: number, text: string, icon: ReactElement, testId: string }[]
    }
}
window.SKETCHBOOK_STROKE_WIDTHS = [ {
    value:  0.5,
    text:   "Extra thin",
    icon:   (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="0.625" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4.167 10h11.666" />
        </svg>
    ),
    testId: "strokeWidth-extraThin"
} ]

/*  the icons of the zoom-to-fit button and of the pressure, QR-Code, and theme toggles (at the
    top right of the canvas, the latter two also at the top right of the dashboard)  */
const FIT_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3" />
    </svg>
)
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

/*  the icons of the exit, add, clone, copy, and paste buttons of the sidebar and dashboard,
    the add one also of the style upload of the AI popup  */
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

/*  the icon of the Zen mode button (a yin-yang symbol, in the stroke style of the trash can)  */
const ZEN_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7.5" />
        <path fill="currentColor" fillRule="evenodd" stroke="none" d="M10 2.5a7.5 7.5 0 0 1 0 15a3.75 3.75 0 0 1 0-7.5a3.75 3.75 0 0 0 0-7.5zM10 12.5a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z" />
        <circle cx="10" cy="6.25" r="1.25" fill="currentColor" stroke="none" />
    </svg>
)

/*  the icon of the view mode button (an eye, in the stroke style of the trash can)  */
const VIEW_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.667 10c2-3.889 4.777-5.833 8.333-5.833s6.333 1.944 8.333 5.833c-2 3.889-4.777 5.833-8.333 5.833s-6.333-1.944-8.333-5.833z" />
        <circle cx="10" cy="10" r="2.5" />
    </svg>
)

/*  the icon of the attachment button (a paper clip, in the stroke style of the trash can)  */
const ATTACHMENT_ICON = (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14.167 6.667 7.917 12.917a1.667 1.667 0 0 0 2.357 2.357l6.31-6.31a3.333 3.333 0 0 0-4.714-4.714l-6.31 6.31a5 5 0 0 0 7.071 7.071l5.536-5.536" />
    </svg>
)

/*  the icon of the AI button (the letters "AI" in an open rounded frame, with a large and a
    small sparkle at its top right corner), enlarged by 8% through a narrower view box centered
    on the frame, with the sparkles overflowing it  */
const AI_ICON = (
    <svg width="20" height="20" viewBox="-1.4 2.45 18.5 18.5" overflow="visible" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7.8 4.9H2.9A2 2 0 0 0 0.9 6.9V16.5A2 2 0 0 0 2.9 18.5H12.8A2 2 0 0 0 14.8 16.5V11.9" strokeWidth="1.2" />
        <path fill="currentColor" fillRule="evenodd" stroke="none" d="M3.77 15.3 5.6 8.66H6.9L8.73 15.3H7.45L7.05 13.75H5.45L5.05 15.3ZM6.25 10.95 6.69 12.55H5.81ZM9.85 8.66H11V15.3H9.85ZM13.63 1.12Q14.59 4.74 17.98 5.76Q14.59 6.78 13.63 10.4Q12.67 6.78 9.28 5.76Q12.67 4.74 13.63 1.12ZM17.69 7.79Q18.07 9.15 19.43 9.53Q18.07 9.91 17.69 11.27Q17.31 9.91 15.95 9.53Q17.31 9.15 17.69 7.79Z" />
    </svg>
)

/*  the icons of the download, upload, explode, and remove buttons of the attachment popup, and
    of the prompt clear, re-generate, and generate buttons and settings toggle of the AI popup  */
const CLEAR_ICON = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 6 6 18M6 6l12 12" />
    </svg>
)
const DOWNLOAD_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
)
const UPLOAD_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
    </svg>
)
const EXPLODE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <path d="M8.12 8.12 12 12M20 4 8.12 15.88M14.8 14.8 20 20" />
    </svg>
)
const REMOVE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />
    </svg>
)
const REGENERATE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5" />
    </svg>
)
const GENERATE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 18v-6M9 15h6" />
    </svg>
)
const CHEVRON_ICON = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m9 18 6-6-6-6" />
    </svg>
)

/*  close an open popup by a click outside of its container or by the Escape key  */
export const useDismiss = (open: boolean, container: { current: HTMLElement | null }, close: () => void): void => {
    useEffect(() => {
        if (!open)
            return
        const onPointer = (ev: PointerEvent): void => {
            if (!(ev.target instanceof Node && container.current?.contains(ev.target)))
                close()
        }
        const onKey = (ev: KeyboardEvent): void => {
            if (ev.key === "Escape") {
                ev.stopImmediatePropagation()
                close()
            }
        }
        window.addEventListener("pointerdown", onPointer, true)
        window.addEventListener("keydown", onKey, true)
        return () => {
            window.removeEventListener("pointerdown", onPointer, true)
            window.removeEventListener("keydown", onKey, true)
        }
    }, [ open ])
}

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

/*  the hidden file picker of an SVG or PNG image (reset after each pick, to allow picking the
    same file again)  */
const ImagePicker = (props: {
    picker: { current: HTMLInputElement | null }
    onFile: (file: File) => void
}): ReactElement => (
    <input
        ref={props.picker}
        type="file"
        accept=".svg,.png,image/svg+xml,image/png"
        style={{ display: "none" }}
        onChange={(ev) => {
            const file = ev.target.files?.[0]
            ev.target.value = ""
            if (file !== undefined)
                props.onFile(file)
        }}
    />
)

/*  the popup of the attachment of the current page: its preview (three times as large as a tile
    of the sidebar) and the buttons downloading, uploading (through a hidden file picker), exploding
    (an SVG one into its pieces on the page), and removing it (only downloading for a read-only share)  */
const AttachmentPopup = (props: {
    attachment: Blob | null
    readOnly:   boolean
    onDownload: () => void
    onUpload:   (file: File) => void
    onExplode:  () => void
    onRemove:   () => void
}): ReactElement => {
    /*  the hidden file picker of the upload  */
    const picker = useRef<HTMLInputElement | null>(null)

    /*  show the preview through a data URL, as a blob URL would let an SVG opened as a document
        (e.g. "Open image in new tab") run its scripts in the origin of the service  */
    const [ url, setUrl ] = useState<string | null>(null)
    useEffect(() => {
        setUrl(null)
        if (props.attachment === null)
            return
        const reader = new FileReader()
        reader.onload = () => { setUrl(reader.result as string) }
        reader.readAsDataURL(props.attachment)
        return () => {
            reader.onload = null
            reader.abort()
        }
    }, [ props.attachment ])
    return (
        <div className="bubble attachment">
            <div className="preview">
                {url !== null ? <img src={url} alt="attachment" /> : <div className="none">no attachment</div>}
            </div>
            <div className="actions">
                <button type="button" disabled={props.attachment === null} onClick={props.onDownload}>{DOWNLOAD_ICON}Download</button>
                {!props.readOnly && (
                    <>
                        <button type="button" onClick={() => { picker.current?.click() }}>{UPLOAD_ICON}Upload</button>
                        <button
                            type="button"
                            disabled={props.attachment?.type.startsWith("image/svg") !== true}
                            title="explode the preview into individually movable pieces"
                            onClick={props.onExplode}
                        >
                            {EXPLODE_ICON}Explode
                        </button>
                        <button type="button" disabled={props.attachment === null} onClick={props.onRemove}>{REMOVE_ICON}Remove</button>
                    </>
                )}
            </div>
            <ImagePicker picker={picker} onFile={props.onUpload} />
        </div>
    )
}

/*  the maximum size of an own style image (in bytes), as the storage of the browser is small,
    and the data URL of an own style image  */
const STYLE_MAX_SIZE = 1024 * 1024
const styleUrl = (style: OwnStyle): string =>
    `data:image/${style.format === "svg" ? "svg+xml" : "png"};base64,${style.data}`

/*  the popup of the AI generation: the collapsible settings (collapsed by default, summarized
    in their toggle) of the style examples (the built-in ones, plus the own ones, uploaded,
    renamed, and removed here), the theme (pre-defined one picked from a pulldown
    menu, and refined in its input field) with its color ramps, the model of the agent
    tool with its suggestions, and the effort, the prompt with its clear button (center), and the
    buttons re-generating the current page and generating a new page (bottom left), plus the
    cancellation of a running generation (bottom right), where generating requires content on
    the canvas or a prompt  */
const AiPopup = (props: {
    agent:      string
    settings:   AiSettings
    content:    boolean
    generating: boolean
    onSettings: (settings: AiSettings) => void
    onGenerate: (append: boolean) => void
    onCancel:   () => void
}): ReactElement => {
    /*  the settings, the prompt field, the list of styles, the file picker of the style
        upload, the label field of the renaming, and the expansion of the settings  */
    const { settings } = props
    const prompt = useRef<HTMLTextAreaElement | null>(null)
    const styles = useRef<HTMLDivElement | null>(null)
    const picker = useRef<HTMLInputElement | null>(null)
    const label  = useRef<HTMLInputElement | null>(null)
    const [ expanded, setExpanded ] = useState(false)

    /*  the own style images, the one whose label is in editing, and the error of their last
        change, where an unknown selected style falls back to the first built-in one  */
    const [ own,     setOwn     ] = useState<OwnStyle[]>(readStyles)
    const [ editing, setEditing ] = useState<string | null>(null)
    const [ error,   setError   ] = useState("")
    const style = [ ...STYLES, ...own ].find((s) => s.id === settings.style) ?? STYLES[0]

    /*  store the changed own style images, reporting a failure  */
    const storeStyles = (list: OwnStyle[]): boolean => {
        try {
            writeStyles(list)
            setOwn(list)
            setError("")
            return true
        }
        catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err))
            return false
        }
    }

    /*  upload an own style image (an SVG or PNG file up to the maximum size), named after its
        file, and select it  */
    const uploadStyle = async (file: File): Promise<void> => {
        const format = /\.svg$/i.test(file.name) || file.type === "image/svg+xml" ? "svg" :
            /\.png$/i.test(file.name) || file.type === "image/png" ? "png" : null
        if (format === null)
            setError("only SVG or PNG images supported")
        else if (file.size > STYLE_MAX_SIZE)
            setError("image larger than 1 MB")
        else {
            const id = `own-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
            const image: OwnStyle = { id, label: file.name.replace(/\.[^.]*$/, "") || file.name, format, data: await base64(file) }
            if (storeStyles([ ...own, image ]))
                props.onSettings({ ...settings, style: id })
        }
    }

    /*  remove an own style image, deselecting it  */
    const removeStyle = (id: string): void => {
        if (storeStyles(own.filter((s) => s.id !== id)) && settings.style === id)
            props.onSettings({ ...settings, style: STYLES[0].id })
    }

    /*  start the in-place editing of the label of an own style image, rendering and focusing its
        input field synchronously within the click (for the on-screen keyboard of touch devices),
        and rename it on its end (where the Escape key closes the popup without renaming)  */
    const editLabel = (id: string): void => {
        flushSync(() => { setEditing(id) })
        label.current?.focus()
    }
    const renameStyle = (id: string, name: string): void => {
        setEditing(null)
        if (name !== "")
            storeStyles(own.map((s) => s.id === id ? { ...s, label: name } : s))
    }

    /*  on expanding the settings, scroll the list of styles to center the selected one
        (without scrolling any ancestors, as scrollIntoView() would do)  */
    useEffect(() => {
        const list = styles.current
        const item = list?.querySelector<HTMLElement>(".style-item.active")
        if (!list || !item)
            return
        const top = item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
        list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
    }, [ expanded ])

    /*  the color ramps of the theme (or its error), the pre-defined theme matching it (if any),
        and whether generating is disabled  */
    const theme = useMemo(() => {
        try {
            return { ramps: themeRamps(settings.theme), error: "" }
        }
        catch (err: unknown) {
            return { ramps: [], error: err instanceof Error ? err.message : String(err) }
        }
    }, [ settings.theme ])
    const preset   = THEMES.find((t) => t.spec === settings.theme.trim())
    const disabled = props.generating || theme.error !== "" || (!props.content && settings.prompt.trim() === "")
    return (
        <div className={`bubble ai${expanded ? " expanded" : ""}`}>
            <button
                type="button"
                className="settings"
                title={expanded ? "collapse the settings" : "expand the settings"}
                onClick={() => { setExpanded(!expanded) }}
            >
                <span className="chevron">{CHEVRON_ICON}</span>
                <span className="title">Settings</span>
                {!expanded && (
                    <span className="summary">
                        {style.label}
                        {" · "}{preset?.label ?? "custom"}
                        {" · "}{settings.models[props.agent] || "auto"}
                        {" · "}{settings.effort}
                    </span>
                )}
            </button>
            {expanded && (
                <>
                    <div className="area style">
                        <div className="title">Style</div>
                        <div className="styles" ref={styles}>
                            {STYLES.map((s) => (
                                <button
                                    key={s.id}
                                    type="button"
                                    className={`style-item${style.id === s.id ? " active" : ""}`}
                                    onClick={() => { props.onSettings({ ...settings, style: s.id }) }}
                                >
                                    <img src={`./sketchbook-style-${s.id}.svg`} alt={s.label} />
                                    <span>{s.label}</span>
                                </button>
                            ))}
                            {own.map((s) => (
                                <div key={s.id} className="style-own">
                                    {editing === s.id ? (
                                        <div className="style-item editing">
                                            <img src={styleUrl(s)} alt={s.label} />
                                            <input
                                                ref={label}
                                                defaultValue={s.label}
                                                spellCheck={false}
                                                onKeyDown={(ev) => { if (ev.key === "Enter") ev.currentTarget.blur() }}
                                                onBlur={(ev) => { renameStyle(s.id, ev.currentTarget.value.trim()) }}
                                            />
                                        </div>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                className={`style-item${style.id === s.id ? " active" : ""}`}
                                                onClick={() => { props.onSettings({ ...settings, style: s.id }) }}
                                            >
                                                <img src={styleUrl(s)} alt={s.label} />
                                                <span>{s.label}</span>
                                            </button>
                                            <div className="tools">
                                                <button type="button" title="rename" onClick={() => { editLabel(s.id) }}>✎</button>
                                                <button type="button" title="remove" onClick={() => { removeStyle(s.id) }}>✕</button>
                                            </div>
                                        </>
                                    )}
                                </div>
                            ))}
                            <button
                                type="button"
                                className="style-add"
                                title="upload an own style image (SVG or PNG)"
                                onClick={() => { picker.current?.click() }}
                            >
                                {ADD_ICON} Upload Style
                            </button>
                        </div>
                        {error !== "" && <div className="error">{error}</div>}
                        <ImagePicker
                            picker={picker}
                            onFile={(file) => {
                                uploadStyle(file).catch((err: unknown) => { setError(err instanceof Error ? err.message : String(err)) })
                            }}
                        />
                    </div>
                    <div className="area theme">
                        <div className="title">Theme</div>
                        <select
                            value={preset?.spec ?? ""}
                            onChange={(ev) => { if (ev.target.value !== "") props.onSettings({ ...settings, theme: ev.target.value }) }}
                        >
                            <option value="" disabled>custom</option>
                            {THEMES.map((t) => <option key={t.label} value={t.spec}>{t.label}</option>)}
                        </select>
                        <input
                            type="text"
                            value={settings.theme}
                            spellCheck={false}
                            onChange={(ev) => { props.onSettings({ ...settings, theme: ev.target.value }) }}
                        />
                        {theme.error !== "" ? <div className="error">{theme.error}</div> : (
                            <div className="ramps">
                                {theme.ramps.map((ramp) => (
                                    <div className="ramp" key={ramp.name}>
                                        <span className="name">{ramp.name}</span>
                                        {ramp.colors.map((color, i) => <span key={i} className="swatch" style={{ background: color }} title={color} />)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="area model">
                        <div className="title">Model</div>
                        <input
                            type="text"
                            value={settings.models[props.agent] ?? ""}
                            list="sketchbook-ai-models"
                            placeholder="auto"
                            spellCheck={false}
                            onChange={(ev) => { props.onSettings({ ...settings, models: { ...settings.models, [props.agent]: ev.target.value } }) }}
                        />
                        <datalist id="sketchbook-ai-models">
                            {(AGENT_MODELS[props.agent] ?? []).map((model) => <option key={model} value={model} />)}
                        </datalist>
                    </div>
                    <div className="area effort">
                        <div className="title">Effort</div>
                        <div className="efforts">
                            {([ "auto", ...AGENT_EFFORTS ] as const).map((effort) => (
                                <button
                                    key={effort}
                                    type="button"
                                    className={settings.effort === effort ? "active" : undefined}
                                    onClick={() => { props.onSettings({ ...settings, effort }) }}
                                >
                                    {effort}
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}
            <div className="area prompt">
                <div className="title">Prompt</div>
                <div className="field">
                    <textarea
                        ref={prompt}
                        value={settings.prompt}
                        rows={4}
                        placeholder="what to generate, or how to refine it (draw refinements in red)"
                        onChange={(ev) => { props.onSettings({ ...settings, prompt: ev.target.value }) }}
                    />
                    {settings.prompt !== "" && (
                        <button
                            type="button"
                            className="clear"
                            title="clear the prompt"
                            onClick={() => {
                                props.onSettings({ ...settings, prompt: "" })
                                prompt.current?.focus()
                            }}
                        >
                            {CLEAR_ICON}
                        </button>
                    )}
                </div>
            </div>
            <div className="actions">
                <button type="button" disabled={disabled} title="re-generate the current page" onClick={() => { props.onGenerate(false) }}>
                    {REGENERATE_ICON}
                    <span className="label">Re-Generate<span className="hint">(on same page)</span></span>
                </button>
                <button type="button" disabled={disabled} title="generate a new page" onClick={() => { props.onGenerate(true) }}>
                    {GENERATE_ICON}
                    <span className="label">Generate<span className="hint">(to new page)</span></span>
                </button>
                {props.generating && (
                    <div className="running">
                        <span className="spinner" />
                        <button type="button" title="cancel the generation" onClick={props.onCancel}>Cancel</button>
                    </div>
                )}
            </div>
        </div>
    )
}

/*  toggle the laser pointer tool of Excalidraw by its shortcut "K" also in its view mode
    (where Excalidraw ignores the tool shortcuts), and let the Zen mode of Excalidraw
    follow the key labeled "Z" of the keyboard layout (as Excalidraw takes the physical key
    of "Alt+Z", e.g., the "Y" of a German layout), before it reaches Excalidraw  */
const useKeyTweaks = (excalidraw: { current: ExcalidrawImperativeAPI | null }): void => {
    useEffect(() => {
        let layout: ReadonlyMap<string, string> | null = null
        const keyboard = (navigator as Navigator & {
            keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } }).keyboard
        keyboard?.getLayoutMap?.().then((map) => { layout = map }).catch(() => {
            /*  without a layout map, fall back to the key of the event  */
        })
        const onKey = (ev: KeyboardEvent): void => {
            const el = ev.target
            if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)
                || (el instanceof HTMLInputElement && [ "text", "number", "password" ].includes(el.type)))
                return
            const editor = excalidraw.current
            if (ev.key.toLowerCase() === "k" && !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey
                && editor !== null && editor.getAppState().viewModeEnabled) {
                ev.preventDefault()
                ev.stopImmediatePropagation()
                editor.setActiveTool({ type: editor.getAppState().activeTool.type === "laser" ? "selection" : "laser" })
            }
            else if (ev.altKey && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
                const key = (layout?.get(ev.code) ?? ev.key).toLowerCase()
                if (key === "z" ? ev.code !== "KeyZ" : (ev.code === "KeyZ" && /^[a-z]$/.test(key))) {
                    ev.preventDefault()
                    ev.stopImmediatePropagation()
                    if (key === "z" && editor !== null)
                        editor.updateScene({ appState: { zenModeEnabled: !editor.getAppState().zenModeEnabled } })
                }
            }
        }
        window.addEventListener("keydown", onKey, true)
        return () => { window.removeEventListener("keydown", onKey, true) }
    }, [ excalidraw ])
}

/*  the editor: the Excalidraw canvas of the current page (re-mounted per scene), with the
    pressure toggle, zoom-to-fit button, and QR-Code and theme toggles at its top right, the export
    menu toggle, the import button, the attachment button, and the AI button (if an agent is
    available) at its top left, the clear button right of the undo/redo buttons at its bottom
    left, and the Zen and view mode buttons left of the help button at its bottom right, all
    hidden in the view and Zen modes of Excalidraw (leaving just a button exiting the mode), where
    a read-only share is always in its view mode (without the exit button), but keeps the
    zoom-to-fit button, the theme toggle, the export menu toggle, and the attachment button (for
    its download only)  */
export const Editor = (props: {
    scene:                { key: number, data: ExcalidrawInitialDataState } | null
    theme:                Theme
    readOnly:             boolean
    qrAvailable:          boolean
    qrActive:             boolean
    onApi:                (editor: ExcalidrawImperativeAPI) => void
    onChange:             (elements: readonly ExcalidrawElement[], appState: AppState) => void
    onScroll:             (x: number, y: number, zoom: number) => void
    onExport:             (format: ExportFormat) => void
    onExportBook:         () => void
    onImport:             (file: File) => void
    onToggleQrs:          () => void
    onToggleTheme:        () => void
    onClear:              () => void
    attachment:           Blob | null
    agent:                string | null
    generating:           boolean
    aiSettings:           AiSettings
    onAiSettings:         (settings: AiSettings) => void
    onDownloadAttachment: () => void
    onUploadAttachment:   (file: File) => void
    onRemoveAttachment:   () => void
    onExplodeAttachment:  () => void
    onGenerate:           (opts: { append: boolean }) => void
    onCancelGenerate:     () => void
}): ReactElement => {
    /*  the root element, the Excalidraw API, the open export menu, attachment popup, and AI
        popup with their toggles, and the file picker of the import  */
    const root       = useRef<HTMLDivElement | null>(null)
    const excalidraw = useRef<ExcalidrawImperativeAPI | null>(null)
    const exportMenu = useRef<HTMLDivElement | null>(null)
    const attachMenu = useRef<HTMLDivElement | null>(null)
    const aiMenu     = useRef<HTMLDivElement | null>(null)
    const importFile = useRef<HTMLInputElement | null>(null)
    const [ exporting, setExporting ] = useState(false)
    const [ attaching, setAttaching ] = useState(false)
    const [ prompting, setPrompting ] = useState(false)

    /*  whether the canvas has any (non-deleted) element, initially from the scene of the page  */
    const [ content, setContent ] = useState(false)
    useEffect(() => {
        setContent(props.scene?.data.elements?.some((el) => !el.isDeleted) ?? false)
    }, [ props.scene ])

    /*  whether the view mode (Alt+R) or Zen mode (Alt+Z) of Excalidraw is enabled, which hides
        our buttons, too (in Zen mode, those at the top right and bottom slide out with its own
        ones), and closes our open export menu and popups  */
    const [ viewMode, setViewMode ] = useState(false)
    const [ zenMode,  setZenMode  ] = useState(false)
    const hidden = (viewMode && !props.readOnly) || zenMode
    useEffect(() => {
        if (!hidden)
            return
        setExporting(false)
        setAttaching(false)
        setPrompting(false)
    }, [ hidden ])

    /*  the latest props, for the callbacks passed to Excalidraw, which hence stay stable,
        so Excalidraw is not re-rendered on each re-rendering of the editor (e.g., by a preview)  */
    const latest = useRef(props)
    latest.current = props

    /*  close the open export menu and popups by a click outside of them or by the Escape key  */
    useDismiss(exporting, exportMenu, () => { setExporting(false) })
    useDismiss(attaching, attachMenu, () => { setAttaching(false) })
    useDismiss(prompting, aiMenu,     () => { setPrompting(false) })

    /*  keep the disabled library (which Excalidraw opens through its sidebar) and the disabled
        Mermaid-to-Excalidraw tool (which it opens through its text-to-diagram dialog) closed,
        follow its view and Zen modes, and pass the changes of the canvas on  */
    const onChange = useCallback((elements: readonly ExcalidrawElement[], appState: AppState): void => {
        if (appState.openSidebar?.name === "default" && appState.openSidebar.tab !== "search")
            excalidraw.current?.updateScene({ appState: { openSidebar: null } })
        if (appState.openDialog?.name === "ttd")
            excalidraw.current?.updateScene({ appState: { openDialog: null } })
        setViewMode(appState.viewModeEnabled)
        setZenMode(appState.zenModeEnabled)
        setContent(elements.some((el) => !el.isDeleted))
        latest.current.onChange(elements, appState)
    }, [])

    /*  pass the changes of the viewport (scroll position and zoom level) of the canvas on  */
    const onScrollChange = useCallback((x: number, y: number, zoom: AppState["zoom"]): void => {
        latest.current.onScroll(x, y, zoom.value)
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

    /*  zoom and scroll the canvas to fit all its elements, like "Zoom to fit all elements"
        (Shift+1) of Excalidraw, clear of its toolbar and properties panel (as the offsets
        of the canvas, which Excalidraw determines for its own action only)  */
    const zoomToFit = useCallback((): void => {
        const api    = excalidraw.current
        const canvas = root.current?.querySelector(".excalidraw-container")
        if (!api || !canvas)
            return
        const box     = canvas.getBoundingClientRect()
        const toolbar = canvas.querySelector(".App-toolbar")?.getBoundingClientRect()
        const panel   = canvas.querySelector(".App-menu__left")?.getBoundingClientRect()
        api.scrollToContent(api.getSceneElements(), {
            fitToContent:  true,
            canvasOffsets: {
                top:    (toolbar ? toolbar.bottom - box.top  : 0) + 16,
                left:   (panel   ? panel.right    - box.left : 0) + 16,
                right:  16,
                bottom: 16
            }
        })
    }, [])

    /*  the pressure toggle (not for a read-only share), the zoom-to-fit button (disabled on an
        empty canvas), and the QR-Code and theme toggles at the top right of the canvas (hidden in
        view mode, except the permanent one of a read-only share)  */
    const { qrAvailable, qrActive, theme, readOnly } = props
    const renderTopRightUI = useCallback(() => viewMode && !readOnly ? null : (
        <div className="toggles">
            {!readOnly && (
                <button
                    className={`dropdown-menu-button${pressure ? " active" : ""}`}
                    title={pressure ? "disable pressure sensitivity of pencil" : "enable pressure sensitivity of pencil"}
                    onClick={() => { pressureStore.set(!pressure) }}
                >
                    {PRESSURE_ICON}
                </button>
            )}
            <button
                className="dropdown-menu-button"
                title="zoom to fit all elements"
                disabled={!content}
                onClick={zoomToFit}
            >
                {FIT_ICON}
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
    ), [ viewMode, content, pressure, qrAvailable, qrActive, theme, readOnly ])

    /*  an empty main menu (instead of the default one), whose trigger is hidden, but keeps its
        place for the export menu toggle below (memoized, as a new child element would
        re-render Excalidraw)  */
    const mainMenu = useMemo(() => <MainMenu />, [])

    /*  switch the Zen or view mode of Excalidraw by a button, handing the keyboard focus over to
        Excalidraw, as the button disappears, so the shortcuts of Excalidraw still work  */
    const switchMode = useCallback(<K extends "zenModeEnabled" | "viewModeEnabled">(mode: Pick<AppState, K>): void => {
        excalidraw.current?.updateScene({ appState: mode })
        root.current?.querySelector<HTMLElement>(".excalidraw-container")?.focus()
    }, [])

    /*  the button clearing the canvas, right of the undo/redo buttons, and the Zen and view mode
        buttons, left of the help button, in the footer of Excalidraw (memoized, like the main menu),
        all hidden in view mode, where (except in the permanent one of a read-only share) only a
        button exiting it is shown, in the markup of the one of Excalidraw exiting its Zen mode  */
    const footer = useMemo(() => (
        <Footer>
            {!viewMode && (
                <button
                    className="dropdown-menu-button clear-canvas"
                    title="clear canvas"
                    onClick={() => { latest.current.onClear() }}
                >
                    {TRASH_ICON}
                </button>
            )}
            {!viewMode && (
                <div className="modes">
                    <button
                        className="dropdown-menu-button"
                        title="enable Zen mode (Alt+Z)"
                        onClick={() => { switchMode({ zenModeEnabled: true }) }}
                    >
                        {ZEN_ICON}
                    </button>
                    <button
                        className="dropdown-menu-button"
                        title="enable view mode (Alt+R)"
                        onClick={() => { switchMode({ viewModeEnabled: true }) }}
                    >
                        {VIEW_ICON}
                    </button>
                </div>
            )}
            {!readOnly && (
                <button
                    type="button"
                    className={`disable-zen-mode${viewMode && !zenMode ? " disable-zen-mode--visible" : ""}`}
                    title="disable view mode (Alt+R)"
                    onClick={() => { switchMode({ viewModeEnabled: false }) }}
                >
                    Exit view mode
                </button>
            )}
        </Footer>
    ), [ viewMode, zenMode, readOnly ])

    /*  toggle the laser pointer tool by "K" in the view mode, and the Zen mode by "Alt+Z"
        of the keyboard layout  */
    useKeyTweaks(excalidraw)

    /*  render the canvas with its toggles and the button clearing it, the export menu toggle,
        the import button, and the attachment and AI buttons  */
    return (
        <div className={`editor${viewMode && !readOnly ? " view-mode" : ""}`} ref={root}>
            {props.scene !== null && (
                <Excalidraw
                    key={props.scene.key}
                    initialData={props.scene.data}
                    theme={props.theme}
                    viewModeEnabled={props.readOnly ? true : undefined}
                    aiEnabled={false}
                    UIOptions={UI_OPTIONS}
                    onChange={onChange}
                    onScrollChange={onScrollChange}
                    excalidrawAPI={onApi}
                    renderTopRightUI={renderTopRightUI}
                >
                    {mainMenu}
                    {footer}
                </Excalidraw>
            )}

            {/*  the export menu toggle, the import button (with its hidden file picker), and the
                attachment and AI buttons, at the place of the main menu trigger of Excalidraw
                (in its markup, so they are styled like its other buttons, and the export menu
                like its dropdown menus, and hidden in view and Zen modes, and except the export
                menu toggle and the attachment button for a read-only share)  */}
            {props.scene !== null && !hidden && (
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
                    {!props.readOnly && (
                        <button
                            className="dropdown-menu-button"
                            title="import SVG or PNG image into page"
                            onClick={() => { importFile.current?.click() }}
                        >
                            {IMPORT_ICON}
                        </button>
                    )}
                    <ImagePicker picker={importFile} onFile={props.onImport} />
                    <div className="popup" ref={attachMenu}>
                        <button
                            className={`dropdown-menu-button${attaching ? " active" : ""}${props.attachment !== null ? " attached" : ""}`}
                            title="attachment of page"
                            onClick={() => { setAttaching(!attaching) }}
                        >
                            {ATTACHMENT_ICON}
                        </button>
                        {attaching && (
                            <AttachmentPopup
                                attachment={props.attachment}
                                readOnly={props.readOnly}
                                onDownload={props.onDownloadAttachment}
                                onUpload={(file) => {
                                    setAttaching(false)
                                    props.onUploadAttachment(file)
                                }}
                                onExplode={() => {
                                    setAttaching(false)
                                    props.onExplodeAttachment()
                                }}
                                onRemove={() => {
                                    setAttaching(false)
                                    props.onRemoveAttachment()
                                }}
                            />
                        )}
                    </div>
                    {props.agent !== null && !props.readOnly && (
                        <div className="popup" ref={aiMenu}>
                            <button
                                className={`dropdown-menu-button${prompting ? " active" : ""}${props.generating ? " generating" : ""}`}
                                title="AI generation of page"
                                onClick={() => { setPrompting(!prompting) }}
                            >
                                {AI_ICON}
                            </button>
                            {prompting && (
                                <AiPopup
                                    agent={props.agent}
                                    settings={props.aiSettings}
                                    content={content}
                                    generating={props.generating}
                                    onSettings={props.onAiSettings}
                                    onGenerate={(append) => {
                                        setPrompting(false)
                                        props.onGenerate({ append })
                                    }}
                                    onCancel={props.onCancelGenerate}
                                />
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

