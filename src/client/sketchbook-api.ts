/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { DEFAULT_BOOK }                from "../common/sketchbook-common"
import type { Page, Info, Change }     from "../common/sketchbook-common"

/*  the route of the client, taken from the location hash: "#/<book>" (short for
    "#book=<book>"), "#book=<book>", "#book=<book>&page=<page>", or "#book=<book>&alias=<alias>",
    each with optional "scope=<scope>" (default: "temp"), "session=<id>", and "token=<token>"  */
export interface Route {
    scope:    string
    book:     string
    page?:    number
    alias?:   string
    session?: string
    token?:   string
}

/*  parse the route from the location hash  */
export const parseRoute = (hash: string): Route => {
    const short  = hash.match(/^#\/([^&]*)&?(.*)$/)
    const params = new URLSearchParams(short !== null ? `book=${short[1]}&${short[2]}` : hash.replace(/^#/, ""))
    const page   = params.get("page")
    return {
        scope:   params.get("scope") ?? "temp",
        book:    params.get("book") || DEFAULT_BOOK,
        page:    page !== null ? Number(page) : undefined,
        alias:   params.get("alias") ?? undefined,
        session: params.get("session") ?? undefined,
        token:   params.get("token") ?? undefined
    }
}

/*  build the client URL of the book of the route (without page and alias) below a base URL  */
export const routeUrl = (base: string, route: Route): string => {
    const params = new URLSearchParams({ book: route.book, scope: route.scope })
    if (route.session !== undefined)
        params.set("session", route.session)
    if (route.token !== undefined)
        params.set("token", route.token)
    return `${base}#${params.toString()}`
}

/*  convert a blob into Base64  */
const base64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload  = () => { resolve((reader.result as string).replace(/^data:[^,]*,/, "")) }
    reader.onerror = () => { reject(reader.error ?? new Error("failed to read blob")) }
    reader.readAsDataURL(blob)
})

/*  the access to the API of the service, with all URLs relative to the location of the
    client (so it also works under any path prefix, e.g. behind an HTTP proxy)  */
export class Api {
    private route: Route

    constructor (route: Route) {
        this.route = route
    }

    /*  the path of the book  */
    private get book (): string {
        return `${encodeURIComponent(this.route.scope)}/${encodeURIComponent(this.route.book)}`
    }

    /*  call the API, passing the session and the token  */
    private async call (method: string, path: string, body?: unknown): Promise<Response> {
        const headers: Record<string, string> = {}
        if (this.route.session !== undefined)
            headers["Sketchbook-Session"] = this.route.session
        if (this.route.token !== undefined)
            headers.Authorization = `Bearer ${this.route.token}`
        if (body !== undefined)
            headers["Content-Type"] = "application/json"
        const response = await fetch(new URL(`api/${path}`, window.location.href), {
            method, headers, cache: "no-store", body: body !== undefined ? JSON.stringify(body) : undefined })
        if (!response.ok) {
            const data = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(data?.error ?? `HTTP ${response.status}`)
        }
        return response
    }

    /*  open the book, creating it with its initial page if it is missing or empty  */
    async open (): Promise<Page[]> {
        return (await this.call("POST", this.book)).json() as Promise<Page[]>
    }

    /*  list the pages of the book  */
    async pages (): Promise<Page[]> {
        return (await this.call("GET", this.book)).json() as Promise<Page[]>
    }

    /*  determine the information about the service  */
    async info (): Promise<Info> {
        return (await this.call("GET", "info")).json() as Promise<Info>
    }

    /*  read the scene of a page (as Excalidraw JSON text)  */
    async scene (page: number): Promise<string> {
        return (await this.call("GET", `${this.book}/${page}.excalidraw`)).text()
    }

    /*  read the rendering of a page  */
    async png (page: number): Promise<Blob> {
        return (await this.call("GET", `${this.book}/${page}.png`)).blob()
    }

    /*  create or update a page  */
    async save (page: number, excalidraw: string, png: Blob): Promise<void> {
        await this.call("PUT", `${this.book}/${page}`, { excalidraw, png: await base64(png) })
    }

    /*  delete a page  */
    async remove (page: number): Promise<void> {
        await this.call("DELETE", `${this.book}/${page}`)
    }

    /*  rename and/or move a page  */
    async patch (page: number, body: { alias?: string | null, page?: number }): Promise<Page> {
        return (await this.call("PATCH", `${this.book}/${page}`, body)).json() as Promise<Page>
    }

    /*  subscribe to the changes of the book, re-connecting on connection loss, but not on a
        rejection by the access guard (where the token is passed as query parameter,
        as WebSockets carry no headers)  */
    events (onChange: (change: Change) => void, onConnect: () => void): () => void {
        let ws     = null as WebSocket | null
        let closed = false
        const connect = (): void => {
            if (closed)
                return
            const url = new URL("api/events", window.location.href)
            url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
            if (this.route.token !== undefined)
                url.searchParams.set("access_token", this.route.token)
            const socket = new WebSocket(url)
            socket.onopen = () => {
                socket.send(JSON.stringify({ scope: this.route.scope, session: this.route.session, book: this.route.book }))
                onConnect()
            }
            socket.onmessage = (ev: MessageEvent<string>) => {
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
        connect()
        return () => {
            closed = true
            ws?.close()
        }
    }
}

