/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                        from "node:fs"
import * as path                      from "node:path"
import * as crypto                    from "node:crypto"
import { execFileSync }               from "node:child_process"
import { EventEmitter }               from "node:events"

import { SHELF_ID, REMOTE_SESSION,
    EMPTY_SCENE, BLANK_SVG }          from "../common/sketchbook-common.js"
import type { Page, Change,
    BookEntry, BookInfo }             from "../common/sketchbook-common.js"
import { NAME }                       from "./sketchbook-api-url.js"
import type { SketchbookRef }         from "./sketchbook-api-url.js"
import type { ImportFormat }          from "./sketchbook-util-import.js"

/*  the rendering of an empty page (a white 1x1 PNG)  */
const BLANK_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64")

/*  the signature of a PNG file, and the start of an SVG file (after an optional XML declaration)  */
export const PNG_SIGNATURE = Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ])
const SVG_START            = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg[\s>]/

/*  the error of a store (or generation) operation, classified for its callers  */
export class SketchBookError extends Error {
    constructor (readonly kind: "invalid" | "missing" | "conflict" | "failed", message: string) {
        super(message)
    }
}

/*  the shelf directories: the base of the temporary shelves (one per session), the user shelf
    (also holding the registry of the project shelves), and the default project shelf (if any)  */
export interface StoreDirs {
    temp:    string
    user:    string
    project: string | null
}

/*  the context of a caller, relative to which the shelf keywords are resolved: its session
    and the project directory bound to it (null: explicitly none, undefined: the default one)  */
export interface ShelfContext {
    session?: string
    project?: string | null
}

/*  a change of a book, emitted as event "change" (with the book directory)  */
export interface StoreChange extends Change {
    dir: string
}

/*  the files of a page (its scene, its renderings, and its optional attachment of one of the
    attachment formats), the page file pattern, and the base name of a page  */
const SUFFIXES  = [ ".excalidraw", ".png", ".svg", "@.png", "@.svg" ] as const
const ATTACHED  = [ "png", "svg" ] as const
const PAGE_FILE = /^([1-9]\d*)(?:-([a-z][a-z0-9_-]{0,63}))?\.excalidraw$/
const baseName  = (p: Page): string => p.alias !== undefined ? `${p.page}-${p.alias}` : String(p.page)

/*  determine the default project directory "<git-root>/.sketchbook/" of a directory (null outside Git)  */
export const projectDirOf = (cwd: string): string | null => {
    try {
        const root = execFileSync("git", [ "rev-parse", "--show-toplevel" ],
            { cwd, encoding: "utf8", stdio: [ "ignore", "pipe", "ignore" ] }).trim()
        return path.join(root, ".sketchbook")
    }
    catch (_err: unknown) {
        return null
    }
}

/*  determine the project directory of a command: the explicitly given one (option "--project-dir"),
    else the default one of the working directory  */
export const projectDirFor = (dir: string | undefined): string | null =>
    dir !== undefined ? path.resolve(dir) : projectDirOf(process.cwd())

/*  derive the stable id "P-<id>" of the project shelf of a project directory  */
const projectShelf = (dir: string): string => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    const digest   = crypto.createHash("sha256").update(dir).digest()
    return "P-" + Array.from(digest.subarray(0, 8), (byte) => alphabet[byte % alphabet.length]).join("")
}

