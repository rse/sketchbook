/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                from "node:fs"
import * as os                from "node:os"
import * as path              from "node:path"

import WebSocket              from "ws"

import { SHELF_ID }           from "../common/sketchbook-common.js"
import { writeAtomic }        from "./sketchbook-api-store.js"
import { NAME }               from "./sketchbook-api-url.js"
import { log, errorMessage }  from "./sketchbook-util-log.js"

/*  an entry of the index "index.json" of a book  */
interface IndexEntry {
    page:  number
    alias: string | null
    hash:  string | null
}

/*  a mirrored book: its local directory, its change event subscription
    (with its re-connection timer and delay), and its running and queued synchronizations  */
interface MirrorBook {
    shelf:   string
    book:    string
    dir:     string
    ws:      WebSocket | null
    timer:   ReturnType<typeof setTimeout> | null
    delay:   number
    syncing: Promise<void> | null
    pending: Promise<void> | null
    closed:  boolean
}

/*  the maximum number of concurrent fetches of the renderings of a book (well below the
    number of connections of a tunnel, see "sketchbook-util-pipenet.ts")  */
const FETCH_MAX = 4

/*  the page rendering file of an index entry  */
const pngFile = (entry: IndexEntry): string =>
    entry.alias !== null ? `${entry.page}-${entry.alias}.png` : `${entry.page}.png`

/*  parse the index of a book, rejecting entries which would escape the book directory  */
const parseIndex = (data: Buffer): IndexEntry[] => {
    const index = (JSON.parse(data.toString("utf8")) as { index?: unknown }).index
    if (!Array.isArray(index))
        throw new Error("invalid index (expected { index: [ ... ] })")
    return index.map((entry: Partial<IndexEntry>) => {
        if (!Number.isInteger(entry.page) || (entry.page as number) < 1
            || (entry.alias !== null && (typeof entry.alias !== "string" || !NAME.test(entry.alias)))
            || (entry.hash !== null && typeof entry.hash !== "string"))
            throw new Error("invalid index entry")
        return entry as IndexEntry
    })
}

/*  the local mirror of the books of a remote service, each holding the index "index.json" and
    the page renderings in "<tmpdir>/sketchbook-<session>/<shelf>/<book>/", copied verbatim from
    the service through its "/api" and kept current through its change events "/api/events"  */
export class SketchbookMirror {
    private dir:   string
    private books  = new Map<string, MirrorBook>()
    private closed = false

    /*  create the mirror of a session for the service at a base URL, accessed with
        the headers of the bridge (session and token)  */
    constructor (private base: URL, private headers: Record<string, string>, session: string) {
        this.dir = path.join(os.tmpdir(), `sketchbook-${session}`)
    }

    /*  mirror a book (synchronizing an already mirrored one), returning the path of its local index  */
    async open (shelf: string, book: string): Promise<string> {
        if (this.closed)
            throw new Error("mirror already closed")
        if (!SHELF_ID.test(shelf) || !NAME.test(book))
            throw new Error(`invalid book "${shelf}/${book}"`)
        const key = `${shelf}/${book}`
        let b = this.books.get(key)
        if (b === undefined) {
            b = { shelf, book, dir: path.join(this.dir, shelf, book),
                ws: null, timer: null, delay: 1000, syncing: null, pending: null, closed: false }
            this.books.set(key, b)
            try {
                await this.sync(b)
            }
            catch (err: unknown) {
                this.books.delete(key)
                throw err
            }
            this.subscribe(b)
        }
        else
            await this.sync(b)
        return path.join(b.dir, "index.json")
    }

    /*  stop mirroring, removing all mirrored books  */
    async close (): Promise<void> {
        this.closed = true
        const books = [ ...this.books.values() ]
        for (const b of books) {
            b.closed = true
            if (b.timer !== null)
                clearTimeout(b.timer)
            b.ws?.terminate()
        }
        await Promise.allSettled(books.flatMap((b) => [ b.syncing, b.pending ]))
        await fs.promises.rm(this.dir, { recursive: true, force: true })
    }

    /*  stop mirroring a book removed on the service, removing its local copy
        (unless the book was mirrored anew meanwhile)  */
    private async drop (b: MirrorBook): Promise<void> {
        const key = `${b.shelf}/${b.book}`
        b.closed = true
        if (b.timer !== null)
            clearTimeout(b.timer)
        b.ws?.terminate()
        if (this.books.get(key) === b)
            this.books.delete(key)
        await Promise.allSettled([ b.syncing, b.pending ])
        if (!this.books.has(key))
            await fs.promises.rm(b.dir, { recursive: true, force: true })
    }

