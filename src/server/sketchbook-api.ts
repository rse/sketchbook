/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import type { Page, PageFormat,
    BookEntry, BookInfo }                  from "../common/sketchbook-common.js"
import { shiftedPage }                     from "../common/sketchbook-common.js"
import { SketchBookStore, SketchBookError } from "./sketchbook-api-store.js"
import type { StoreDirs, StoreChange,
    ShelfContext }                         from "./sketchbook-api-store.js"
import type { SketchbookRef }              from "./sketchbook-api-url.js"
import { Version }                         from "./sketchbook-util-version.js"
import { pagesToPdf }                      from "./sketchbook-util-pdf.js"
import { importPage, attachmentPage }      from "./sketchbook-util-import.js"
import type { ImportFormat }               from "./sketchbook-util-import.js"
import type { AgentTool }                  from "./sketchbook-util-agent.js"
import { generateSvg }                     from "./sketchbook-util-generate.js"

export type { Page, PageFormat,
    BookEntry, BookInfo }                  from "../common/sketchbook-common.js"
export { parseSketchbookUri,
    formatSketchbookUri }                  from "./sketchbook-api-url.js"
export type { SketchbookRef }              from "./sketchbook-api-url.js"
export type { StoreDirs, StoreChange,
    ShelfContext }                         from "./sketchbook-api-store.js"
export type { ImportFormat }               from "./sketchbook-util-import.js"
export type { AgentTool }                  from "./sketchbook-util-agent.js"

/*  our own version, taken from the package manifest  */
export const version = Version.current()

/*  the API facade of SketchBook, on which both the CLI
    and the MCP service are just thin wrappers  */
export class SketchBook {
    private store: SketchBookStore | null

    /*  create the facade, with the books stored below the shelf directories (if any)  */
    constructor (dirs?: StoreDirs) {
        this.store = dirs !== undefined ? new SketchBookStore(dirs) : null
    }

    /*  determine the version of SketchBook  */
    version (): string {
        return version
    }

    /*  access the store of the books  */
    private use (): SketchBookStore {
        if (this.store === null)
            throw new Error("no shelf directories configured")
        return this.store
    }

    /*  resolve a shelf keyword ("temp", "project", or "user") relative to a caller into an
        explicit shelf id ("T-<session>", "P-<id>", or "user"), keeping an explicit one  */
    shelf (shelf: string, ctx: ShelfContext): Promise<string> {
        return this.use().resolveShelf(shelf, ctx)
    }

    /*  open a book, creating it with an initial empty page if it is missing or empty  */
    open (ref: SketchbookRef): Promise<{ dir: string, pages: (Page & { png: string })[] }> {
        return this.use().openBook(ref)
    }

    /*  create a book with an initial empty page if it is missing or empty or, with a page or alias,
        an empty page (the next one, or one with an unknown alias), keeping an existing book or page
        untouched, and reporting the page (the first one for a book) and whether it was created  */
    create (ref: SketchbookRef): Promise<{ page: Page, created: boolean }> {
        return this.use().createPage(ref)
    }

    /*  list the books of a shelf  */
    books (shelf: string): Promise<string[]> {
        return this.use().listBooks(shelf)
    }

    /*  list all books of all shelves, the most recently modified first  */
    catalog (): Promise<BookEntry[]> {
        return this.use().catalog()
    }

    /*  list the pages of a book  */
    pages (ref: SketchbookRef): Promise<Page[]> {
        return this.use().listPages(ref)
    }

    /*  read the scene, a rendering, or the PDF export of a page (or, without a page or alias,
        the PDF export of all pages of the book), where the latter is generated from the SVG
        renderings (or, for a page without it, from its PNG rendering), or the attachment of a
        page (in its own format, regardless of the requested one)  */
    async read (ref: SketchbookRef, format: PageFormat): Promise<Buffer> {
        const store = this.use()
        if (ref.attachment)
            return (await store.readAttachment(ref)).data
        if (format !== "pdf")
            return store.readPage(ref, format)
        return pagesToPdf(await store.readRenderings(ref))
    }

    /*  read the attachment of a page, with its format  */
    readAttachment (ref: SketchbookRef): Promise<{ data: Buffer, format: ImportFormat }> {
        return this.use().readAttachment(ref)
    }

    /*  read the index of a book (as JSON text "index.json")  */
    index (ref: SketchbookRef): Promise<Buffer> {
        return this.use().readIndex(ref)
    }

    /*  determine the information about a book (its creation and modification times,
        and its numbers of pages and of attachments)  */
    bookInfo (ref: SketchbookRef): Promise<BookInfo> {
        return this.use().bookInfo(ref)
    }

    /*  create or update a page, with its scene and its renderings (PNG and optional SVG)  */
    write (ref: SketchbookRef, excalidraw: string, png: Buffer, svg?: string): Promise<Page> {
        return this.use().writePage(ref, excalidraw, png, svg)
    }

