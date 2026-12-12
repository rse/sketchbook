/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import type Hapi                         from "@hapi/hapi"

import { SCOPES }                        from "../common/sketchbook-common.js"
import type { Scope, Page, Change,
    Info }                               from "../common/sketchbook-common.js"
import type { SketchBook }               from "./sketchbook-api.js"
import { SketchBookError }               from "./sketchbook-api-store.js"
import { parsePage }                     from "./sketchbook-api-url.js"
import type { SketchbookRef }            from "./sketchbook-api-url.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { errorMessage }                  from "./sketchbook-util-log.js"

/*  the HTTP status codes of the store errors  */
const STATUS = { invalid: 400, missing: 404, conflict: 409 } as const

/*  the context of the REST endpoints: the shared SketchBook instance, the default project
    directory, the session determination, the public base URL of the service, and the
    notification of a connected (true) or disconnected (false) WebSocket peer  */
export interface RestContext {
    sketchbook: SketchBook
    projectDir: string | null
    sessionOf:  SessionOf
    publicUrl:  () => string
    peer:       (connected: boolean) => void
}

/*  reduce a page to its position and optional alias  */
const pageOf = ({ page, alias }: Page): Page => alias !== undefined ? { page, alias } : { page }

/*  check whether a value is a valid scope  */
const isScope = (scope: unknown): scope is Scope => typeof scope === "string" && SCOPES.includes(scope)

/*  wrap an API handler, mapping the store errors onto HTTP status codes  */
const api = (handler: (request: Hapi.Request, h: Hapi.ResponseToolkit) => Promise<Hapi.Lifecycle.ReturnValue>) =>
    async (request: Hapi.Request, h: Hapi.ResponseToolkit): Promise<Hapi.Lifecycle.ReturnValue> => {
        try {
            return await handler(request, h)
        }
        catch (err: unknown) {
            if (err instanceof SketchBookError)
                return h.response({ error: err.message }).code(STATUS[err.kind])
            throw err
        }
    }

/*  register the REST endpoints "/api" (CRUD API of the books and pages)
    and the WebSocket endpoint "/api/events" (change events of a book)  */