    /*  synchronize a book, one at a time, where all requests during a running
        synchronization are coalesced into a single subsequent one  */
    private sync (b: MirrorBook): Promise<void> {
        if (b.syncing !== null) {
            b.pending ??= b.syncing.catch(() => {}).then(() => {
                b.pending = null
                return this.sync(b)
            })
            return b.pending
        }
        b.syncing = this.transfer(b).finally(() => { b.syncing = null })
        return b.syncing
    }

    /*  transfer the current state of a book: fetch its index, fetch the renderings whose hashes
        differ from the ones of the local index, write the index (plus its copy "index.watch.json",
        where both are written only on a change, as agents get notified on every rewrite of the
        copy), and finally remove the renderings no longer listed, so the index never lists a
        rendering which is not present  */
    private async transfer (b: MirrorBook): Promise<void> {
        const get = async (file: string): Promise<Buffer> => {
            const url      = new URL(`api/${encodeURIComponent(b.shelf)}/${encodeURIComponent(b.book)}/${file}`, this.base)
            const response = await fetch(url, { headers: this.headers, signal: AbortSignal.timeout(30 * 1000) })
            if (!response.ok)
                throw new Error(`failed to fetch "${file}" of book "${b.shelf}/${b.book}": HTTP ${response.status}`)
            return Buffer.from(await response.arrayBuffer())
        }
        const data   = await get("index.json")
        const remote = parseIndex(data)
        const file   = path.join(b.dir, "index.json")
        const local  = await fs.promises.readFile(file).then(parseIndex).catch((): IndexEntry[] => [])
        const known  = new Map(local.map((entry) => [ pngFile(entry), entry.hash ]))
        const wanted = new Set(remote.filter((entry) => entry.hash !== null).map((entry) => pngFile(entry)))
        await fs.promises.mkdir(b.dir, { recursive: true, mode: 0o700 })
        const present = new Set(await fs.promises.readdir(b.dir))
        const changed = remote.filter((entry) => entry.hash !== null
            && (known.get(pngFile(entry)) !== entry.hash || !present.has(pngFile(entry))))
        await Promise.all(Array.from({ length: Math.min(FETCH_MAX, changed.length) }, async () => {
            for (let entry = changed.shift(); entry !== undefined; entry = changed.shift())
                await writeAtomic(path.join(b.dir, pngFile(entry)), await get(`${entry.page}.png`))
        }))
        for (const name of [ "index.json", "index.watch.json" ]) {
            const target  = path.join(b.dir, name)
            const current = await fs.promises.readFile(target).catch(() => null)
            if (current === null || !current.equals(data))
                await writeAtomic(target, data)
        }
        for (const name of await fs.promises.readdir(b.dir))
            if (name.endsWith(".png") && !wanted.has(name))
                await fs.promises.rm(path.join(b.dir, name), { force: true })
    }

    /*  subscribe to the changes of a book, synchronizing it on every change and after every
        (re-)connection (to catch up with missed changes), re-connecting on connection loss  */
    private subscribe (b: MirrorBook): void {
        if (b.closed)
            return
        const url = new URL("api/events", this.base)
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
        const ws = new WebSocket(url, { headers: this.headers })
        const sync = (): void => {
            this.sync(b).catch((err: unknown) => {
                log.write("warning", `mcp: mirror: book "${b.shelf}/${b.book}": ${errorMessage(err)}`)
            })
        }
        ws.on("open", () => {
            b.delay = 1000
            ws.send(JSON.stringify({ shelf: b.shelf, book: b.book }))
            sync()
        })
        ws.on("message", (data) => {
            try {
                const change = JSON.parse(data.toString()) as { op?: unknown }
                if (change.op === "remove")
                    this.drop(b).catch((err: unknown) => {
                        log.write("warning", `mcp: mirror: book "${b.shelf}/${b.book}": ${errorMessage(err)}`)
                    })
                else if (typeof change.op === "string")
                    sync()
            }
            catch (_err: unknown) {
                /*  ignore non-change messages  */
            }
        })
        ws.on("error", (err: Error) => {
            log.write("warning", `mcp: mirror: events of book "${b.shelf}/${b.book}": ${errorMessage(err)}`)
        })
        ws.on("close", () => {
            b.ws = null
            if (!b.closed) {
                b.timer = setTimeout(() => {
                    b.timer = null
                    this.subscribe(b)
                }, b.delay)
                b.delay = Math.min(b.delay * 2, 60 * 1000)
            }
        })
        b.ws = ws
    }
}

