/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

/*  the information shared between the server and the rich client  */

import { parse, generate } from "@rse/mrcs"

/*  the shelves holding the books: the shelf "user", the temporary shelves "T-<session>" (one per
    session), and the project shelves "P-<id>" (one per project directory), addressed by these
    explicit ids or by the keywords "temp", "project", and "user" (relative to the caller)  */
export const SHELF_KEYWORDS: readonly string[] = [ "temp", "project", "user" ]
export const SHELF_ID       = /^(?:user|T-(?:[A-Z0-9]{8}|REMOTE)|P-[A-Z0-9]{8})$/
export const DEFAULT_SHELF  = "temp"

/*  the name of the default book (of a reference without a book)  */
export const DEFAULT_BOOK = "default"

/*  the syntax of session ids, and the fixed session of requests without one  */
export const SESSION        = /^[A-Z0-9]{8}$/
export const REMOTE_SESSION = "REMOTE"

/*  the hash of a rich client URL: "#/<shelf>/<book>/<page-or-alias>[/<ticket>]", where the
    ticket (or the token) of a service with a token is redeemed by the client for a session cookie
    (or the ticket "S-<id>" of a share for a share cookie),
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

/*  the media types of the page formats  */
export const MEDIA_TYPE: Record<PageFormat, string> = {
    excalidraw: "application/json",
    png:        "image/png",
    svg:        "image/svg+xml",
    pdf:        "application/pdf"
}

/*  the tag ("customData") of the elements of the preview of an attachment of a page  */
export const ATTACHMENT_TAG = { sketchbook: "attachment" } as const

/*  the tag of a piece of the cut preview of an SVG attachment (a background stays locked), with
    the path of its element (its position and the ones of the groups it is nested in among their
    drawn siblings, skipping a sole drawn group, or a single number of a top-level element by an
    earlier version), its original box (in the rendering of the SVG at the size of the preview),
    and the original position of the preview on the page  */
export interface PieceTag {
    sketchbook: typeof ATTACHMENT_TAG.sketchbook
    piece:      "background" | "content"
    index:      number[] | number
    box:        [ number, number, number, number ]
    origin:     [ number, number ]
}

/*  the SVG elements which draw nothing on their own (and hence are no pieces of an SVG)  */
export const SVG_UNDRAWN: readonly string[] = [ "defs", "style", "title", "desc", "metadata", "script",
    "symbol", "clipPath", "mask", "marker", "linearGradient", "radialGradient", "pattern", "filter",
    "font", "font-face" ]

/*  a change of a book, as pushed to the clients (with the former position of a moved page),
    where "remove" is the removal of the entire book (with page 0), also by its renaming into "to",
    "create" with page 0 is the creation of the entire book as a clone, and "attachment" marks a
    change which also stored or deleted the attachment of the page  */
export interface Change {
    shelf:       string
    book:        string
    page:        number
    op:          "create" | "update" | "delete" | "rename" | "move" | "remove"
    from?:       number
    to?:         string
    attachment?: boolean
}

/*  determine the new position of a page at "cur" after a move of the page at "from" to "to"  */
export const shiftedPage = (cur: number, from: number, to: number): number =>
    cur === from ? to : from < cur && to >= cur ? cur - 1 : from > cur && to <= cur ? cur + 1 : cur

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

/*  the information about a book: the times of its creation and of its last modification
    (in milliseconds since the epoch), and its numbers of pages and of attachments  */
export interface BookInfo {
    created:     number
    modified:    number
    pages:       number
    attachments: number
}

/*  an entry of the index "index.json" of a book: its page number, its alias, the SHA-1 hash of its
    PNG rendering, and the format of its attachment (each null if none), and whether it is blank  */
export interface IndexEntry {
    page:       number
    alias:      string | null
    hash:       string | null
    attachment: "png" | "svg" | null
    blank:      boolean
}

/*  the information about the service for the rich client and the CLI, with its base URLs for other
    devices: directly (unless through a loopback address) and through the tunnel (while established),
    whether the tunnel is enabled at all (absent from an older service and for a share session), the
    agent tool of the AI generation (null if unavailable), and the book of a share session
    (null for the owner, and absent from an older service)  */
export interface Info {
    version:    string
    projectDir: string | null
    directUrl:  string | null
    tunnel?:    boolean
    tunnelUrl:  string | null
    agent:      string | null
    share?:     Omit<Share, "id" | "created" | "expires"> | null
}

/*  a share of a book: its id (the ticket "S-<id>" of its links), the explicit id of the shelf
    and the name of its book, its mode (only viewing the book, or also editing its pages), its
    grants (the AI generation, for the mode "read-write" only), its label (naming the guest in
    the share list and the log), and its creation and expiration times (in milliseconds since the
    epoch), with the modes, the grants, the default label, the syntax of labels, and the default
    and maximum validity (in seconds)  */
