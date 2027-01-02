/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { useEffect, useMemo, useRef, useState }  from "react"
import { flushSync }                             from "react-dom"
import type { ReactElement }                     from "react"

import { clientHash }                            from "../common/sketchbook-common"
import type { BookEntry, Info }                  from "../common/sketchbook-common"
import { Api, parseRoute, readClip, writeClip,
    watchClip }                                  from "./sketchbook-api"
import type { BookRef }                          from "./sketchbook-api"
import { ConfirmDialog, QrOverlay, qrCodes }     from "./sketchbook-ui-panel"
import type { QrCode }                           from "./sketchbook-ui-panel"
import { QR_ICON, SUN_ICON, MOON_ICON,
    ADD_ICON, CLONE_ICON, COPY_ICON,
    PASTE_ICON }                                 from "./sketchbook-ui-editor"
import { applyTheme, initialTheme }              from "./sketchbook-util-theme"
import type { Theme }                            from "./sketchbook-util-theme"
import { tileKey, cachedTile, cacheTile,
    samePng }                                    from "./sketchbook-util-cache"
import logoLight                                 from "../../etc/sketchbook-logo-light.svg"
import logoDark                                  from "../../etc/sketchbook-logo-dark.svg"

/*  the shelf kinds of the tabs  */
const KINDS = [ "temp", "user", "project" ] as const
type Kind = typeof KINDS[number]

/*  the delay (in milliseconds) of a listing of the books after a change, collecting the
    further changes until then (like the autosaves of the pages being edited)  */
const RELIST_DELAY = 1000

/*  the storage key of the last chosen tab, and its storage, if the browser grants access to it  */
const TAB_KEY = "sketchbook-tab"
const storage = ((): Storage | null => {
    try {
        return window.localStorage
    }
    catch {
        return null
    }
})()

/*  store an item in the storage, ignoring a missing access to it or its exhausted quota  */
const store = (key: string, value: string): void => {
    try {
        storage?.setItem(key, value)
    }
    catch {
        /*  the stored items are mere conveniences  */
    }
}

/*  determine the initial tab: the last chosen one, or else the one of the temporary shelves  */
const initialTab = (): Kind =>
    KINDS.find((kind) => kind === storage?.getItem(TAB_KEY)) ?? "temp"

/*  the storage key of the last seen books, shown at once until they are listed again  */
const CATALOG_KEY = "sketchbook-catalog"
const initialBooks = (): BookEntry[] => {
    try {
        const books: unknown = JSON.parse(storage?.getItem(CATALOG_KEY) ?? "[]")
        return Array.isArray(books) ? books as BookEntry[] : []
    }
    catch {
        return []
    }
}

/*  the key of the preview of a book (the rendering of its first page)  */
const previewKey = (entry: BookEntry): string =>
    tileKey(entry.shelf, entry.book, 1)

/*  open the editor of a book at its last selected page (through a reload on the changed route)  */
const openBook = (shelf: string, book: string): void => {
    window.location.hash = clientHash(shelf, book, "")
}

/*  the dashboard of the rich client: the tabs of the shelf kinds, each with the tiles of the books
    on its shelves (the most recently modified first, kept current by the change events of all
    books), which open their book in the editor by a click, are renamed in place, cloned, copied,
    and removed, plus the add tab, creating and opening a new book on the shelf of the kind for
    the caller, or pasting a copied book onto it  */