    /*  import an SVG or PNG file into a page (created like by a write), replacing its scene
        (converted from the file) and its renderings (rendered from the converted scene), or
        store it as the attachment of a page, whose preview then becomes the sole content of it  */
    async import (ref: SketchbookRef, data: Buffer, format: ImportFormat): Promise<Page> {
        if (ref.attachment) {
            const { excalidraw, png, svg } = attachmentPage(data, format)
            return this.use().writeAttachment(ref, data, format, excalidraw, png, svg)
        }
        const { excalidraw, png, svg } = importPage(data, format)
        return this.use().writePage(ref, excalidraw, png, svg)
    }

    /*  generate a new content of a page by an agent tool (with a model, else its default, and an
        effort, else "low", where "auto" is the default of the tool), from its attachment (the
        source, if any), the example image of a style (a built-in one by its id, or an own one),
        a theme, its PNG rendering (the delta), and a prompt, stored as the attachment (and hence
        the sole content) of the page itself or of a new page appended to the book  */
    async generate (ref: SketchbookRef, opts: { agent: AgentTool, model?: string, effort?: string,
        style: string | { label: string, data: Buffer, format: ImportFormat }, theme: string, prompt: string,
        append: boolean, signal?: AbortSignal }): Promise<Page> {
        const store = this.use()

        /*  follow the page through the deletions, insertions, and moves of other pages during the
            generation (which can take minutes), to store its result into this very page  */
        let target: number | undefined
        let gone    = false
        let removed = false
        const unwatch = this.watch(ref, (change) => {
            if (change.op === "remove")
                removed = true
            if (target === undefined)
                return
            if (change.op === "remove" || (change.op === "delete" && change.page === target))
                gone = true
            else if (change.op === "delete" && change.page < target)
                target--
            else if (change.op === "create" && change.page > 0 && change.page <= target)
                target++
            else if (change.op === "move" && change.from !== undefined)
                target = shiftedPage(target, change.from, change.page)
        })
        try {
            target = (await store.listPages(ref))
                .find((p) => ref.page !== undefined ? p.page === ref.page : p.alias === ref.alias)?.page
            const source = await store.readAttachment(ref).catch((err: unknown) => {
                if (err instanceof SketchBookError && err.kind === "missing")
                    return null
                throw err
            })
            const delta  = await store.readPage(ref, "png")
            const scene  = (await store.readPage(ref, "excalidraw")).toString("utf8")
            const svg    = Buffer.from(await generateSvg({ tool: opts.agent, model: opts.model, effort: opts.effort },
                { source, style: opts.style, theme: opts.theme, delta, scene, prompt: opts.prompt }, opts.signal))
            let page: ReturnType<typeof attachmentPage>
            try {
                page = attachmentPage(svg, "svg")
            }
            catch (_err: unknown) {
                throw new SketchBookError("failed", "agent produced no valid SVG")
            }
            if (removed)
                throw new SketchBookError("missing", `book "${ref.book}" removed during generation`)
            if (!opts.append && (gone || target === undefined))
                throw new SketchBookError("missing", `page "${ref.page ?? ref.alias}" of book "${ref.book}" removed during generation`)
            const into = opts.append ? ref : { shelf: ref.shelf, book: ref.book, page: target }
            return store.writeAttachment(into, svg, "svg", page.excalidraw, page.png, page.svg, opts.append)
        }
        finally {
            unwatch()
        }
    }

    /*  delete a page (except the only one of a book) or, without a page or alias,
        the entire book with all its pages, or the attachment of a page  */
    remove (ref: SketchbookRef): Promise<void> {
        const store = this.use()
        if (ref.attachment)
            return store.deleteAttachment(ref)
        if (ref.page === undefined && ref.alias === undefined)
            return store.deleteBook(ref)
        return store.deletePage(ref)
    }

    /*  clone a page (directly after it, or after the last page of another target book) or, without
        a page or alias, the entire book (onto an optional target shelf, under an optional name, else
        the first free one of "<book>", "<book>-copy", and "<book>-copy-<n>"), returning the copy  */
    async clone (ref: SketchbookRef, to: { shelf?: string, book?: string } = {}): Promise<SketchbookRef> {
        const store = this.use()
        const shelf = to.shelf ?? ref.shelf
        if (ref.page === undefined && ref.alias === undefined)
            return store.cloneBook(ref, { shelf, book: to.book })
        const book = to.book ?? ref.book
        return { shelf, book, ...await store.clonePage(ref, { shelf, book }) }
    }

    /*  set (or with null remove) the alias of a page  */
    rename (ref: SketchbookRef, alias: string | null): Promise<Page> {
        return this.use().renamePage(ref, alias)
    }

    /*  rename a book within its shelf  */
    renameBook (ref: SketchbookRef, name: string): Promise<void> {
        return this.use().renameBook(ref, name)
    }

    /*  move a page to another position  */
    move (ref: SketchbookRef, to: number): Promise<Page> {
        return this.use().movePage(ref, to)
    }

    /*  watch the changes of a book (or, with null, of all books), returning the function to stop watching  */
    watch (ref: SketchbookRef | null, listener: (change: StoreChange) => void): () => void {
        const store   = this.use()
        const dir     = ref !== null ? store.bookDir(ref) : null
        const handler = (change: StoreChange): void => {
            if (dir === null || change.dir === dir)
                listener(change)
        }
        store.on("change", handler)
        return () => { store.off("change", handler) }
    }
}

