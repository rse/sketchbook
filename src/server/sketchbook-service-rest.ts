/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { Readable }                      from "node:stream"

import type Hapi                         from "@hapi/hapi"

import { MEDIA_TYPE }                    from "../common/sketchbook-common.js"
import type { Page, Change, Info,
    PageFormat, StyleImage }             from "../common/sketchbook-common.js"
import type { SketchBook }               from "./sketchbook-api.js"
import { SketchBookError }               from "./sketchbook-api-store.js"
import { parsePage, isShelf }            from "./sketchbook-api-url.js"
import type { SketchbookRef }            from "./sketchbook-api-url.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { shareOf }                       from "./sketchbook-service-session.js"
import type { AgentTool }                from "./sketchbook-util-agent.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"

/*  the HTTP status codes of the store (and generation) errors  */
const STATUS = { invalid: 400, missing: 404, conflict: 409, failed: 502 } as const

/*  the context of the REST endpoints: the shared SketchBook instance, the default project
    directory, the session determination, the direct base URL of the service, whether its tunnel
    is enabled, its tunnel base URL (while established), the agent tool of the AI generation (null if
    unavailable), and the notification of a connected (true) or disconnected (false) WebSocket peer  */
export interface RestContext {
    sketchbook: SketchBook
    projectDir: string | null
    sessionOf:  SessionOf
    directUrl:  () => string
    tunnel:     boolean
    tunnelUrl:  () => string | null
    agent:      AgentTool | null
    peer:       (connected: boolean) => void
}

/*  reduce a page to its position and optional alias  */
const pageOf = ({ page, alias }: Page): Page => alias !== undefined ? { page, alias } : { page }

/*  wrap an API handler, mapping the store errors onto HTTP status codes  */
export const api = (handler: (request: Hapi.Request, h: Hapi.ResponseToolkit) => Promise<Hapi.Lifecycle.ReturnValue>) =>
    async (request: Hapi.Request, h: Hapi.ResponseToolkit): Promise<Hapi.Lifecycle.ReturnValue> => {
        try {
            return await handler(request, h)
        }
        catch (err: unknown) {
            if (err instanceof SketchBookError)
                return h.response({ error: err.message }).code(STATUS[err.kind])
            log.write("error", `service: api: ${errorMessage(err)}`)
            throw err
        }
    }

/*  register the REST endpoints "/api" (CRUD API of the books and pages)
    and the WebSocket endpoint "/api/events" (change events of a book or of all books)  */