/*  write a file atomically, through a temporary file and a rename  */
export const writeAtomic = async (file: string, data: string | Buffer): Promise<void> => {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(6).toString("hex")}`)
    try {
        await fs.promises.writeFile(tmp, data)
        await fs.promises.rename(tmp, file)
    }
    catch (err: unknown) {
        await fs.promises.rm(tmp, { force: true })
        throw err
    }
}

/*  resolve a file operation, or null on a missing file (e.g. a page without its rendering)  */
const ifExists = <T>(op: Promise<T>): Promise<T | null> =>
    op.catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT")
            return null
        throw err
    })

/*  the store of the books: each book is the directory "<shelf-dir>/books/<book>/",
    holding its pages as "<n>[-<alias>].{excalidraw,png,svg}" (plus their attachments
    "<n>[-<alias>]@.{png,svg}") and their index in "index.json"  */
export class SketchBookStore extends EventEmitter<{ change: [ StoreChange ] }> {
    private locks                                = new Map<string, Promise<void>>()
    private projects: Map<string, string> | null = null
    private hashes                               = new Map<string, Map<string, string>>()

    constructor (private dirs: StoreDirs) {
        super()
        this.setMaxListeners(0)
    }

    /*  the file of the registry of the project shelves (their ids and project directories)  */
    private get registryFile (): string {
        return path.join(this.dirs.user, "projects.json")
    }

    /*  access the registry of the project shelves, loading it once (ignoring invalid entries)  */
    private registry (): Map<string, string> {
        if (this.projects === null) {
            let data: unknown = {}
            try {
                data = JSON.parse(fs.readFileSync(this.registryFile, "utf8"))
            }
            catch (err: unknown) {
                if ((err as NodeJS.ErrnoException).code !== "ENOENT" && !(err instanceof SyntaxError))
                    throw err
            }
            this.projects = new Map(Object.entries(typeof data === "object" && data !== null ? data : {})
                .filter((entry): entry is [ string, string ] =>
                    entry[0].startsWith("P-") && SHELF_ID.test(entry[0]) && typeof entry[1] === "string"))
        }
        return this.projects
    }

    /*  register a project directory as a project shelf (persistently), returning its id  */
    private async registerProject (dir: string): Promise<string> {
        const shelf = projectShelf(dir)
        return this.locked(this.registryFile, async () => {
            /*  re-load a possibly stale registry, to keep the registrations of other processes  */
            if (!this.registry().has(shelf))
                this.projects = null
            const projects = this.registry()
            const known    = projects.get(shelf)
            if (known === undefined) {
                await fs.promises.mkdir(this.dirs.user, { recursive: true })
                await writeAtomic(this.registryFile,
                    `${JSON.stringify({ ...Object.fromEntries(projects), [shelf]: dir }, null, 4)}\n`)
                projects.set(shelf, dir)
            }
            else if (known !== dir)
                throw new SketchBookError("conflict", `project shelf "${shelf}" already used by "${known}"`)
            return shelf
        })
    }

    /*  resolve a shelf keyword relative to a caller into an explicit shelf id
        (registering the project directory of a project shelf on the fly)  */
    async resolveShelf (shelf: string, ctx: ShelfContext): Promise<string> {
        if (shelf === "temp")
            return `T-${ctx.session ?? REMOTE_SESSION}`
        else if (shelf === "project") {
            const project = ctx.project !== undefined ? ctx.project : this.dirs.project
            if (project === null)
                throw new SketchBookError("conflict", "shelf \"project\" unavailable (not inside a Git working copy)")
            return this.registerProject(project)
        }
        else if (SHELF_ID.test(shelf))
            return shelf
        throw new SketchBookError("invalid", `invalid shelf "${shelf}"`)
    }

    /*  resolve the "books" directory of an explicit shelf id  */
    private booksDir (shelf: string): string {
        let root: string
        if (shelf === "user")
            root = this.dirs.user
        else if (SHELF_ID.test(shelf) && shelf.startsWith("T-"))
            root = path.join(this.dirs.temp, shelf.slice(2))
        else if (SHELF_ID.test(shelf) && shelf.startsWith("P-")) {
            /*  re-load a possibly stale registry, to find the registrations of other processes  */
            if (!this.registry().has(shelf))
                this.projects = null
            const project = this.registry().get(shelf)
            if (project === undefined)
                throw new SketchBookError("missing", `unknown project shelf "${shelf}"`)
            root = project
        }
        else
            throw new SketchBookError("invalid", `invalid shelf "${shelf}" (expected an explicit shelf id)`)
        return path.join(root, "books")
    }

    /*  resolve the directory of a book, which has to stay inside the "books" directory  */
    bookDir (ref: SketchbookRef): string {
        const root = path.resolve(this.booksDir(ref.shelf))
        if (!NAME.test(ref.book))
            throw new SketchBookError("invalid", `invalid book name "${ref.book}"`)
        const dir = path.resolve(root, ref.book)
        const rel = path.relative(root, dir)
        if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel))
            throw new SketchBookError("invalid", `invalid book name "${ref.book}"`)
        return dir
    }

    /*  serialize all accesses of a book through a promise chain per book directory  */
    private async locked<T> (dir: string, fn: () => Promise<T>): Promise<T> {
        const run  = (this.locks.get(dir) ?? Promise.resolve()).then(fn)
        const done = run.then(() => {}, () => {})
        this.locks.set(dir, done)
        try {
            return await run
        }
        finally {
            if (this.locks.get(dir) === done)
                this.locks.delete(dir)
        }
    }

    /*  scan the pages of a book, ordered by position (null if the book is missing), where neither
        its "books" directory, nor its directory, nor any of its files may be a symbolic link, as
        it could lead outside the shelf, unseen by the path containment check of bookDir()  */
    private async scan (dir: string): Promise<Page[] | null> {
        for (const d of [ path.dirname(dir), dir ])
            if ((await ifExists(fs.promises.lstat(d)))?.isSymbolicLink() === true)
                throw new SketchBookError("invalid", `book "${path.basename(dir)}" is behind a symbolic link`)
        const files = await ifExists(fs.promises.readdir(dir, { withFileTypes: true }))
        if (files === null)
            return null
        const pages: Page[] = []
        for (const entry of files) {
            if (entry.isSymbolicLink())
                throw new SketchBookError("invalid", `file "${entry.name}" of book "${path.basename(dir)}" is a symbolic link`)
            const m = entry.name.match(PAGE_FILE)
            if (m !== null)
                pages.push(m[2] !== undefined ? { page: Number(m[1]), alias: m[2] } : { page: Number(m[1]) })
        }
        return pages.sort((a, b) => a.page - b.page)
    }

    /*  scan the pages of an existing book  */
    private async scanExisting (ref: SketchbookRef, dir: string): Promise<Page[]> {
        const pages = await this.scan(dir)
        if (pages === null)
            throw new SketchBookError("missing", `book "${ref.book}" not found`)
        return pages
    }

    /*  find the page of a reference among the pages of a book  */
    private find (ref: SketchbookRef, pages: Page[]): Page {
        if (ref.page === undefined && ref.alias === undefined)
            throw new SketchBookError("invalid", "page or alias required")
        const page = pages.find((p) => ref.page !== undefined ? p.page === ref.page : p.alias === ref.alias)
        if (page === undefined)
            throw new SketchBookError("missing", `page "${ref.page ?? ref.alias}" of book "${ref.book}" not found`)
        return page
    }

    /*  determine the format of the attachment of a page (null for a page without one)  */
    private attached (dir: string, page: Page): ImportFormat | null {
        return ATTACHED.find((format) => fs.existsSync(path.join(dir, `${baseName(page)}@.${format}`))) ?? null
    }

    /*  determine whether a page is blank, i.e., its SVG rendering is the one of an empty page
        (reading it only if it is of the size of this rendering)  */
    private async blank (dir: string, page: Page): Promise<boolean> {
        const file = path.join(dir, `${baseName(page)}.svg`)
        const stat = await ifExists(fs.promises.stat(file))
        if (stat === null || stat.size !== Buffer.byteLength(BLANK_SVG))
            return false
        return await ifExists(fs.promises.readFile(file, "utf8")) === BLANK_SVG
    }

    /*  rewrite the index of a book: its pages with their aliases, the SHA-1 hashes of their
        PNG renderings (null for a page without one), the formats of their attachments
        (null for a page without one), and whether they are blank (their SVG rendering is the
        one of an empty page), replacing the legacy "index.txt", plus its copy
        "index.watch.json", which agents re-write to get notified on changes, where the hash of
        a PNG file unchanged since the last index (same name, inode, size, and modification
        time) is taken over, instead of reading and hashing it again  */
    private async index (dir: string): Promise<void> {
        const pages  = await this.scan(dir) ?? []
        const known  = this.hashes.get(dir)
        const hashes = new Map<string, string>()
        const index  = await Promise.all(pages.map(async (p) => {
            const file = path.join(dir, `${baseName(p)}.png`)
            const stat = await ifExists(fs.promises.stat(file))
            const key  = stat !== null ? `${file}:${stat.ino}:${stat.size}:${stat.mtimeMs}` : ""
            let hash   = stat !== null ? known?.get(key) ?? null : null
            if (stat !== null && hash === null) {
                const png = await ifExists(fs.promises.readFile(file))
                hash = png !== null ? crypto.createHash("sha1").update(png).digest("hex") : null
            }
            if (hash !== null)
                hashes.set(key, hash)
            return { page: p.page, alias: p.alias ?? null, hash, attachment: this.attached(dir, p),
                blank: await this.blank(dir, p) }
        }))
        this.hashes.set(dir, hashes)
        const data = `${JSON.stringify({ index }, null, 4)}\n`
        await writeAtomic(path.join(dir, "index.json"),       data)
        await writeAtomic(path.join(dir, "index.watch.json"), data)
        await fs.promises.rm(path.join(dir, "index.txt"), { force: true })
    }

    /*  emit a change of a book (optionally also of the attachment of the page)  */
    private changed (ref: SketchbookRef, dir: string, page: number, op: Change["op"],
        extra: Pick<Change, "from" | "to" | "attachment"> = {}): void {
        const change: StoreChange = { shelf: ref.shelf, book: ref.book, page, op, ...extra, dir }
        this.emit("change", change)
    }

    /*  re-layout the pages of a book into a new order (with optionally changed aliases), renumbering
        them by position, in two phases through temporary names, as the new names may collide  */
    private async relayout (dir: string, order: { from: Page, alias?: string }[]): Promise<Page[]> {
        const pages = order.map((entry, i): Page =>
            entry.alias !== undefined ? { page: i + 1, alias: entry.alias } : { page: i + 1 })
        const moves = order.map((entry, i) => ({ src: baseName(entry.from), dst: baseName(pages[i]) }))
            .filter((move) => move.src !== move.dst)
        for (const move of moves)
            for (const suffix of SUFFIXES)
                await ifExists(fs.promises.rename(path.join(dir, `${move.src}${suffix}`), path.join(dir, `.relayout-${move.src}${suffix}`)))
        for (const move of moves)
            for (const suffix of SUFFIXES)
                await ifExists(fs.promises.rename(path.join(dir, `.relayout-${move.src}${suffix}`), path.join(dir, `${move.dst}${suffix}`)))
        return pages
    }

    /*  open a book, creating it with an initial empty page if it is missing or empty
        (and creating the index of a book which still lacks it or its copy)  */
    async openBook (ref: SketchbookRef): Promise<{ dir: string, pages: (Page & { png: string })[] }> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            let pages = await this.scan(dir) ?? []
            if (pages.length === 0) {
                await fs.promises.mkdir(dir, { recursive: true })
                await writeAtomic(path.join(dir, "1.excalidraw"), EMPTY_SCENE)
                await writeAtomic(path.join(dir, "1.png"),        BLANK_PNG)
                await writeAtomic(path.join(dir, "1.svg"),        BLANK_SVG)
                await this.index(dir)
                pages = [ { page: 1 } ]
                this.changed(ref, dir, 1, "create")
            }
            else if (!fs.existsSync(path.join(dir, "index.json")) || !fs.existsSync(path.join(dir, "index.watch.json")))
                await this.index(dir)
            return { dir, pages: pages.map((p) => ({ ...p, png: path.join(dir, `${baseName(p)}.png`) })) }
        })
    }

    /*  create a book with an initial empty page if it is missing or empty or, with a page or alias,
        an empty page (where a page number one beyond the last page or an unknown alias appends it,
        like a write), keeping an existing book or page untouched, and reporting the page (the
        first one for a book) and whether it was created  */
    async createPage (ref: SketchbookRef): Promise<{ page: Page, created: boolean }> {
        if (ref.alias !== undefined && !NAME.test(ref.alias))
            throw new SketchBookError("invalid", `invalid page alias "${ref.alias}"`)
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scan(dir) ?? []
            const whole = ref.page === undefined && ref.alias === undefined
            const found = whole ? pages[0] :
                pages.find((p) => ref.page !== undefined ? p.page === ref.page : p.alias === ref.alias)
            if (found !== undefined)
                return { page: found, created: false }
            let page: Page
            if (whole || ref.page === pages.length + 1)
                page = { page: pages.length + 1 }
            else if (ref.page === undefined && ref.alias !== undefined)
                page = { page: pages.length + 1, alias: ref.alias }
            else
                throw new SketchBookError("invalid", `page "${ref.page}" of book "${ref.book}" ` +
                    `is not the next page "${pages.length + 1}"`)
            await fs.promises.mkdir(dir, { recursive: true })
            await writeAtomic(path.join(dir, `${baseName(page)}.excalidraw`), EMPTY_SCENE)
            await writeAtomic(path.join(dir, `${baseName(page)}.png`),        BLANK_PNG)
            await writeAtomic(path.join(dir, `${baseName(page)}.svg`),        BLANK_SVG)
            await this.index(dir)
            this.changed(ref, dir, page.page, "create")
            return { page, created: true }
        })
    }

    /*  list the books of a shelf  */
    async listBooks (shelf: string): Promise<string[]> {
        const root    = this.booksDir(shelf)
        const entries = await ifExists(fs.promises.readdir(root, { withFileTypes: true })) ?? []
        return entries.filter((entry) => entry.isDirectory() && NAME.test(entry.name))
            .map((entry) => entry.name).sort()
    }

    /*  list all books of all shelves (the temporary shelves of all sessions, the user shelf, and
        all registered project shelves), the most recently modified first, where the modification
        time is the one of the index of a book (as it is rewritten on every change of a page)  */
    async catalog (): Promise<BookEntry[]> {
        const sessions = await ifExists(fs.promises.readdir(this.dirs.temp)) ?? []

        /*  re-load a possibly stale registry, to find the registrations of other processes  */
        this.projects = null
        const projects = this.registry()
        const shelves  = [ ...sessions.map((session) => `T-${session}`).filter((shelf) => SHELF_ID.test(shelf)),
            "user", ...projects.keys() ]
        const lists = await Promise.all(shelves.map(async (shelf) => {
            const kind: BookEntry["kind"] = shelf.startsWith("T-") ? "temp" : shelf.startsWith("P-") ? "project" : "user"
            const project = projects.get(shelf) ?? ""
            const label   = kind === "temp" ? shelf.slice(2) : kind === "user" ? "" :
                path.basename(path.basename(project) === ".sketchbook" ? path.dirname(project) : project)
            const books   = await this.listBooks(shelf)
            return Promise.all(books.map(async (book): Promise<BookEntry | null> => {
                const dir  = path.join(this.booksDir(shelf), book)
                const stat = await ifExists(fs.promises.stat(path.join(dir, "index.json"))) ?? await ifExists(fs.promises.stat(dir))
                return stat !== null ? { kind, shelf, label, book, modified: Math.floor(stat.mtimeMs) } : null
            }))
        }))
        return lists.flat().filter((entry): entry is BookEntry => entry !== null)
            .sort((a, b) => b.modified - a.modified)
    }

    /*  list the pages of a book  */
    async listPages (ref: SketchbookRef): Promise<Page[]> {
        const dir = this.bookDir(ref)
        return this.locked(dir, () => this.scanExisting(ref, dir))
    }

    /*  read the scene or a rendering of a page  */
    async readPage (ref: SketchbookRef, format: "excalidraw" | "png" | "svg"): Promise<Buffer> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const page = this.find(ref, await this.scanExisting(ref, dir))
            return fs.promises.readFile(path.join(dir, `${baseName(page)}.${format}`)).catch((err: NodeJS.ErrnoException) => {
                if (err.code === "ENOENT")
                    throw new SketchBookError("missing", `${format} of page "${page.page}" of book "${ref.book}" not found`)
                throw err
            })
        })
    }

    /*  read the renderings (null if missing) of a page or, without a page or alias, of all pages  */
    async readRenderings (ref: SketchbookRef): Promise<{ png: Buffer | null, svg: Buffer | null }[]> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scanExisting(ref, dir)
            const list  = ref.page === undefined && ref.alias === undefined ? pages : [ this.find(ref, pages) ]
            const read  = (file: string): Promise<Buffer | null> => ifExists(fs.promises.readFile(path.join(dir, file)))
            return Promise.all(list.map(async (p) =>
                ({ png: await read(`${baseName(p)}.png`), svg: await read(`${baseName(p)}.svg`) })))
        })
    }

    /*  read the index of a book (creating it for a book which still lacks it)  */
    async readIndex (ref: SketchbookRef): Promise<Buffer> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            await this.scanExisting(ref, dir)
            if (!fs.existsSync(path.join(dir, "index.json")))
                await this.index(dir)
            return fs.promises.readFile(path.join(dir, "index.json"))
        })
    }

    /*  determine the information about a book, where its creation time is the birth time of its
        directory (kept by a renaming, or else its change time without file system support for it),
        and its modification time the one of its index (like in the catalog)  */
    async bookInfo (ref: SketchbookRef): Promise<BookInfo> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scanExisting(ref, dir)
            const stat  = await fs.promises.stat(dir)
            const index = await ifExists(fs.promises.stat(path.join(dir, "index.json"))) ?? stat
            return {
                created:     Math.floor(stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.ctimeMs),
                modified:    Math.floor(index.mtimeMs),
                pages:       pages.length,
                attachments: pages.filter((p) => this.attached(dir, p) !== null).length
            }
        })
    }

    /*  create or update a page, where a page number one beyond the last page
        or an unknown alias appends a new page (creating a missing book), and
        a missing SVG rendering removes the then stale one of the page  */
    async writePage (ref: SketchbookRef, excalidraw: string, png: Buffer, svg?: string): Promise<Page> {
        return this.write(ref, excalidraw, png, svg)
    }

    /*  create or update a page (like a write), or append a new page, together with its
        attachment in a format, replacing an attachment of the other format  */
    async writeAttachment (ref: SketchbookRef, data: Buffer, format: ImportFormat,
        excalidraw: string, png: Buffer, svg: string, append = false): Promise<Page> {
        if (format === "png" ? !data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) : !/<svg[\s>]/.test(data.toString("utf8")))
            throw new SketchBookError("invalid", `invalid ${format.toUpperCase()} attachment`)
        return this.write(ref, excalidraw, png, svg, { data, format }, append)
    }

    /*  read the attachment of a page, with its format  */
    async readAttachment (ref: SketchbookRef): Promise<{ data: Buffer, format: ImportFormat }> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const page   = this.find(ref, await this.scanExisting(ref, dir))
            const format = this.attached(dir, page)
            if (format === null)
                throw new SketchBookError("missing", `attachment of page "${page.page}" of book "${ref.book}" not found`)
            return { data: await fs.promises.readFile(path.join(dir, `${baseName(page)}@.${format}`)), format }
        })
    }

    /*  delete the attachment of a page (keeping the page itself)  */
    async deleteAttachment (ref: SketchbookRef): Promise<void> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const page = this.find(ref, await this.scanExisting(ref, dir))
            if (this.attached(dir, page) === null)
                throw new SketchBookError("missing", `attachment of page "${page.page}" of book "${ref.book}" not found`)
            for (const format of ATTACHED)
                await fs.promises.rm(path.join(dir, `${baseName(page)}@.${format}`), { force: true })
            await this.index(dir)
            this.changed(ref, dir, page.page, "update", { attachment: true })
        })
    }

    /*  create or update a page, or append a new page (with an optional attachment)  */
    private async write (ref: SketchbookRef, excalidraw: string, png: Buffer, svg?: string,
        attachment?: { data: Buffer, format: ImportFormat }, append = false): Promise<Page> {
        let scene: unknown
        try {
            scene = JSON.parse(excalidraw)
        }
        catch (_err: unknown) {
            throw new SketchBookError("invalid", "invalid Excalidraw JSON")
        }
        if ((scene as { type?: unknown } | null)?.type !== "excalidraw")
            throw new SketchBookError("invalid", "invalid Excalidraw JSON")
        if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
            throw new SketchBookError("invalid", "invalid PNG")
        if (svg !== undefined && !SVG_START.test(svg))
            throw new SketchBookError("invalid", "invalid SVG")
        if (ref.page === undefined && ref.alias === undefined)
            throw new SketchBookError("invalid", "page or alias required")
        if (ref.alias !== undefined && !NAME.test(ref.alias))
            throw new SketchBookError("invalid", `invalid page alias "${ref.alias}"`)
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages  = await this.scan(dir) ?? []
            let page     = append ? undefined : pages.find((p) => ref.page !== undefined ? p.page === ref.page : p.alias === ref.alias)
            const create = page === undefined
            if (page === undefined) {
                if (append || ref.page === pages.length + 1)
                    page = { page: pages.length + 1 }
                else if (ref.page === undefined && ref.alias !== undefined)
                    page = { page: pages.length + 1, alias: ref.alias }
                else
                    throw new SketchBookError("missing", `page "${ref.page ?? ref.alias}" of book "${ref.book}" not found`)
                await fs.promises.mkdir(dir, { recursive: true })
            }
            await writeAtomic(path.join(dir, `${baseName(page)}.excalidraw`), excalidraw)
            await writeAtomic(path.join(dir, `${baseName(page)}.png`),        png)
            if (svg !== undefined)
                await writeAtomic(path.join(dir, `${baseName(page)}.svg`), svg)
            else
                await fs.promises.rm(path.join(dir, `${baseName(page)}.svg`), { force: true })
            if (attachment !== undefined) {
                for (const format of ATTACHED.filter((f) => f !== attachment.format))
                    await fs.promises.rm(path.join(dir, `${baseName(page)}@.${format}`), { force: true })
                await writeAtomic(path.join(dir, `${baseName(page)}@.${attachment.format}`), attachment.data)
            }
            await this.index(dir)
            this.changed(ref, dir, page.page, create ? "create" : "update",
                attachment !== undefined ? { attachment: true } : {})
            return page
        })
    }

    /*  delete a page, renumbering all pages after it (where the only page of a book is kept)  */
    async deletePage (ref: SketchbookRef): Promise<void> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scanExisting(ref, dir)
            const page  = this.find(ref, pages)
            if (pages.length === 1)
                throw new SketchBookError("conflict", "the only page of a book cannot be deleted")
            for (const suffix of SUFFIXES)
                await fs.promises.rm(path.join(dir, `${baseName(page)}${suffix}`), { force: true })
            const rest = pages.filter((p) => p !== page)
            await this.relayout(dir, rest.map((p) => ({ from: p, alias: p.alias })))
            await this.index(dir)
            this.changed(ref, dir, page.page, "delete")
        })
    }

    /*  delete a book with all its pages, first moving it atomically out of the way
        (under a name no book can have), so no partially deleted book is ever visible  */
    async deleteBook (ref: SketchbookRef): Promise<void> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            await this.scanExisting(ref, dir)
            const trash = path.join(path.dirname(dir), `.${path.basename(dir)}.${crypto.randomBytes(6).toString("hex")}`)
            await fs.promises.rename(dir, trash)
            this.hashes.delete(dir)
            this.changed(ref, dir, 0, "remove")
            await fs.promises.rm(trash, { recursive: true, force: true })
        })
    }

    /*  rename a book within its shelf, reported to the watchers of the book
        as its removal (with its new name)  */
    async renameBook (ref: SketchbookRef, name: string): Promise<void> {
        const dir = this.bookDir(ref)
        const to  = this.bookDir({ ...ref, book: name })
        if (to === dir) {
            await this.listPages(ref)
            return
        }

        /*  lock both books in a fixed order, as opposite concurrent renamings would deadlock otherwise  */
        const [ first, second ] = [ dir, to ].sort()
        await this.locked(first, () => this.locked(second, async () => {
            await this.scanExisting(ref, dir)
            if (fs.existsSync(to))
                throw new SketchBookError("conflict", `book "${name}" already exists`)
            await fs.promises.rename(dir, to)
            this.hashes.delete(dir)
            this.changed(ref, dir, 0, "remove", { to: name })
        }))
    }

    /*  clone a book with all its pages onto a shelf, under a name (or else the first free one of
        "<book>", "<book>-copy", and "<book>-copy-<n>"), first copying it into a hidden directory
        (under a name no book can have) and then renaming it atomically into place  */
    async cloneBook (ref: SketchbookRef, to: { shelf: string, book?: string }): Promise<SketchbookRef> {
        const dir = this.bookDir(ref)
        if (to.book !== undefined)
            this.bookDir({ shelf: to.shelf, book: to.book })
        const tmp = path.join(path.resolve(this.booksDir(to.shelf)), `.clone-${crypto.randomBytes(6).toString("hex")}`)
        try {
            await this.locked(dir, async () => {
                const pages = await this.scanExisting(ref, dir)
                await fs.promises.mkdir(tmp, { recursive: true })
                for (const p of pages)
                    for (const suffix of SUFFIXES)
                        await ifExists(fs.promises.copyFile(path.join(dir, `${baseName(p)}${suffix}`), path.join(tmp, `${baseName(p)}${suffix}`)))
                await this.index(tmp)
                this.hashes.delete(tmp)
            })
            for (let n = 0; to.book === undefined || n === 0; n++) {
                const suffix = n === 0 ? "" : n === 1 ? "-copy" : `-copy-${n}`
                const target = { shelf: to.shelf, book: to.book ?? ref.book.slice(0, 64 - suffix.length) + suffix }
                const dst    = this.bookDir(target)
                const done   = await this.locked(dst, async () => {
                    if (fs.existsSync(dst))
                        return false
                    await fs.promises.rename(tmp, dst)
                    this.changed(target, dst, 0, "create")
                    return true
                })
                if (done)
                    return target
            }
            throw new SketchBookError("conflict", `book "${to.book}" already exists`)
        }
        finally {
            await fs.promises.rm(tmp, { recursive: true, force: true })
        }
    }

    /*  clone a page (without its alias) within its book, directly after it (renumbering the
        pages after it), or into another book, after its last page (creating a missing book)  */
    async clonePage (ref: SketchbookRef, to: SketchbookRef): Promise<Page> {
        const dir = this.bookDir(ref)
        const dst = this.bookDir(to)
        const run = async (): Promise<Page> => {
            const pages  = await this.scanExisting(ref, dir)
            const page   = this.find(ref, pages)
            const list   = dst === dir ? pages : await this.scan(dst) ?? []
            let copy: Page = { page: list.length + 1 }
            await fs.promises.mkdir(dst, { recursive: true })
            for (const suffix of SUFFIXES) {
                const data = await ifExists(fs.promises.readFile(path.join(dir, `${baseName(page)}${suffix}`)))
                if (data !== null)
                    await writeAtomic(path.join(dst, `${baseName(copy)}${suffix}`), data)
            }
            if (dst === dir) {
                const at    = pages.indexOf(page) + 1
                const order = [ ...pages.slice(0, at), copy, ...pages.slice(at) ]
                copy = (await this.relayout(dir, order.map((p) => ({ from: p, alias: p.alias }))))[at]
            }
            await this.index(dst)
            this.changed(to, dst, copy.page, "create")
            return copy
        }
        if (dst === dir)
            return this.locked(dir, run)

        /*  lock both books in a fixed order, as opposite concurrent clonings would deadlock otherwise  */
        const [ first, second ] = [ dir, dst ].sort()
        return this.locked(first, () => this.locked(second, run))
    }

    /*  set (or with null remove) the alias of a page, which is unique per book  */
    async renamePage (ref: SketchbookRef, alias: string | null): Promise<Page> {
        if (alias !== null && !NAME.test(alias))
            throw new SketchBookError("invalid", `invalid page alias "${alias}"`)
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scanExisting(ref, dir)
            const page  = this.find(ref, pages)
            if (alias !== null && pages.some((p) => p !== page && p.alias === alias))
                throw new SketchBookError("conflict", `alias "${alias}" already used by another page`)
            const result = await this.relayout(dir, pages.map((p) =>
                ({ from: p, alias: p === page ? alias ?? undefined : p.alias })))
            await this.index(dir)
            this.changed(ref, dir, page.page, "rename")
            return result[pages.indexOf(page)]
        })
    }

    /*  move a page to another position, renumbering the shifted pages  */
    async movePage (ref: SketchbookRef, to: number): Promise<Page> {
        const dir = this.bookDir(ref)
        return this.locked(dir, async () => {
            const pages = await this.scanExisting(ref, dir)
            const page  = this.find(ref, pages)
            if (!Number.isInteger(to) || to < 1 || to > pages.length)
                throw new SketchBookError("invalid", `invalid target position "${to}"`)
            const order = pages.filter((p) => p !== page)
            order.splice(to - 1, 0, page)
            const result = await this.relayout(dir, order.map((p) => ({ from: p, alias: p.alias })))
            await this.index(dir)
            this.changed(ref, dir, to, "move", { from: page.page })
            return result[to - 1]
        })
    }
}