export const Dashboard = (): ReactElement => {
    const route = useMemo(() => parseRoute(window.location.hash), [])
    const api   = useMemo(() => new Api(route), [ route ])

    const [ books,    setBooks    ] = useState<BookEntry[]>(initialBooks)
    const [ previews, setPreviews ] = useState<Record<string, string>>({})
    const [ tab,      setTab      ] = useState<Kind>(initialTab)
    const [ error,    setError    ] = useState("")
    const [ editing,  setEditing  ] = useState<string | null>(null)
    const [ removal,  setRemoval  ] = useState<BookEntry | null>(null)
    const [ name,     setName     ] = useState("")
    const [ info,     setInfo     ] = useState<Info | null>(null)
    const [ qrs,      setQrs      ] = useState<QrCode[] | null>(null)
    const [ theme,    setTheme    ] = useState<Theme>(initialTheme)
    const [ clip,     setClip     ] = useState<BookRef | null>(readClip)

    /*  the input field of the name of a book during its in-place editing, its rename in flight,
        whether the reported failure is the one of a user action, the listing of the books in
        flight and the one following it, and the modification times and renderings of
        the books whose previews are shown or loaded  */
    const nameInput = useRef<HTMLInputElement | null>(null)
    const renaming  = useRef<Promise<void> | null>(null)
    const failed    = useRef(false)
    const listing   = useRef<Promise<void> | null>(null)
    const relisting = useRef<Promise<void> | null>(null)
    const stamps    = useRef(new Map<string, number>())
    const pngs      = useRef(new Map<string, Blob>())

    /*  run an action, reporting its failure, where the success of a background action (listing
        the books, loading their previews) keeps the reported failure of a user action  */
    const run = (action: () => Promise<void>, background = false): void => {
        action().then(() => {
            if (!background || !failed.current) {
                failed.current = false
                setError("")
            }
        }).catch((err: unknown) => {
            failed.current = !background
            setError(err instanceof Error ? err.message : String(err))
        })
    }

    /*  list the books, coalescing the calls during a listing into one subsequent listing,
        whose completion they all await (as a listing in flight may predate their change)  */
    const relist = (): Promise<void> => {
        if (relisting.current !== null)
            return relisting.current
        if (listing.current !== null) {
            /*  the failure of the listing in flight is reported to its own callers  */
            relisting.current = listing.current.catch(() => {}).then(() => {
                relisting.current = null
                return relist()
            })
            return relisting.current
        }
        listing.current = api.catalog().then((list) => {
            store(CATALOG_KEY, JSON.stringify(list))
            setBooks(list)
        }).finally(() => { listing.current = null })
        return listing.current
    }

    /*  show the rendering of a book as its preview  */
    const showPreview = (key: string, png: Blob): void => {
        pngs.current.set(key, png)
        const url = URL.createObjectURL(png)
        setPreviews((old) => {
            if (old[key] !== undefined)
                URL.revokeObjectURL(old[key])
            return { ...old, [key]: url }
        })
    }

    /*  load the preview of a book: at once from the cache (if not shown already), and, unless
        cached for its current modification time, from the service (caching it, but replacing
        it in the display only if changed), where a failure leaves it for the next listing  */
    const loadPreview = async (entry: BookEntry, key: string): Promise<void> => {
        if (!pngs.current.has(key)) {
            const tile = await cachedTile(key)
            if (stamps.current.get(key) !== entry.modified)
                return
            if (tile !== null && !pngs.current.has(key)) {
                showPreview(key, tile.png)
                if (tile.stamp === entry.modified)
                    return
            }
        }
        let png: Blob
        try {
            png = await api.of(entry.shelf, entry.book).png(1)
        }
        catch {
            if (stamps.current.get(key) === entry.modified)
                stamps.current.delete(key)
            return
        }
        if (stamps.current.get(key) !== entry.modified)
            return
        cacheTile(key, png, entry.modified).catch(() => {
            /*  ignore a failing cache, as it only speeds up the display  */
        })
        const shown = pngs.current.get(key)
        const same  = shown !== undefined && await samePng(shown, png)
        if (!same && stamps.current.get(key) === entry.modified)
            showPreview(key, png)
    }

    /*  load the previews of the listed books (unless loaded for their modification time
        already), and release the ones of the books gone meanwhile  */
    useEffect(() => {
        const keys = new Set(books.map((entry) => previewKey(entry)))
        for (const map of [ stamps.current, pngs.current ])
            for (const key of [ ...map.keys() ])
                if (!keys.has(key))
                    map.delete(key)
        setPreviews((old) => {
            const next: Record<string, string> = {}
            for (const [ key, url ] of Object.entries(old)) {
                if (keys.has(key))
                    next[key] = url
                else
                    URL.revokeObjectURL(url)
            }
            return next
        })
        for (const entry of books) {
            const key = previewKey(entry)
            if (stamps.current.get(key) === entry.modified)
                continue
            stamps.current.set(key, entry.modified)
            run(() => loadPreview(entry, key), true)
        }
    }, [ books ])

    /*  list the books, subscribe to the changes of all books, and reload on a changed route  */
    useEffect(() => {
        run(relist, true)
        run(async () => { setInfo(await api.info()) }, true)
        let timer: ReturnType<typeof setTimeout> | null = null
        const onChange = (): void => {
            if (timer === null) {
                timer = setTimeout(() => {
                    timer = null
                    run(relist, true)
                }, RELIST_DELAY)
            }
        }
        const unsubscribe = api.events(onChange, () => { run(relist, true) })
        const onRoute = (): void => { window.location.reload() }
        window.addEventListener("hashchange", onRoute)
        const unwatch = watchClip(setClip)
        return () => {
            if (timer !== null)
                clearTimeout(timer)
            unsubscribe()
            unwatch()
            window.removeEventListener("hashchange", onRoute)
        }
    }, [])

    /*  show the QR-Codes of the dashboard  */
    const showQrs = async (): Promise<void> => {
        const { info: latest, qrs: codes } = await qrCodes(api, route)
        setInfo(latest)
        setQrs(codes)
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

    /*  switch between the light and the dark theme  */
    const toggleTheme = (): void => {
        const next = theme === "dark" ? "light" : "dark"
        applyTheme(next, true)
        setTheme(next)
    }

    /*  select a tab, remembering it  */
    const select = (kind: Kind): void => {
        store(TAB_KEY, kind)
        setTab(kind)
    }

    /*  start the in-place editing of the name of a book, rendering and focusing its input field
        synchronously within the tap or click, as touch devices (especially iOS) show their
        on-screen keyboard only for a focus within a user gesture  */
    const editName = (key: string): void => {
        flushSync(() => { setEditing(key) })
        nameInput.current?.focus()
    }

    /*  rename a book (unless its name is empty or unchanged)  */
    const rename = async (entry: BookEntry, to: string): Promise<void> => {
        if (to === "" || to === entry.book)
            return
        await api.of(entry.shelf, entry.book).renameBook(to)
        await relist()
    }

    /*  remove a book (after its confirmation)  */
    const remove = async (entry: BookEntry): Promise<void> => {
        setRemoval(null)
        await api.of(entry.shelf, entry.book).removeBook()
        await relist()
    }

    /*  clone a book on its shelf (under the first free name)  */
    const clone = async (entry: BookEntry): Promise<void> => {
        await api.of(entry.shelf, entry.book).clone()
        await relist()
    }

    /*  paste the book of the clipboard onto the shelf of the current tab, under the entered name
        (or else the first free one)  */
    const paste = async (): Promise<void> => {
        const from = readClip()
        if (from === null || from.page !== undefined)
            return
        const book = name.trim()
        await api.of(from.shelf, from.book).clone(undefined, { shelf: tab, book: book !== "" ? book : undefined })
        setName("")
        await relist()
    }

    /*  create a new book on the shelf of the current tab (opening an existing one) and open it  */
    const create = async (): Promise<void> => {
        const book = name.trim()
        if (book === "")
            return
        await api.of(tab, book).open()
        openBook(tab, book)
    }

    /*  render the header (logo, tabs, and the QR-Code and theme toggles), the tiles of the books
        of the current tab, the add tab, the footer, the overlay of the QR-Codes, and the
        confirmation of a removal  */
    const shown = books.filter((entry) => entry.kind === tab)
    return (
        <div className="dashboard">
            <div className="dashboard-header">
                <img className="brand" src={theme === "dark" ? logoDark : logoLight} alt="SketchBook" />
                <div className="shelf-tabs">
                    {KINDS.map((kind) => (
                        <button key={kind} className={kind === tab ? "current" : ""} onClick={() => { select(kind) }}>
                            {kind} <span className="count">{books.filter((entry) => entry.kind === kind).length}</span>
                        </button>
                    ))}
                </div>
                <div className="toggles">
                    {info !== null && (
                        <button
                            className={qrs !== null ? "active" : ""}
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
                        title={theme === "dark" ? "switch to light theme" : "switch to dark theme"}
                        onClick={toggleTheme}
                    >
                        {theme === "dark" ? SUN_ICON : MOON_ICON}
                    </button>
                </div>
            </div>
            {error !== "" && <div className="dashboard-error">ERROR: {error}</div>}
            <div className="book-tiles">
                {shown.map((entry) => {
                    const key     = `${entry.shelf}/${entry.book}`
                    const preview = previews[previewKey(entry)]
                    return (
                        <div
                            key={key}
                            className="book-tile"
                            onClick={() => {
                                if (renaming.current === null)
                                    openBook(entry.shelf, entry.book)
                            }}
                        >
                            {preview !== undefined ?
                                <img src={preview} alt={`book ${entry.book}`} draggable={false} /> :
                                <div className="loading"><div className="spinner" /></div>}
                            {editing === key ? (
                                <div className="label">
                                    <input
                                        ref={nameInput}
                                        className="name"
                                        defaultValue={entry.book}
                                        placeholder="book"
                                        onClick={(ev) => { ev.stopPropagation() }}
                                        onKeyDown={(ev) => {
                                            if (ev.key === "Enter")
                                                ev.currentTarget.blur()
                                            else if (ev.key === "Escape") {
                                                ev.currentTarget.value = entry.book
                                                ev.currentTarget.blur()
                                            }
                                        }}
                                        onBlur={(ev) => {
                                            const to = ev.currentTarget.value.trim()
                                            setEditing(null)

                                            /*  ignore the opening of books until renamed (as the
                                                click on a tile which blurred the field would open
                                                the book under its old name)  */
                                            const pending = rename(entry, to).finally(() => { renaming.current = null })
                                            renaming.current = pending
                                            run(() => pending)
                                        }}
                                    />
                                </div>
                            ) : (
                                <div className="label">
                                    {entry.book}
                                    {entry.label !== "" && <span className="hint"> · {entry.label}</span>}
                                </div>
                            )}
                            <div className="actions" onClick={(ev) => { ev.stopPropagation() }}>
                                <button title="rename book" onClick={() => { editName(key) }}>✎</button>
                                <button title="clone book" onClick={() => { run(() => clone(entry)) }}>{CLONE_ICON}</button>
                                <button
                                    title="copy book"
                                    onClick={() => { writeClip({ shelf: entry.shelf, book: entry.book }) }}
                                >
                                    {COPY_ICON}
                                </button>
                                <button title="remove book" onClick={() => { setRemoval(entry) }}>✕</button>
                            </div>
                        </div>
                    )
                })}
                <div className="book-add">
                    <input
                        value={name}
                        placeholder="enter new book name..."
                        onChange={(ev) => { setName(ev.currentTarget.value) }}
                        onKeyDown={(ev) => {
                            if (ev.key === "Enter")
                                run(create)
                        }}
                    />
                    <button title="create and open book" onClick={() => { run(create) }}>
                        {ADD_ICON} Create Book
                    </button>
                    {clip !== null && clip.page === undefined && (
                        <button title={`paste book "${clip.book}"`} onClick={() => { run(paste) }}>
                            {PASTE_ICON} Paste Book
                        </button>
                    )}
                </div>
            </div>
            <div className="dashboard-footer">
                <b>SketchBook</b> {info?.version}<br />
                Copyright &copy; 2026-2027 Dr. Ralf S. Engelschall<br />
                Licensed under Apache-2.0
            </div>

            {qrs !== null && <QrOverlay qrs={qrs} onClose={() => { setQrs(null) }} />}

            {/*  the confirmation of the removal of a book  */}
            {removal !== null && (
                <ConfirmDialog
                    theme={theme}
                    title="Remove book"
                    onCancel={() => { setRemoval(null) }}
                    onConfirm={() => { run(() => remove(removal)) }}
                >
                    This will irreversibly remove the book &quot;{removal.book}&quot; with all its pages.
                    Are you sure?
                </ConfirmDialog>
            )}
        </div>
    )
}