export const registerRest = (server: Hapi.Server, ctx: RestContext): void => {
    const { sketchbook, sessionOf } = ctx

    /*  resolve a shelf (keyword or explicit id) relative to the session of a request  */
    const shelfOf = async (request: Hapi.Request, shelf: unknown): Promise<string> => {
        if (!isShelf(shelf))
            throw new SketchBookError("invalid", `invalid shelf "${String(shelf)}"`)
        return sketchbook.shelf(shelf, sessionOf(request))
    }

    /*  determine the reference of an API request (from its route parameters, or else from the
        given ones), with an optional page designation, which may designate the attachment of the
        page only if permitted  */
    const refOf = async (request: Hapi.Request, page?: string, attachment = false,
        params: { shelf?: unknown, book?: unknown } = request.params): Promise<SketchbookRef> => {
        const shelf = await shelfOf(request, params.shelf)
        const ref: SketchbookRef = { shelf, book: (params.book as string | undefined) ?? "" }
        let result: SketchbookRef
        try {
            result = page !== undefined ? { ...ref, ...parsePage(page) } : ref
        }
        catch (err: unknown) {
            throw new SketchBookError("invalid", errorMessage(err))
        }
        if (result.attachment && !attachment)
            throw new SketchBookError("invalid", "attachment not supported by this operation")
        return result
    }

    /*  provide the information the rich client needs about the service
        (where a direct URL through a loopback address is unreachable from other devices),
        but to a share session only its share (and nothing about the service itself, except
        the agent tool with the grant "ai")  */
    server.route({
        method:  "GET",
        path:    "/api/info",
        handler: api(async (request) => {
            const share = shareOf(request)
            if (share !== null)
                return { version: sketchbook.version(), projectDir: null, directUrl: null, tunnelUrl: null,
                    agent: share.mode === "read-write" && share.grants.includes("ai") ? ctx.agent : null,
                    share: { shelf: share.shelf, book: share.book, mode: share.mode, grants: share.grants,
                        label: share.label } } satisfies Info
            const { project } = sessionOf(request)
            const url      = ctx.directUrl()
            const host     = new URL(url).hostname
            const loopback = /^127\./.test(host) || host === "[::1]" || host === "localhost"
            return { version: sketchbook.version(), projectDir: project !== undefined ? project : ctx.projectDir,
                directUrl: loopback ? null : url, tunnel: ctx.tunnel, tunnelUrl: ctx.tunnelUrl(),
                agent: ctx.agent, share: null } satisfies Info
        })
    })

    /*  list all books of all shelves, the most recently modified first
        (taking precedence over the shelf route below, as a literal path segment)  */
    server.route({
        method:  "GET",
        path:    "/api/books",
        handler: api(async () => sketchbook.catalog())
    })

    /*  clone a page or, without a page, a book (onto an optional target shelf or into an optional
        target book), reporting the copy (with the explicit id of its shelf)  */
    server.route({
        method:  "POST",
        path:    "/api/clone",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, page?: unknown, to?: unknown }
            const to   = (body.to ?? {}) as { shelf?: unknown, book?: unknown }
            if (typeof body.book !== "string" || typeof to !== "object"
                || (body.page !== undefined && typeof body.page !== "string" && typeof body.page !== "number")
                || (to.book !== undefined && typeof to.book !== "string"))
                throw new SketchBookError("invalid", "expected { shelf, book, page?, to?: { shelf?, book? } }")
            const ref = await refOf(request, body.page !== undefined ? String(body.page) : undefined, false, body)
            return sketchbook.clone(ref, {
                shelf: to.shelf !== undefined ? await shelfOf(request, to.shelf) : undefined,
                book:  to.book as string | undefined
            })
        })
    })

    /*  create a book with an initial empty page or, with a page, an empty page (keeping an existing
        book or page untouched), reporting the page (with the explicit id of its shelf) and whether
        it was created  */
    server.route({
        method:  "POST",
        path:    "/api/create",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, page?: unknown }
            if (typeof body.book !== "string"
                || (body.page !== undefined && typeof body.page !== "string" && typeof body.page !== "number"))
                throw new SketchBookError("invalid", "expected { shelf, book, page? }")
            const ref = await refOf(request, body.page !== undefined ? String(body.page) : undefined, false, body)
            const { page, created } = await sketchbook.create(ref)
            return { shelf: ref.shelf, book: ref.book, ...pageOf(page), created }
        })
    })

    /*  generate a new content of a page by the agent tool (in the style of a built-in style id, or
        of an own style image), stored as the attachment of the page itself or of a new page
        appended to the book, reporting the target page or the failure as JSON, streamed after a
        space every 10 seconds, so no idle timeout (like the 30 seconds of a tunnel) cuts the
        long-running request (where a disconnect of the client cancels the generation), and with
        at most one running generation per share, as each one spawns an agent process  */
    const generating = new Set<string>()
    server.route({
        method:  "POST",
        path:    "/api/generate",
        options: { payload: { parse: true, allow: "application/json", maxBytes: 4 * 1024 * 1024 } },
        handler: api(async (request, h) => {
            const body  = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, page?: unknown,
                style?: unknown, theme?: unknown, prompt?: unknown, append?: unknown, model?: unknown, effort?: unknown }
            const image = body.style as Partial<StyleImage> | null
            if (typeof body.book !== "string" || (typeof body.page !== "string" && typeof body.page !== "number")
                || (typeof body.style !== "string" && (typeof image !== "object" || image === null
                    || typeof image.label !== "string" || (image.format !== "svg" && image.format !== "png")
                    || typeof image.data !== "string"))
                || typeof body.theme !== "string"
                || typeof body.prompt !== "string" || typeof body.append !== "boolean"
                || (body.model !== undefined && typeof body.model !== "string")
                || (body.effort !== undefined && typeof body.effort !== "string"))
                throw new SketchBookError("invalid", "expected { shelf, book, page, style, theme, prompt, append, model?, effort? }")
            if (ctx.agent === null)
                throw new SketchBookError("conflict", "no agent tool available for the AI generation")
            const abort = new AbortController()
            request.raw.res.once("close", () => {
                if (!request.raw.res.writableFinished)
                    abort.abort()
            })
            const ref   = await refOf(request, String(body.page), false, body)
            const share = shareOf(request)
            if (share !== null) {
                if (generating.has(share.id))
                    return h.response({ error: "another AI generation of this share is still running" }).code(429)
                generating.add(share.id)
            }

            /*  stream the response, flushing a compressor (if any) after each chunk  */
            let compressor: { flush: () => void } | null = null
            const stream = Object.assign(new Readable({ read: () => {} }), {
                setCompressor: (c: { flush: () => void }) => { compressor = c }
            })
            const emit = (chunk: string): void => {
                stream.push(chunk)
                compressor?.flush()
            }
            emit(" ")
            const timer = setInterval(() => { emit(" ") }, 10 * 1000)
            const own   = image as StyleImage
            const style = typeof body.style === "string" ? body.style :
                { label: own.label, format: own.format, data: Buffer.from(own.data, "base64") }
            sketchbook.generate(ref, { agent: ctx.agent, model: body.model, effort: body.effort, style,
                theme: body.theme, prompt: body.prompt, append: body.append, signal: abort.signal }).then(pageOf, (err: unknown) => {
                log.write("warning", `service: generate: ${errorMessage(err)}`)
                return { error: errorMessage(err) }
            }).then((result) => {
                if (share !== null)
                    generating.delete(share.id)
                clearInterval(timer)
                emit(JSON.stringify(result))
                stream.push(null)
            })
            return h.response(stream).type("application/json")
        })
    })

    /*  list the books of a shelf  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}",
        handler: api(async (request) => sketchbook.books(await shelfOf(request, request.params.shelf)))
    })

    /*  open a book, creating it with its initial page if it is missing or empty,
        reporting the explicit id of its shelf in the header "Sketchbook-Shelf"
        and the tunnel base URL (while established) in the header "Sketchbook-Tunnel"  */
    server.route({
        method:  "POST",
        path:    "/api/{shelf}/{book}",
        handler: api(async (request, h) => {
            const ref      = await refOf(request)
            const book     = await sketchbook.open(ref)
            const response = h.response(book.pages.map(pageOf)).header("Sketchbook-Shelf", ref.shelf)
            const tunnel   = ctx.tunnelUrl()
            return tunnel !== null ? response.header("Sketchbook-Tunnel", tunnel) : response
        })
    })

    /*  list the pages of a book  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}/{book}",
        handler: api(async (request) => sketchbook.pages(await refOf(request)))
    })

    /*  delete a book with all its pages  */
    server.route({
        method:  "DELETE",
        path:    "/api/{shelf}/{book}",
        handler: api(async (request, h) => {
            await sketchbook.remove(await refOf(request))
            return h.response().code(204)
        })
    })

    /*  rename a book within its shelf  */
    server.route({
        method:  "PATCH",
        path:    "/api/{shelf}/{book}",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request, h) => {
            const body = (request.payload ?? {}) as { book?: unknown }
            if (typeof body.book !== "string")
                throw new SketchBookError("invalid", "expected { book: <string> }")
            await sketchbook.renameBook(await refOf(request), body.book)
            return h.response().code(204)
        })
    })

    /*  read the index of a book (with the hashes of the page renderings), as stored
        (taking precedence over the page route below, as a literal path segment)  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}/{book}/index.json",
        handler: api(async (request, h) =>
            h.response(await sketchbook.index(await refOf(request))).type("application/json"))
    })

    /*  determine the information about a book (its creation and modification times, and its numbers
        of pages and of attachments), taking precedence over the page route below, too, and
        reporting the explicit id of its shelf in the header "Sketchbook-Shelf"  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}/{book}/info",
        handler: api(async (request, h) => {
            const ref = await refOf(request)
            return h.response(await sketchbook.bookInfo(ref)).header("Sketchbook-Shelf", ref.shelf)
        })
    })

    /*  read the PDF export of all pages of a book (unambiguous, as a book name has no dot)  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}/{book}.pdf",
        handler: api(async (request, h) =>
            h.response(await sketchbook.read(await refOf(request), "pdf")).type(MEDIA_TYPE.pdf))
    })

    /*  read the scene, a rendering, or the PDF export of a page, or the attachment
        of a page "<page>@" (of its own media type)  */
    server.route({
        method:  "GET",
        path:    "/api/{shelf}/{book}/{page}",
        handler: api(async (request, h) => {
            const page = request.params.page as string
            let format: PageFormat
            let data:   Buffer
            if (page.endsWith("@"))
                ({ data, format } = await sketchbook.readAttachment(await refOf(request, page, true)))
            else {
                const m = page.match(/^(.+)\.(excalidraw|png|svg|pdf)$/)
                if (m === null)
                    throw new SketchBookError("invalid", "expected \"<page>.{excalidraw,png,svg,pdf}\" or \"<page>@\"")
                format = m[2] as PageFormat
                data   = await sketchbook.read(await refOf(request, m[1]), format)
            }
            const result = h.response(data).type(MEDIA_TYPE[format])

            /*  keep an SVG opened directly from running any script in the origin of the service  */
            return format === "svg" ? result.header("Content-Security-Policy",
                "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:") : result
        })
    })

    /*  create or update a page from its scene and its renderings (PNG in Base64, optional SVG)  */
    server.route({
        method:  "PUT",
        path:    "/api/{shelf}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json", maxBytes: 50 * 1024 * 1024 } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { excalidraw?: unknown, png?: unknown, svg?: unknown }
            if (typeof body.excalidraw !== "string" || typeof body.png !== "string"
                || (body.svg !== undefined && typeof body.svg !== "string"))
                throw new SketchBookError("invalid", "expected { excalidraw: <string>, png: <base64>, svg?: <string> }")
            return pageOf(await sketchbook.write(await refOf(request, request.params.page as string),
                body.excalidraw, Buffer.from(body.png, "base64"), body.svg))
        })
    })

    /*  import an SVG or PNG file (raw, its format taken from its media type) into a page,
        replacing its scene and its renderings, or into the attachment of a page "<page>@"
        (whose preview then becomes the sole content of the page)  */
    server.route({
        method:  "POST",
        path:    "/api/{shelf}/{book}/{page}",
        options: { payload: { parse: false, output: "data", allow: [ MEDIA_TYPE.svg, MEDIA_TYPE.png ],
            maxBytes: 50 * 1024 * 1024 } },
        handler: api(async (request) => {
            const format = request.mime === MEDIA_TYPE.svg ? "svg" : "png"
            return pageOf(await sketchbook.import(await refOf(request, request.params.page as string, true),
                request.payload as Buffer, format))
        })
    })

    /*  delete a page, or the attachment of a page "<page>@"  */
    server.route({
        method:  "DELETE",
        path:    "/api/{shelf}/{book}/{page}",
        handler: api(async (request, h) => {
            await sketchbook.remove(await refOf(request, request.params.page as string, true))
            return h.response().code(204)
        })
    })

    /*  rename (alias, or null to remove it) and/or move (position) a page  */
    server.route({
        method:  "PATCH",
        path:    "/api/{shelf}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { alias?: unknown, page?: unknown }
            if ((body.alias !== undefined && body.alias !== null && typeof body.alias !== "string")
                || (body.page !== undefined && (typeof body.page !== "number" || !Number.isInteger(body.page) || body.page < 1))
                || (body.alias === undefined && body.page === undefined))
                throw new SketchBookError("invalid", "expected { alias?: <string> | null, page?: <number> }")
            let ref                 = await refOf(request, request.params.page as string)
            let result: Page | null = null

            /*  check the position before a renaming, so a combined request does not fail half-done  */
            if (body.alias !== undefined && body.page !== undefined && body.page > (await sketchbook.pages(ref)).length)
                throw new SketchBookError("invalid", `invalid target position "${body.page}"`)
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
        to it (by a message "{ shelf, book }") or to all books (by a message "{ all: true }"),
        pinging them within the idle timeout of 30 seconds of a tunnel, and sending them a heartbeat
        message "{}" as often, as a browser cannot observe the pings to detect a dead connection  */
    server.route({
        method:  "POST",
        path:    "/api/events",
        options: {
            plugins: {
                websocket: {
                    only:       true,
                    initially:  true,
                    autoping:   20 * 1000,
                    connect:    () => { ctx.peer(true) },
                    disconnect: ({ ctx: wsCtx }) => {
                        ctx.peer(false)
                        clearInterval(wsCtx.beat as ReturnType<typeof setInterval> | undefined)
                        const unwatch = wsCtx.unwatch as (() => void) | undefined
                        unwatch?.()
                    }
                }
            }
        },
        handler: api(async (request, h) => {
            const { initially, ws, ctx: wsCtx } = request.websocket()
            if (initially) {
                /*  beat only while still connected, as the disconnect may have happened meanwhile  */
                if (ws.readyState === ws.OPEN)
                    wsCtx.beat = setInterval(() => {
                        if (ws.readyState === ws.OPEN)
                            ws.send("{}")
                    }, 20 * 1000)
            }
            else {
                const sub = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, all?: unknown }
                if (sub.all !== true && (!isShelf(sub.shelf) || typeof sub.book !== "string"))
                    throw new SketchBookError("invalid", "expected { shelf, book } or { all: true }")
                const ref = sub.all === true ? null : { shelf: await shelfOf(request, sub.shelf), book: sub.book as string }

                /*  subscribe only while still connected, as the disconnect may have happened meanwhile  */
                if (ws.readyState !== ws.OPEN)
                    return h.response().code(204)
                const unwatch = wsCtx.unwatch as (() => void) | undefined
                unwatch?.()
                wsCtx.unwatch = sketchbook.watch(ref, ({ shelf, book, page, op, from, to, attachment }) => {
                    const change: Change = { shelf, book, page, op, from, to, attachment }
                    if (ws.readyState === ws.OPEN)
                        ws.send(JSON.stringify(change))
                })
            }
            return h.response().code(204)
        })
    })
}

