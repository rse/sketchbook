/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { DEFAULT_SHELF, DEFAULT_BOOK,
    clientHash }                       from "../common/sketchbook-common"
import type { Page, PageFormat, Info,
    Change, BookEntry, BookInfo,
    AgentEffort, StyleImage, Share }   from "../common/sketchbook-common"

/*  the route of the client, taken from the location hash "#/<shelf>/<book>/<page-or-alias>/<ticket>",
    where omitted or empty segments default to shelf "temp", book "default", no page (the last
    selected one), and no ticket, an all-digit page designation is a page number, otherwise a
    page alias, and a route without shelf, book, and page (but optionally with a ticket, also
    as the short form "#/X-<id>") is the one of the dashboard  */
export interface Route {
    shelf:     string
    book:      string
    page?:     number
    alias?:    string
    ticket?:   string
    dashboard: boolean
}

/*  decode a segment of the location hash, keeping a malformed one verbatim  */
const decodeSegment = (segment: string): string => {
    try {
        return decodeURIComponent(segment)
    }
    catch {
        return segment
    }
}

/*  parse the route from the location hash  */
export const parseRoute = (hash: string): Route => {
    const segments = hash.replace(/^#\/?/, "").split("/").map((segment) => decodeSegment(segment))
    if (segments.length === 1 && segments[0].startsWith("X-"))
        return { shelf: DEFAULT_SHELF, book: DEFAULT_BOOK, page: 1, ticket: segments[0], dashboard: true }
    const page = segments[2] || ""
    return {
        shelf: segments[0] || DEFAULT_SHELF,
        book:  segments[1] || DEFAULT_BOOK,
        ...(/^\d+$/.test(page) ? { page: Number(page) } : page !== "" ? { alias: page } : {}),
        ticket:    segments[3] || undefined,
        dashboard: segments.slice(0, 3).every((segment) => segment === "")
    }
}

/*  build the client URL of the book of the route (at its last selected page), or of the
    dashboard, below a base URL, carrying an optional ticket of the service  */
export const routeUrl = (base: string, route: Route, ticket?: string): string =>
    base + (!route.dashboard ? clientHash(route.shelf, route.book, "", ticket) :
        ticket !== undefined ? clientHash("", "", "", ticket) : "")

/*  determine the kind of a shelf ("temp", "project", or "user") from its explicit id or keyword  */
export const shelfKind = (shelf: string): string =>
    shelf.startsWith("T-") ? "temp" : shelf.startsWith("P-") ? "project" : shelf

/*  whether the client is embedded (by the query parameter "embed" of its URL, e.g. inside an
    "iframe" of another tool), and hence pinned to its book without any way to the dashboard  */
export const EMBEDDED = new URLSearchParams(window.location.search).has("embed")

/*  the options of a new share of a book  */
export type ShareOptions = Pick<Share, "mode" | "grants" | "label">

/*  the reference to a book or one of its pages  */
export interface BookRef {
    shelf: string
    book:  string
    page?: number
}

/*  the clipboard of a copied book or page, kept in the storage of the browser (if it grants access
    to it), so it is shared by all its tabs and survives the reloads on changed routes  */
const CLIP_KEY = "sketchbook-clipboard"
export const readClip = (): BookRef | null => {
    try {
        const clip = JSON.parse(window.localStorage.getItem(CLIP_KEY) ?? "null") as Partial<BookRef> | null
        return typeof clip?.shelf === "string" && typeof clip.book === "string" ? clip as BookRef : null
    }
    catch {
        return null
    }
}
export const writeClip = (clip: BookRef): void => {
    try {
        window.localStorage.setItem(CLIP_KEY, JSON.stringify(clip))
        window.dispatchEvent(new StorageEvent("storage", { key: CLIP_KEY }))
    }
    catch {
        /*  no clipboard without access to the storage  */
    }
}

/*  watch the clipboard (also changed in other tabs), returning the function to stop watching  */
export const watchClip = (listener: (clip: BookRef | null) => void): () => void => {
    const onStorage = (ev: StorageEvent): void => {
        if (ev.key === CLIP_KEY || ev.key === null)
            listener(readClip())
    }
    window.addEventListener("storage", onStorage)
    return () => { window.removeEventListener("storage", onStorage) }
}

/*  the own style images of the AI generation (each with its id), kept in the storage of the
    browser, so they are shared by all its books, where storing them fails without access to
    the storage or on its exhausted quota  */
export type OwnStyle = { id: string } & StyleImage
const STYLES_KEY = "sketchbook-styles"
export const readStyles = (): OwnStyle[] => {
    try {
        const styles = JSON.parse(window.localStorage.getItem(STYLES_KEY) ?? "[]") as unknown
        return Array.isArray(styles) ? styles as OwnStyle[] : []
    }
    catch {
        return []
    }
}
export const writeStyles = (styles: OwnStyle[]): void => {
    try {
        window.localStorage.setItem(STYLES_KEY, JSON.stringify(styles))
    }
    catch {
        throw new Error("browser storage not accessible or full")
    }
}

/*  the longest a read of the API may take, so a stalled transfer (e.g. through a tunnel) fails
    instead of blocking the processing of all later changes, and the longest the event stream
    may stay silent, as the service sends a heartbeat on it every 20 seconds  */
const READ_TIMEOUT = 60 * 1000
const SILENCE_MAX  = 50 * 1000

/*  convert a blob into Base64  */
export const base64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload  = () => { resolve((reader.result as string).replace(/^data:[^,]*,/, "")) }
    reader.onerror = () => { reject(reader.error ?? new Error("failed to read blob")) }
    reader.readAsDataURL(blob)
})

