/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                             from "node:fs"

import type { Page }                       from "../common/sketchbook-common.js"
import { SketchBookStore }                 from "./sketchbook-store.js"
import type { StoreDirs, StoreChange }     from "./sketchbook-store.js"
import type { SketchbookRef }              from "./sketchbook-url.js"

export type { Scope, Page }                from "../common/sketchbook-common.js"
export { parseSketchbookUrl }              from "./sketchbook-url.js"
export type { SketchbookRef }              from "./sketchbook-url.js"
export type { StoreDirs, StoreChange }     from "./sketchbook-store.js"

/*  our own version, taken from the package manifest, which resides two
    directories above the compiled sources (in both "src/server/" and "dst/server/")  */
export const version = (JSON.parse(
    fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version

/*  the API facade of SketchBook, on which both the CLI
    and the MCP service are just thin wrappers  */
export class SketchBook {
    private store: SketchBookStore | null

    /*  create the facade, with the books stored below the scope directories (if any)  */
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
            throw new Error("no scope directories configured")
        return this.store
    }

    /*  open a book, creating it with an initial empty page if it is missing or empty  */
    open (ref: SketchbookRef): Promise<{ dir: string, pages: (Page & { png: string })[] }> {
        return this.use().openBook(ref)
    }

    /*  list the books of a scope  */
    books (ref: Pick<SketchbookRef, "scope" | "session" | "project">): Promise<string[]> {
        return this.use().listBooks(ref)
    }

    /*  list the pages of a book  */
    pages (ref: SketchbookRef): Promise<Page[]> {
        return this.use().listPages(ref)
    }

    /*  read the scene or the rendering of a page  */
    read (ref: SketchbookRef, format: "excalidraw" | "png"): Promise<Buffer> {
        return this.use().readPage(ref, format)
    }

    /*  create or update a page  */
    write (ref: SketchbookRef, excalidraw: string, png: Buffer): Promise<Page> {
        return this.use().writePage(ref, excalidraw, png)
    }

    /*  delete a page  */
    remove (ref: SketchbookRef): Promise<void> {
        return this.use().deletePage(ref)
    }

    /*  set (or with null remove) the alias of a page  */
    rename (ref: SketchbookRef, alias: string | null): Promise<Page> {
        return this.use().renamePage(ref, alias)
    }

    /*  move a page to another position  */
    move (ref: SketchbookRef, to: number): Promise<Page> {
        return this.use().movePage(ref, to)
    }

    /*  watch the changes of a book, returning the function to stop watching  */
    watch (ref: SketchbookRef, listener: (change: StoreChange) => void): () => void {
        const store   = this.use()
        const dir     = store.bookDir(ref)
        const handler = (change: StoreChange): void => {
            if (change.dir === dir)
                listener(change)
        }
        store.on("change", handler)
        return () => { store.off("change", handler) }
    }
}