export interface Share {
    id:      string
    shelf:   string
    book:    string
    mode:    ShareMode
    grants:  ShareGrant[]
    label:   string
    created: number
    expires: number
}
export const SHARE_MODES   = [ "read-only", "read-write" ] as const
export type  ShareMode     = typeof SHARE_MODES[number]
export const SHARE_GRANTS  = [ "ai" ] as const
export type  ShareGrant    = typeof SHARE_GRANTS[number]
export const SHARE_LABEL   = "anonymous"
export const SHARE_LABELS  = /^\P{Cc}{1,64}$/u
export const SHARE_TTL     = 7 * 24 * 60 * 60
export const SHARE_TTL_MAX = 30 * 24 * 60 * 60

/*  the styles of the AI generation, each with an example image "sketchbook-style-<id>.svg" of the rich client  */
export const STYLES: readonly { id: string, label: string }[] = [
    { id: "illustration",         label: "Illustration" },
    { id: "user-interface",       label: "User Interface" },
    { id: "architecture-diagram", label: "Architecture Diagram" },
    { id: "business-diagram",     label: "Business Diagram" }
]

/*  an own style example image of the AI generation (kept in the browser), with its label, its
    format, and its Base64-encoded data  */
export interface StyleImage {
    label:  string
    format: "svg" | "png"
    data:   string
}

/*  the suggested models of the AI generation per agent tool (where any other model id is
    accepted, too, and none means the default model of the agent tool)  */
export const AGENT_MODELS: Readonly<Record<string, readonly string[]>> = {
    claude:  [ "fable", "opus", "sonnet", "haiku" ],
    codex:   [ "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6-luna" ],
    copilot: [ "claude-opus-5.5", "claude-sonnet-5.5", "claude-haiku-5.5", "gpt-6.2-sol", "gpt-6-sol" ]
}

/*  the syntax of a model id of the AI generation (never starting with a dash, so it is never
    mistaken for an option of the agent tool)  */
export const AGENT_MODEL_SYNTAX = /^[A-Za-z0-9][\w.:/[\]-]*$/

/*  the effort levels of the AI generation and its default level, where the effort "auto"
    means the default effort of the agent tool  */
export const AGENT_EFFORTS = [ "low", "medium", "high" ] as const
export type AgentEffort = typeof AGENT_EFFORTS[number]
export const DEFAULT_EFFORT: AgentEffort = "low"

/*  the pre-defined themes of the AI generation: named "@rse/mrcs" color ramps  */
export const THEMES: readonly { label: string, spec: string }[] = [
    { label: "RSE blue/brown", spec: "grey:#808080/12,blue:#336699+40-10/12,brown:#336699^+40-10/12" },
    { label: "msg red/petrol", spec: "grey:#808080/12,red:#A01441+40-10/12,petrol:#56A3BC+40-10/12" },
    { label: "NVIDIA green",   spec: "black:#808080/12,green:#76B900+40-10/12" },
    { label: "Tech orange",    spec: "black:#808080/12,orange:#FFA500+40-10/12" }
]

/*  the default theme of the AI generation  */
export const DEFAULT_THEME = THEMES[0].spec

/*  the maximum number of color ramps of a theme and of colors of a color ramp  */
const THEME_RAMPS_MAX  = 8
const THEME_COLORS_MAX = 64

/*  expand a theme "<name>:<ramp>[,...]" into its color ramps (throwing on an invalid one,
    and on too many ramps or colors, as their generation would block)  */
export const themeRamps = (spec: string): { name: string, colors: string[] }[] => {
    const parts = spec.split(",").map((part) => part.trim()).filter((part) => part !== "")
    if (parts.length > THEME_RAMPS_MAX)
        throw new Error(`too many theme ramps (expected at most ${THEME_RAMPS_MAX})`)
    const ramps = parts.map((part) => {
        const m = part.match(/^([a-zA-Z][\w-]*):(.+)$/)
        if (m === null)
            throw new Error(`invalid theme ramp "${part}" (expected "<name>:<ramp>")`)
        const ramp = parse(m[2])
        if (ramp.count > THEME_COLORS_MAX)
            throw new Error(`too many colors in theme ramp "${part}" (expected at most ${THEME_COLORS_MAX})`)
        return { name: m[1], colors: generate(ramp) }
    })
    if (ramps.length === 0)
        throw new Error("empty theme")
    return ramps
}

/*  the scene of an empty page  */
export const EMPTY_SCENE = `${JSON.stringify({ type: "excalidraw", version: 2,
    source: "https://sketchbook.tools", elements: [], appState: {}, files: {} }, null, 4)}\n`

/*  the SVG rendering of an empty page (a white 1x1 image)  */
export const BLANK_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\" viewBox=\"0 0 1 1\">" +
    "<rect width=\"1\" height=\"1\" fill=\"#ffffff\"/></svg>\n"