export const registerRest = (server: Hapi.Server, ctx: RestContext): void => {
    const { sketchbook, sessionOf } = ctx

    /*  determine the reference of an API request, with an optional page designation  */
    const refOf = (request: Hapi.Request, page?: string): SketchbookRef => {
        const { session, project } = sessionOf(request)
        const scope = request.params.scope as string
        if (!isScope(scope))
            throw new SketchBookError("invalid", `invalid scope "${scope}"`)
        const ref: SketchbookRef = { scope, book: (request.params.book as string | undefined) ?? "", session, project }
        try {
            return page !== undefined ? { ...ref, ...parsePage(page) } : ref
        }
        catch (err: unknown) {
            throw new SketchBookError("invalid", errorMessage(err))
        }
    }

    /*  provide the information the rich client needs about the service  */
    server.route({
        method:  "GET",
        path:    "/api/info",
        handler: api(async (request) => {
            const { project } = sessionOf(request)
            const url  = ctx.publicUrl()
            const host = new URL(url).hostname
            return { projectDir: project ?? ctx.projectDir, publicUrl: url,
                loopback: /^127\./.test(host) || host === "[::1]" || host === "localhost" } satisfies Info
        })
    })

    /*  list the books of a scope  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}",
        handler: api(async (request) => sketchbook.books(refOf(request)))
    })

    /*  open a book, creating it with its initial page if it is missing or empty  */
    server.route({
        method:  "POST",
        path:    "/api/{scope}/{book}",
        handler: api(async (request) => (await sketchbook.open(refOf(request))).pages.map(pageOf))
    })

    /*  list the pages of a book  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}/{book}",
        handler: api(async (request) => sketchbook.pages(refOf(request)))
    })

    /*  read the scene or the rendering of a page  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}/{book}/{page}",
        handler: api(async (request, h) => {
            const m = (request.params.page as string).match(/^(.+)\.(excalidraw|png)$/)
            if (m === null)
                throw new SketchBookError("invalid", "expected \"<page>.excalidraw\" or \"<page>.png\"")
            const format = m[2] as "excalidraw" | "png"
            const data   = await sketchbook.read(refOf(request, m[1]), format)
            return h.response(data).type(format === "png" ? "image/png" : "application/json")
        })
    })

    /*  create or update a page from its scene and its rendering (PNG in Base64)  */
    server.route({
        method:  "PUT",
        path:    "/api/{scope}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json", maxBytes: 50 * 1024 * 1024 } },
        handler: api(async (request) => {
            const body = request.payload as { excalidraw?: unknown, png?: unknown } | null
            if (typeof body?.excalidraw !== "string" || typeof body.png !== "string")
                throw new SketchBookError("invalid", "expected { excalidraw: <string>, png: <base64> }")
            return pageOf(await sketchbook.write(refOf(request, request.params.page as string),
                body.excalidraw, Buffer.from(body.png, "base64")))
        })
    })

    /*  delete a page  */
    server.route({
        method:  "DELETE",
        path:    "/api/{scope}/{book}/{page}",
        handler: api(async (request, h) => {
            await sketchbook.remove(refOf(request, request.params.page as string))
            return h.response().code(204)
        })
    })

    /*  rename (alias, or null to remove it) and/or move (position) a page  */
    server.route({
        method:  "PATCH",
        path:    "/api/{scope}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { alias?: unknown, page?: unknown }
            if ((body.alias !== undefined && body.alias !== null && typeof body.alias !== "string")
                || (body.page !== undefined && typeof body.page !== "number")
                || (body.alias === undefined && body.page === undefined))
                throw new SketchBookError("invalid", "expected { alias?: <string> | null, page?: <number> }")
            let ref                 = refOf(request, request.params.page as string)
            let result: Page | null = null
            if (body.alias !== undefined) {
                result = await sketchbook.rename(ref, body.alias)
                ref    = { ...ref, page: result.page, alias: undefined }
            }
            if (body.page !== undefined)
                result = await sketchbook.move(ref, body.page)
            return result !== null ? pageOf(result) : null
        })
    })

    /*  push the changes of a book to the WebSocket peers which subscribed
        to it (by a message "{ scope, session, book }")  */
    server.route({
        method:  "POST",
        path:    "/api/events",
        options: {
            plugins: {
                websocket: {
                    only:       true,
                    initially:  true,
                    autoping:   30 * 1000,
                    connect:    () => { ctx.peer(true) },
                    disconnect: ({ ctx: wsCtx }) => {
                        ctx.peer(false)
                        const unwatch = wsCtx.unwatch as (() => void) | undefined
                        unwatch?.()
                    }
                }
            }
        },
        handler: api(async (request, h) => {
            const { initially, ws, ctx: wsCtx } = request.websocket()

            /*  subscribe only while still connected, as the disconnect may have happened meanwhile  */
            if (!initially && ws.readyState === ws.OPEN) {
                const sub = (request.payload ?? {}) as { scope?: unknown, session?: unknown, book?: unknown }
                if (!isScope(sub.scope) || typeof sub.book !== "string")
                    throw new SketchBookError("invalid", "expected { scope, session, book }")
                const { session, project } = sessionOf(request, sub.session)
                const ref     = { scope: sub.scope, book: sub.book, session, project }
                const unwatch = wsCtx.unwatch as (() => void) | undefined
                unwatch?.()
                wsCtx.unwatch = sketchbook.watch(ref, ({ scope, book, page, op }) => {
                    const change: Change = { scope, book, page, op }
                    if (ws.readyState === ws.OPEN)
                        ws.send(JSON.stringify(change))
                })
            }
            return h.response().code(204)
        })
    })
}

