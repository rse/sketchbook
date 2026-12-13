/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

/*  the information shared between the server and the rich client  */

/*  the shelves holding the books: the shelf "user", the temporary shelves "T-<session>" (one per
    session), and the project shelves "P-<id>" (one per project directory), addressed by these
    explicit ids or by the keywords "temp", "project", and "user" (relative to the caller)  */
export const SHELF_KEYWORDS: readonly string[] = [ "temp", "project", "user" ]
export const SHELF_ID       = /^(?:user|T-(?:[A-Z0-9]{8}|REMOTE)|P-[A-Z0-9]{8})$/
export const DEFAULT_SHELF  = "temp"

/*  the name of the singleton book  */
export const DEFAULT_BOOK = "default"

/*  the syntax of session ids, and the fixed session of requests without one  */
export const SESSION        = /^[A-Z0-9]{8}$/
export const REMOTE_SESSION = "REMOTE"

/*  the hash of a rich client URL: "#/<shelf>/<book>/<page-or-alias>[/<ticket>]", where the
    ticket (or the token) of a service with a token is redeemed by the client for a session cookie,
    shortened to "#/<ticket>" for the dashboard with a ticket "X-<id>"  */
export const clientHash = (shelf: string, book: string, page: string, ticket?: string): string =>
    "#/" + (shelf === "" && book === "" && page === "" && ticket?.startsWith("X-") ?
        [ ticket ] : [ shelf, book, page, ...(ticket !== undefined ? [ ticket ] : []) ])
        .map((segment) => encodeURIComponent(segment)).join("/")

/*  a page of a book: its position and its optional alias  */
export interface Page {
    page:   number
    alias?: string
}

/*  the formats of a page: its scene, its renderings, and its export (generated from the SVG rendering)  */
export type PageFormat = "excalidraw" | "png" | "svg" | "pdf"

/*  a change of a book, as pushed to the clients (with the former position of a moved page),
    where "remove" is the removal of the entire book (with page 0), also by its renaming into "to",
    and "create" with page 0 is the creation of the entire book as a clone  */
export interface Change {
    shelf: string
    book:  string
    page:  number
    op:    "create" | "update" | "delete" | "rename" | "move" | "remove"
    from?: number
    to?:   string
}

/*  a book in the catalog of all books of all shelves: the kind and explicit id of its shelf,
    the label of its shelf (session id or project name, empty for the user shelf), its name,
    and the time of its last modification (in milliseconds since the epoch)  */
export interface BookEntry {
    kind:     "temp" | "user" | "project"
    shelf:    string
    label:    string
    book:     string
    modified: number
}

/*  the information about the service for the rich client and the CLI, with its base URLs for other
    devices: directly (unless through a loopback address) and through the tunnel (while established)  */
export interface Info {
    version:    string
    projectDir: string | null
    directUrl:  string | null
    tunnelUrl:  string | null
}

/*  the scene of an empty page  */
export const EMPTY_SCENE = `${JSON.stringify({ type: "excalidraw", version: 2,
    source: "https://sketchbook.tools", elements: [], appState: {}, files: {} }, null, 4)}\n`

/*  the SVG rendering of an empty page (a white 1x1 image)  */
export const BLANK_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\" viewBox=\"0 0 1 1\">" +
    "<rect width=\"1\" height=\"1\" fill=\"#ffffff\"/></svg>\n"

