/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useRef, useState }           from "react"
import { flushSync }                             from "react-dom"
import type { DragEvent, ReactElement }          from "react"

import type { Page, BookInfo }                   from "../common/sketchbook-common"
import { shelfKind }                             from "./sketchbook-api"
import { CLONE_ICON, COPY_ICON, PASTE_ICON,
    ADD_ICON, EXIT_ICON, useDismiss }            from "./sketchbook-ui-editor"
import logoLight                                 from "../../etc/sketchbook-logo-light.svg"
import logoDark                                  from "../../etc/sketchbook-logo-dark.svg"
import type { Theme }                            from "./sketchbook-util-theme"

/*  the custom type of a dragged page tile  */
const DRAG_TYPE = "application/x-sketchbook-page"

/*  format a time (in milliseconds since the epoch) in local time as "YYYY-MM-DD HH:MM"  */
const timestamp = (time: number): string => {
    const d   = new Date(time)
    const pad = (n: number): string => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/*  the sidebar next to the editor: the logo, the info about the book (with the popup of its
    creation and modification times and its numbers of pages and attachments), the page tiles
    (selected by a click, renamed in place, cloned, copied, removed, and moved by drag and drop),
    the add tab (plus the paste tab of a copied page), and the footer  */
export const Sidebar = (props: {
    shelf:        string
    book:         string
    theme:        Theme
    version:      string
    error:        string
    pages:        Page[]
    tiles:        Record<number, string>
    current:      number
    pastable:     boolean
    run:          (action: () => Promise<void>) => void
    onInfo:       () => Promise<BookInfo>
    onSelect:     (page: number) => Promise<void>
    onAdd:        () => Promise<void>
    onMove:       (page: number, to: number) => Promise<void>
    onRename:     (page: number, alias: string) => Promise<void>
    onClone:      (page: number) => Promise<void>
    onCopy:       (page: number) => void
    onPaste:      () => Promise<void>
    onRemove:     (page: Page) => void
}): ReactElement => {
    /*  the page of the dragged tile, of the drop target, and of the alias in editing  */
    const [ dragged, setDragged ] = useState<number | null>(null)
    const [ target,  setTarget  ] = useState<number | null>(null)
    const [ editing, setEditing ] = useState<number | null>(null)

    /*  the input field of the alias of a page during its in-place editing  */
    const aliasInput = useRef<HTMLInputElement | null>(null)

    /*  the position of the open popup of the book information (vertically centered right of the
        book box, fixed, as the sidebar clips its content), its container, and its information  */
    const [ about,   setAbout   ] = useState<{ top: number, left: number } | null>(null)
    const [ details, setDetails ] = useState<BookInfo | null>(null)
    const aboutBox = useRef<HTMLDivElement | null>(null)
    useDismiss(about !== null, aboutBox, () => { setAbout(null) })
    const toggleAbout = (ev: { currentTarget: HTMLElement }): void => {
        const box = ev.currentTarget.getBoundingClientRect()
        setAbout(about !== null ? null : { top: box.top + box.height / 2, left: box.right + 12 })
    }

    /*  load the book information while its popup is open, anew on every change of the book
        (as each one refreshes the pages)  */
    const open = about !== null
    useEffect(() => {
        if (!open)
            return
        let valid = true
        props.onInfo().then((info) => {
            if (valid)
                setDetails(info)
        }).catch(() => {
            if (valid)
                setDetails(null)
        })
        return () => { valid = false }
    }, [ open, props.pages ])

    /*  start the in-place editing of the alias of a page, rendering and focusing its input field
        synchronously within the tap or click, as touch devices (especially iOS) show their
        on-screen keyboard only for a focus within a user gesture  */
    const editAlias = (page: number): void => {
        flushSync(() => { setEditing(page) })
        aliasInput.current?.focus()
    }

    /*  keep the current tile visible in the list of the tiles (e.g. a page appended by a
        generation), scrolled to its end for the last page (revealing the add tab), and else by
        the minimum distance, scrolling the list only (as scrollIntoView() would also scroll the
        clipping sidebar)  */
    const tilesList = useRef<HTMLDivElement | null>(null)
    useEffect(() => {
        const list = tilesList.current
        const tile = list?.querySelector<HTMLElement>(".tile.current")
        if (!list || !tile)
            return
        const top    = tile.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - 12
        const bottom = top + tile.offsetHeight + 24
        if (props.current === props.pages.length)
            list.scrollTo({ top: list.scrollHeight, behavior: "smooth" })
        else if (top < list.scrollTop)
            list.scrollTo({ top, behavior: "smooth" })
        else if (bottom > list.scrollTop + list.clientHeight)
            list.scrollTo({ top: bottom - list.clientHeight, behavior: "smooth" })
    }, [ props.current, props.pages.length ])

    /*  drag a tile, carrying its page and book as custom type (also across browser tabs)  */
    const onDragStart = (ev: DragEvent, page: number): void => {
        ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ shelf: props.shelf, book: props.book, page }))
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
        props.run(async () => {
            const from = JSON.parse(data) as { shelf: string, book: string, page: number }
            if (from.shelf === props.shelf && from.book === props.book && from.page !== page)
                await props.onMove(from.page, page)
        })
    }

    /*  the classes of a tile, marking the side of the drop target the dragged page lands on
        (or the entire drop target for a tile dragged from another browser tab)  */
    const tileClass = (page: number): string => {
        let cls = page === props.current ? "tile current" : "tile"
        if (page === dragged)
            cls += " dragged"
        else if (page === target)
            cls += dragged === null ? " drop" : dragged < page ? " drop-after" : " drop-before"
        return cls
    }

    /*  render the logo, the info, the tiles, the add tab, and the footer  */
    return (
        <div className="sidebar">
            <img
                className="logo"
                src={props.theme === "dark" ? logoDark : logoLight}
                alt="SketchBook"
                title="open dashboard"
                onClick={() => { window.location.hash = "#/" }}
            />
            <div className="info">
                <button className="add exit" title="open dashboard" onClick={() => { window.location.hash = "#/" }}>
                    {EXIT_ICON} Exit Book
                </button>
                <div className="about" ref={aboutBox}>
                    <div className={`book${open ? " active" : ""}`} title="information about book" onClick={toggleAbout}>
                        <div className="shelf"><span className="prefix">Shelf:</span> {shelfKind(props.shelf)}</div>
                        <span className="prefix">Book:</span> {props.book}
                    </div>
                    {about !== null && (
                        <div className="bubble" style={{ top: about.top, left: about.left }}>
                            <div className="title">Book Information</div>
                            <table>
                                <tbody>
                                    <tr><td>Created:</td><td>{details !== null ? timestamp(details.created) : "-"}</td></tr>
                                    <tr><td>Modified:</td><td>{details !== null ? timestamp(details.modified) : "-"}</td></tr>
                                    <tr><td>Pages:</td><td>{details?.pages ?? "-"}</td></tr>
                                    <tr><td>Attachments:</td><td>{details?.attachments ?? "-"}</td></tr>
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
                {props.error !== "" && <div className="error">ERROR: {props.error}</div>}
            </div>
            <div className="tiles" ref={tilesList}>
                {props.pages.map((p) => (
                    <div
                        key={p.page}
                        className={tileClass(p.page)}
                        draggable={editing !== p.page}
                        onClick={() => { props.run(() => props.onSelect(p.page)) }}
                        onDragStart={(ev) => { onDragStart(ev, p.page) }}
                        onDragOver={(ev) => { onDragOver(ev, p.page) }}
                        onDragLeave={() => { setTarget((old) => old === p.page ? null : old) }}
                        onDrop={(ev) => { onDrop(ev, p.page) }}
                        onDragEnd={() => {
                            setDragged(null)
                            setTarget(null)
                        }}
                    >
                        {props.tiles[p.page] !== undefined ?
                            <img src={props.tiles[p.page]} alt={`page ${p.page}`} draggable={false} /> :
                            <div className="loading"><div className="spinner" /></div>}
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
                                        setEditing(null)
                                        props.run(() => props.onRename(p.page, alias))
                                    }}
                                />
                            </div>
                        ) : (
                            <div className="label">{p.page}{p.alias !== undefined ? ` · ${p.alias}` : ""}</div>
                        )}
                        {/*  the actions (hidden during the alias editing, to leave room for its input field)  */}
                        {editing !== p.page && (
                            <div className="actions" onClick={(ev) => { ev.stopPropagation() }}>
                                <button
                                    title="rename"
                                    onClick={() => { editAlias(p.page) }}
                                >
                                    ✎
                                </button>
                                <button
                                    title="clone"
                                    onClick={() => { props.run(() => props.onClone(p.page)) }}
                                >
                                    {CLONE_ICON}
                                </button>
                                <button
                                    title="copy"
                                    onClick={() => { props.onCopy(p.page) }}
                                >
                                    {COPY_ICON}
                                </button>
                                <button
                                    title="remove"
                                    disabled={props.pages.length === 1}
                                    onClick={() => { props.onRemove(p) }}
                                >
                                    ✕
                                </button>
                            </div>
                        )}
                    </div>
                ))}
                <button className="add" title="add page" onClick={() => { props.run(props.onAdd) }}>
                    {ADD_ICON} Create Page
                </button>
                {props.pastable && (
                    <button className="add" title="paste page" onClick={() => { props.run(props.onPaste) }}>
                        {PASTE_ICON} Paste Page
                    </button>
                )}
            </div>
            <div className="footer">
                <b>SketchBook</b> {props.version}<br />
                Copyright &copy; 2026 Dr. Ralf S. Engelschall<br />
                Licensed under Apache-2.0
            </div>
        </div>
    )
}