/*  the access to the API of the service, with all URLs relative to the location of the
    client (so it also works under any path prefix, e.g. behind an HTTP proxy), authenticated
    by the session cookie of a service with a token (set on redeeming the ticket of the route)  */
export class Api {
    private route: Route
    private ready: Promise<void>

    /*  redeem the ticket of the route first (removing it from the location and its history),
        or else renew a still valid session cookie (ignoring its absence, as then the API calls
        report the rejection), unless sharing the redemption or renewal of another instance  */
    constructor (route: Route, ready?: Promise<void>) {
        this.route = route
        if (ready !== undefined)
            this.ready = ready
        else if (route.ticket !== undefined) {
            window.history.replaceState(null, "", window.location.hash
                .replace(/^#\/?X-[^/]*$/, "#/").replace(/^(#\/?(?:[^/]*\/){2}[^/]*)\/.*$/, "$1"))
            this.ready = this.request("POST", "login", { ticket: route.ticket }).then(() => {})
        }
        else
            this.ready = this.request("POST", "login", {}).then(() => {}, () => {})
    }

    /*  determine the error of a failed request of the API  */
    private static async error (response: Response, path: string): Promise<Error> {
        if (response.status === 401)
            return new Error(`${path === "login" ? "invalid or expired ticket" : "invalid or expired session"}: ` +
                "please re-open the book through a fresh QR-Code or URL")
        const data = await response.json().catch(() => null) as { error?: string } | null
        return new Error(data?.error ?? `HTTP ${response.status}`)
    }

    /*  request the API, with a JSON body or a raw one (a blob, of its media type),
        optionally cancelled by an abort signal (else a read times out)  */
    private async request (method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
        const headers: Record<string, string> = {}
        if (body !== undefined)
            headers["Content-Type"] = body instanceof Blob ? body.type : "application/json"
        const response = await fetch(new URL(`api/${path}`, window.location.href), {
            method, headers, cache: "no-store",
            signal: signal ?? (method === "GET" ? AbortSignal.timeout(READ_TIMEOUT) : undefined),
            body: body instanceof Blob ? body : body !== undefined ? JSON.stringify(body) : undefined })
        if (!response.ok)
            throw await Api.error(response, path)
        return response
    }

    /*  the path of the book  */
    private get book (): string {
        return `${encodeURIComponent(this.route.shelf)}/${encodeURIComponent(this.route.book)}`
    }

    /*  call the API, once the ticket is redeemed  */
    private async call (method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
        await this.ready
        return this.request(method, path, body, signal)
    }

    /*  access the API for another book (after the same ticket redemption or session renewal)  */
    of (shelf: string, book: string): Api {
        return new Api({ shelf, book, dashboard: false }, this.ready)
    }

    /*  list all books of all shelves, the most recently modified first  */
    async catalog (): Promise<BookEntry[]> {
        return (await this.call("GET", "books")).json() as Promise<BookEntry[]>
    }

    /*  open the book, creating it with its initial page if it is missing or empty  */
    async open (): Promise<Page[]> {
        return (await this.call("POST", this.book)).json() as Promise<Page[]>
    }

    /*  list the pages of the book  */
    async pages (): Promise<Page[]> {
        return (await this.call("GET", this.book)).json() as Promise<Page[]>
    }

    /*  determine the information about the book, plus the explicit id of its shelf  */
    async bookInfo (): Promise<BookInfo & { shelf: string }> {
        const response = await this.call("GET", `${this.book}/info`)
        const info     = await response.json() as BookInfo
        return { ...info, shelf: response.headers.get("Sketchbook-Shelf") ?? this.route.shelf }
    }

    /*  determine the information about the service  */
    async info (): Promise<Info> {
        return (await this.call("GET", "info")).json() as Promise<Info>
    }

    /*  read the scene of a page (as Excalidraw JSON text)  */
    async scene (page: number): Promise<string> {
        return (await this.call("GET", `${this.book}/${page}.excalidraw`)).text()
    }

    /*  read the PNG rendering of a page  */
    async png (page: number): Promise<Blob> {
        return this.file(page, "png")
    }

    /*  read a rendering or the PDF export of a page (without the read timeout, as the service
        renders the PDF on the fly)  */
    async file (page: number, format: Exclude<PageFormat, "excalidraw">): Promise<Blob> {
        return (await this.call("GET", `${this.book}/${page}.${format}`, undefined,
            format === "pdf" ? new AbortController().signal : undefined)).blob()
    }

    /*  read the PDF export of all pages of the book (without the read timeout, as the service
        renders the PDF on the fly)  */
    async pdf (): Promise<Blob> {
        return (await this.call("GET", `${this.book}.pdf`, undefined, new AbortController().signal)).blob()
    }

    /*  create or update a page  */
    async save (page: number, excalidraw: string, png: Blob, svg: string): Promise<void> {
        await this.call("PUT", `${this.book}/${page}`, { excalidraw, png: await base64(png), svg })
    }

    /*  import an SVG or PNG file (of its media type) into a page, replacing its content  */
    async import (page: number, file: Blob): Promise<void> {
        await this.call("POST", `${this.book}/${page}`, file)
    }

    /*  delete a page  */
    async remove (page: number): Promise<void> {
        await this.call("DELETE", `${this.book}/${page}`)
    }

    /*  read the attachment of a page (null if it has none)  */
    async attachment (page: number): Promise<Blob | null> {
        await this.ready
        const response = await fetch(new URL(`api/${this.book}/${page}@`, window.location.href),
            { cache: "no-store", signal: AbortSignal.timeout(READ_TIMEOUT) })
        if (response.status === 404)
            return null
        if (!response.ok)
            throw await Api.error(response, `${this.book}/${page}@`)
        return response.blob()
    }

    /*  store an SVG or PNG file (of its media type) as the attachment of a page,
        whose preview then becomes the sole content of the page  */
    async attach (page: number, file: Blob): Promise<void> {
        await this.call("POST", `${this.book}/${page}@`, file)
    }

    /*  delete the attachment of a page  */
    async detach (page: number): Promise<void> {
        await this.call("DELETE", `${this.book}/${page}@`)
    }

    /*  generate a new content of a page by the agent tool of the service, stored as the
        attachment of the page itself or of a new page appended to the book, reporting the
        target page or failure, streamed after heartbeat spaces (where an abort of the signal
        cancels the generation, a missing model means the default of the tool, and a missing
        effort the default effort, where "auto" is the default of the tool, and the style is the
        id of a built-in one or an own style image)  */
    async generate (page: number, opts: { style: string | StyleImage, theme: string, prompt: string, append: boolean,
        model?: string, effort?: AgentEffort | "auto" }, signal: AbortSignal): Promise<Page> {
        const result = await (await this.call("POST", "generate",
            { shelf: this.route.shelf, book: this.route.book, page, ...opts }, signal)).json() as Page | { error: string }
        if ("error" in result)
            throw new Error(result.error)
        return result
    }

    /*  delete the entire book with all its pages  */
    async removeBook (): Promise<void> {
        await this.call("DELETE", this.book)
    }

    /*  rename the book within its shelf  */
    async renameBook (name: string): Promise<void> {
        await this.call("PATCH", this.book, { book: name })
    }

    /*  clone a page (directly after it, or after the last page of a target book) or, without a page,
        the book (onto a target shelf, under the first free name), reporting the copy  */
    async clone (page?: number, to?: { shelf?: string, book?: string }): Promise<BookRef> {
        return (await this.call("POST", "clone",
            { shelf: this.route.shelf, book: this.route.book, page, to })).json() as Promise<BookRef>
    }

    /*  rename and/or move a page  */
    async patch (page: number, body: { alias?: string | null, page?: number }): Promise<Page> {
        return (await this.call("PATCH", `${this.book}/${page}`, body)).json() as Promise<Page>
    }

    /*  list the shares of the book  */
    async shares (): Promise<Share[]> {
        const query = new URLSearchParams({ shelf: this.route.shelf, book: this.route.book })
        return (await this.call("GET", `shares?${query.toString()}`)).json() as Promise<Share[]>
    }

    /*  create a share of the book (for the default validity)  */
    async share (opts: ShareOptions): Promise<Share> {
        return (await this.call("POST", "shares", { shelf: this.route.shelf, book: this.route.book, ...opts }))
            .json() as Promise<Share>
    }

    /*  revoke a share  */
    async revoke (id: string): Promise<void> {
        await this.call("DELETE", `shares/${encodeURIComponent(id)}`)
    }

    /*  mint a ticket of the service for the client URLs of the QR-Codes (none without a token)  */
    async ticket (): Promise<string | undefined> {
        const { ticket } = await (await this.call("POST", "ticket")).json() as { ticket: string | null }
        return ticket ?? undefined
    }

    /*  subscribe to the changes of the book (or, on the dashboard, of all books), once the ticket
        is redeemed, re-connecting on connection loss (also on a silently dead connection, detected
        by the missing heartbeat of the service), but not on a rejection by the access guard
        (where the session cookie authenticates the WebSocket, as it carries no headers)  */
    events (onChange: (change: Change) => void, onConnect: () => void): () => void {
        let ws: WebSocket | null = null
        let closed = false
        let seen   = 0
        const connect = (): void => {
            if (closed)
                return
            const url = new URL("api/events", window.location.href)
            url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
            const socket = new WebSocket(url)
            socket.onopen = () => {
                seen = Date.now()
                socket.send(JSON.stringify(this.route.dashboard ? { all: true } :
                    { shelf: this.route.shelf, book: this.route.book }))
                onConnect()
            }
            socket.onmessage = (ev: MessageEvent<string>) => {
                seen = Date.now()
                const change = JSON.parse(ev.data) as Partial<Change>
                if (typeof change.op === "string" && typeof change.page === "number")
                    onChange(change as Change)
            }
            socket.onclose = (ev: CloseEvent) => {
                if (!closed && ev.code !== 1008)
                    setTimeout(connect, 2000)
            }
            ws = socket
        }
        this.ready.then(connect, () => { /*  failed redemption already reported by the API calls  */ })

        /*  replace a connection without any message (not even the heartbeat) for too long,
            e.g. one silently dropped by a tunnel or by the sleep of the device  */
        const watchdog = setInterval(() => {
            if (ws === null || ws.readyState !== WebSocket.OPEN || Date.now() - seen <= SILENCE_MAX)
                return
            const dead = ws
            dead.onclose   = null
            dead.onmessage = null
            dead.close()
            connect()
        }, 10 * 1000)
        return () => {
            closed = true
            clearInterval(watchdog)
            ws?.close()
        }
    }
}

