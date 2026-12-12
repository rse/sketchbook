/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

/*  the information shared between the server and the rich client  */

/*  the scopes a book lives in  */
const scopes = [ "temp", "user", "project" ] as const
export type Scope = typeof scopes[number]
export const SCOPES: readonly string[] = scopes

/*  the name of the singleton book  */
export const DEFAULT_BOOK = "default"

/*  a page of a book: its position and its optional alias  */
export interface Page {
    page:   number
    alias?: string
}

/*  a change of a book, as pushed to the clients  */
export interface Change {
    scope: Scope
    book:  string
    page:  number
    op:    "create" | "update" | "delete" | "rename" | "move"
}

/*  the information about the service for the rich client  */
export interface Info {
    projectDir: string | null
    publicUrl:  string
    loopback:   boolean
}

/*  the scene of an empty page  */
export const EMPTY_SCENE = `${JSON.stringify({ type: "excalidraw", version: 2,
    source: "https://sketchbook.tools", elements: [], appState: {}, files: {} }, null, 4)}\n`

