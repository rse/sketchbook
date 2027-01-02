/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useLayoutEffect,
    useRef, useState }                           from "react"
import { flushSync }                             from "react-dom"
import type { CSSProperties, DragEvent,
    ReactElement }                               from "react"

import { SHARE_LABEL, SHARE_TTL }                from "../common/sketchbook-common"
import type { Page, BookInfo, Share }            from "../common/sketchbook-common"
import { shelfKind }                             from "./sketchbook-api"
import type { ShareOptions }                     from "./sketchbook-api"
import { CLONE_ICON, COPY_ICON, PASTE_ICON,
    ADD_ICON, EXIT_ICON, QR_ICON, useDismiss }   from "./sketchbook-ui-editor"
import logoLight                                 from "../../etc/sketchbook-logo-light.svg"
import logoDark                                  from "../../etc/sketchbook-logo-dark.svg"
import type { Theme }                            from "./sketchbook-util-theme"

/*  the custom type of a dragged page tile  */
const DRAG_TYPE = "application/x-sketchbook-page"

/*  the default validity of a share of a book (in days)  */
const SHARE_DAYS = SHARE_TTL / (24 * 60 * 60)

/*  format a time (in milliseconds since the epoch) in local time as "YYYY-MM-DD HH:MM"  */
const timestamp = (time: number): string => {
    const d   = new Date(time)
    const pad = (n: number): string => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/*  the sidebar next to the editor: the logo, the info about the book (with the popup of the
    URIs of the book and its current page, in the canonical form with the explicit shelf id and,
    if different, in the form with the shelf keyword, its creation and modification times, its
    numbers of pages and attachments, and its shares, created, shown, and revoked there), the
    page tiles (selected by a click, renamed in place, cloned, copied, removed, and moved by drag
    and drop), the add tab (plus the paste tab of a copied page), and the footer, where a share
    session neither reaches the dashboard nor copies or pastes pages, nor sees the shares, a
    read-only one only selects the pages, and an embedded client does not reach the dashboard  */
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
    guest:        boolean
    pinned:       boolean
    readOnly:     boolean
    run:          (action: () => Promise<void>) => void
    onInfo:       () => Promise<BookInfo & { shelf: string }>
    onShares:     () => Promise<Share[]>
    onShare:      (opts: ShareOptions) => Promise<void>
    onShowShare:  (share: Share) => void
    onRevoke:     (id: string) => Promise<void>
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

    /*  the anchor of the open popup of the book information (the vertical center and the right
        edge of the book box, as the popup is fixed, because the sidebar clips its content), its
        placement (its top and the offset of its arrow, once measured), its information, the
        shares of the book (reloaded on every change counted by "sharing"), the label and the AI
        grant of a new share, and its container and bubble  */
    const [ about,   setAbout   ] = useState<{ center: number, left: number } | null>(null)
    const [ place,   setPlace   ] = useState<{ top: number, arrow: number } | null>(null)
    const [ details, setDetails ] = useState<(BookInfo & { shelf: string }) | null>(null)
    const [ shares,  setShares  ] = useState<Share[]>([])
    const [ sharing, setSharing ] = useState(0)
    const [ label,   setLabel   ] = useState("")
    const [ ai,      setAi      ] = useState(false)
    const aboutBox = useRef<HTMLDivElement | null>(null)
    const bubble   = useRef<HTMLDivElement | null>(null)
    useDismiss(about !== null, aboutBox, () => { setAbout(null) })

    /*  toggle the popup of the book information, anchored right of the clicked book box  */
    const toggleAbout = (ev: { currentTarget: HTMLElement }): void => {
        const box = ev.currentTarget.getBoundingClientRect()
        setPlace(null)
        setAbout(about !== null ? null : { center: box.top + box.height / 2, left: box.right + 12 })
    }

    /*  place the popup vertically centered at the book box, but never above the bottom of the
        top-level row of buttons of the canvas (anew on every change of its height), with its
        arrow still pointing at the book box  */
    useLayoutEffect(() => {
        const el = bubble.current
        if (about === null || el === null)
            return
        const arrange = (): void => {
            const limit = Math.max(0, ...[ ".panel > .editor .canvas-actions", ".panel > .editor .App-menu_top" ]
                .map((selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0)) + 8
            const top   = Math.max(about.center - el.offsetHeight / 2, limit)
            setPlace({ top, arrow: about.center - top })
        }
        arrange()
        const observer = new ResizeObserver(arrange)
        observer.observe(el)
        return () => { observer.disconnect() }
    }, [ about ])

    /*  load the book information while its popup is open, anew on every change of the book
        (as each one refreshes the pages)  */
    const open = about !== null
    const uris = details === null ? [] : [ ...new Set([ details.shelf, shelfKind(details.shelf) ]) ]
        .map((shelf) => `sk://${shelf}/${props.book}`)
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

    /*  load the shares of the book while its popup is open (not for a share session itself),
        anew on every creation or revocation of one  */
    useEffect(() => {
        if (!open || props.guest)
            return
        let valid = true
        props.onShares().then((list) => {
            if (valid)
                setShares(list)
        }).catch(() => {
            if (valid)
                setShares([])
        })
        return () => { valid = false }
    }, [ open, sharing ])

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
            const from = JSON.parse(data) as Partial<{ shelf: string, book: string, page: number }>
            if (from.shelf === props.shelf && from.book === props.book
                && typeof from.page === "number" && from.page !== page)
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

    /*  create a share of the book (with the grant of the AI generation for a read-write one only)  */
    const createShare = (mode: Share["mode"]): void => {
        props.run(async () => {
            await props.onShare({ mode, grants: mode === "read-write" && ai ? [ "ai" ] : [],
                label: label.trim() !== "" ? label.trim() : SHARE_LABEL })
            setSharing((old) => old + 1)
        })
    }

    /*  render the logo, the info, the tiles, the add tab, and the footer (where a client pinned
        to its book, like a share session or an embedded one, has no way to the dashboard)  */
    return (
        <div className={`sidebar${props.pinned ? " pinned" : ""}`}>
            <img
                className="logo"
                src={props.theme === "dark" ? logoDark : logoLight}
                alt="SketchBook"
                title={props.pinned ? undefined : "open dashboard"}
                onClick={() => {
                    if (!props.pinned)
                        window.location.hash = "#/"
                }}
            />
            <div className="info">
                {!props.pinned && (
                    <button className="add exit" title="open dashboard" onClick={() => { window.location.hash = "#/" }}>
                        {EXIT_ICON} Exit Book
                    </button>
                )}
                <div className="about" ref={aboutBox}>
                    <div className={`book${open ? " active" : ""}`} title="information about book" onClick={toggleAbout}>
                        <div className="shelf"><span className="prefix">Shelf:</span> {shelfKind(props.shelf)}</div>
                        <span className="prefix">Book:</span> {props.book}
                    </div>
                    {about !== null && (
                        <div
                            className="bubble"
                            ref={bubble}
                            style={{ top: place?.top ?? about.center, left: about.left,
                                visibility: place === null ? "hidden" : undefined,
                                "--arrow": `${place?.arrow ?? 0}px` } as CSSProperties}
                        >
                            <div className="title">Book Information</div>
                            <table>
                                <tbody>
                                    <tr>
                                        <td>Book URI:</td>
                                        <td className="uri">{uris.length > 0 ? uris.map((uri) => <div key={uri}>{uri}</div>) : "-"}</td>
                                    </tr>
                                    <tr>
                                        <td>Page URI:</td>
                                        <td className="uri">
                                            {uris.length > 0 ? uris.map((uri) => <div key={uri}>{uri}#{props.current}</div>) : "-"}
                                        </td>
                                    </tr>
                                    <tr><td>Created:</td><td>{details !== null ? timestamp(details.created) : "-"}</td></tr>
                                    <tr><td>Modified:</td><td>{details !== null ? timestamp(details.modified) : "-"}</td></tr>
                                    <tr><td>Pages:</td><td>{details?.pages ?? "-"}</td></tr>
                                    <tr><td>Attachments:</td><td>{details?.attachments ?? "-"}</td></tr>
                                </tbody>
                            </table>
                            {!props.guest && (
                                <div className="shares">
                                    <div className="title">Book Shares</div>
                                    {shares.map((share) => (
                                        <div className="share" key={share.id}>
                                            <span title={`until ${timestamp(share.expires)}`}>
                                                {share.label} · {share.mode === "read-write" ? "RW" : "RO"}
                                                {share.grants.map((grant) => `+${grant.toUpperCase()}`).join("")}
                                                {" · "}{timestamp(share.expires).replace(/ .*$/, "")}
                                            </span>
                                            <button
                                                title="show QR-Codes and copy link"
                                                onClick={() => { props.onShowShare(share) }}
                                            >
                                                {QR_ICON}
                                            </button>
                                            <button
                                                title="revoke share"
                                                onClick={() => {
                                                    props.run(async () => {
                                                        await props.onRevoke(share.id)
                                                        setSharing((old) => old + 1)
                                                    })
                                                }}
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    ))}
                                    <input
                                        className="label"
                                        value={label}
                                        placeholder={`label of new share (${SHARE_LABEL})`}
                                        maxLength={64}
                                        onChange={(ev) => { setLabel(ev.target.value) }}
                                    />
                                    <label className="grant">
                                        <input type="checkbox" checked={ai} onChange={(ev) => { setAi(ev.target.checked) }} />
                                        grant AI generation
                                    </label>
                                    <div className="create">
                                        <button
                                            title={`share book read-only for ${SHARE_DAYS} days`}
                                            disabled={ai}
                                            onClick={() => { createShare("read-only") }}
                                        >
                                            Share Read-Only
                                        </button>
                                        <button title={`share book read-write for ${SHARE_DAYS} days`} onClick={() => { createShare("read-write") }}>
                                            Share Read-Write
                                        </button>
                                    </div>
                                </div>
                            )}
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
                        draggable={editing !== p.page && !props.readOnly}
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
                        {/*  the actions (hidden during the alias editing, to leave room for its input field,
                            and for a read-only share, and without copying for any share)  */}
                        {editing !== p.page && !props.readOnly && (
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
                                {!props.guest && (
                                    <button
                                        title="copy"
                                        onClick={() => { props.onCopy(p.page) }}
                                    >
                                        {COPY_ICON}
                                    </button>
                                )}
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
                {!props.readOnly && (
                    <button className="add" title="add page" onClick={() => { props.run(props.onAdd) }}>
                        {ADD_ICON} Create Page
                    </button>
                )}
                {props.pastable && !props.guest && (
                    <button className="add" title="paste page" onClick={() => { props.run(props.onPaste) }}>
                        {PASTE_ICON} Paste Page
                    </button>
                )}
            </div>
            <div className="footer">
                <b>SketchBook</b> {props.version}<br />
                Copyright &copy; 2026-2027<br />
                Dr. Ralf S. Engelschall<br />
                Licensed under Apache-2.0
            </div>
        </div>
    )
}

