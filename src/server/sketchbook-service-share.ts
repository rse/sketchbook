/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as path                         from "node:path"
import * as crypto                       from "node:crypto"

import type Hapi                         from "@hapi/hapi"

import { SHARE_TTL, SHARE_TTL_MAX, SHARE_MODES,
    SHARE_GRANTS, SHARE_LABEL,
    SHARE_LABELS }                       from "../common/sketchbook-common.js"
import type { Share, ShareMode,
    ShareGrant }                         from "../common/sketchbook-common.js"
import type { SketchBook }               from "./sketchbook-api.js"
import { SketchBookError }               from "./sketchbook-api-store.js"
import { isShelf }                       from "./sketchbook-api-url.js"
import { api }                           from "./sketchbook-service-rest.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"

/*  the syntax of a share id  */
const SHARE_ID = /^S-[A-Z0-9]{16}$/

/*  the routes (method and path) a share session may access for its own book only: reading it
    (all modes), and changing its pages (mode "read-write"), but never the book itself  */
const READABLE = new Set([ "GET /api/{shelf}/{book}", "GET /api/{shelf}/{book}/index.json",
    "GET /api/{shelf}/{book}/info", "GET /api/{shelf}/{book}.pdf", "GET /api/{shelf}/{book}/{page}" ])
const WRITABLE = new Set([ "POST /api/{shelf}/{book}", "PUT /api/{shelf}/{book}/{page}",
    "POST /api/{shelf}/{book}/{page}", "DELETE /api/{shelf}/{book}/{page}", "PATCH /api/{shelf}/{book}/{page}" ])

/*  the share of a request, as determined by the access guard (null for the owner)  */
export const shareOf = (request: Hapi.Request): Share | null =>
    (request.plugins as { sketchbook?: { share?: Share } }).sketchbook?.share ?? null

/*  the redacted form of a share id for the log, as the full id is a redeemable ticket  */
export const shareTag = (id: string): string =>
    `${id.slice(0, 6)}…`

/*  the shares of books, kept in a file (readable only by the user), following the renaming and
    dropped on the removal of their books  */
export class ServiceShares {
    private shares = new Map<string, Share>()

    /*  load the shares of the file (dropping the expired ones, and taking the ones of an older
        service as read-only and anonymous), and follow the books  */
    constructor (private file: string, sketchbook: SketchBook) {
        try {
            const list = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Share>[]
            for (const share of Array.isArray(list) ? list : [])
                if (typeof share.id === "string" && SHARE_ID.test(share.id) && (share.expires ?? 0) > Date.now())
                    this.shares.set(share.id, { mode: "read-only", grants: [], label: SHARE_LABEL, ...share } as Share)
        }
        catch (err: unknown) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT")
                log.write("warning", `service: shares: cannot load "${file}": ${errorMessage(err)}`)
        }
        sketchbook.watch(null, (change) => {
            if (change.op !== "remove")
                return
            let changed = false
            for (const share of [ ...this.shares.values() ])
                if (share.shelf === change.shelf && share.book === change.book) {
                    if (change.to !== undefined)
                        this.shares.set(share.id, { ...share, book: change.to })
                    else
                        this.shares.delete(share.id)
                    changed = true
                }
            if (changed)
                this.save()
        })
    }

    /*  save the shares into the file (atomically, readable only by the user)  */
    private save (): void {
        try {
            const tmp = `${this.file}.tmp`
            fs.mkdirSync(path.dirname(this.file), { recursive: true })
            fs.writeFileSync(tmp, JSON.stringify([ ...this.shares.values() ], null, 4) + "\n", { mode: 0o600 })
            fs.renameSync(tmp, this.file)
        }
        catch (err: unknown) {
            log.write("warning", `service: shares: cannot save "${this.file}": ${errorMessage(err)}`)
        }
    }

    /*  create a share of a book, in a mode, with grants and a label, valid for a number of seconds  */
    create (shelf: string, book: string, opts: { mode: ShareMode, grants: ShareGrant[], label: string, ttl: number }): Share {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
        const id       = "S-" + Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("")
        const created  = Date.now()
        const share    = { id, shelf, book, mode: opts.mode, grants: opts.grants, label: opts.label,
            created, expires: created + opts.ttl * 1000 }
        this.shares.set(id, share)
        this.save()
        log.write("info", `service: shares: created ${shareTag(id)} (${opts.mode}${opts.grants.map((grant) => `+${grant}`).join("")}, ` +
            `"${opts.label}") of book "${book}" on shelf "${shelf}"`)
        return share
    }

    /*  look up a valid share by its id (null if unknown or expired, dropping the latter)  */
    lookup (id: string): Share | null {
        const share = this.shares.get(id)
        if (share === undefined)
            return null
        if (share.expires <= Date.now()) {
            this.shares.delete(id)
            this.save()
            return null
        }
        return share
    }

    /*  list the valid shares of a book, the oldest first  */
    list (shelf: string, book: string): Share[] {
        return [ ...this.shares.values() ]
            .filter((share) => share.shelf === shelf && share.book === book && share.expires > Date.now())
            .sort((a, b) => a.created - b.created)
    }

    /*  revoke a share (false if unknown)  */
    revoke (id: string): boolean {
        if (!this.shares.delete(id))
            return false
        this.save()
        log.write("info", `service: shares: revoked ${shareTag(id)}`)
        return true
    }

    /*  determine whether a share session may perform a request: the information about the
        service, reading its own book, and subscribing to the change events of its own book, plus
        in the mode "read-write" changing the pages of its own book, cloning a page within it,
        and (with the grant "ai") the AI generation of its pages  */
    static permits (request: Hapi.Request, share: Share): boolean {
        const route = `${request.method.toUpperCase()} ${request.route.path}`
        const own   = (ref: { shelf?: unknown, book?: unknown }): boolean =>
            ref.shelf === share.shelf && ref.book === share.book
        const body  = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, page?: unknown,
            all?: unknown, to?: { shelf?: unknown, book?: unknown } }
        const write = share.mode === "read-write"
        if (route === "GET /api/info")
            return true
        else if (READABLE.has(route) || (write && WRITABLE.has(route)))
            return own(request.params)
        else if (route === "POST /api/events")
            return request.websocket().initially === true || (body.all === undefined && own(body))
        else if (write && route === "POST /api/clone")
            return own(body) && body.page !== undefined && (body.to === undefined || own(body.to))
        else if (write && route === "POST /api/generate")
            return share.grants.includes("ai") && own(body)
        return false
    }

    /*  register the endpoints "/api/shares" of the owner: listing the shares of a book, creating
        a share of a book (in an optional mode, with optional grants and label, and valid for an
        optional number of seconds), and revoking a share, all available only with a token (as
        else nobody could redeem a share)  */
    register (server: Hapi.Server, ctx: { sketchbook: SketchBook, sessionOf: SessionOf, enabled: boolean }): void {
        const refOf = async (request: Hapi.Request, shelf: unknown, book: unknown): Promise<{ shelf: string, book: string }> => {
            if (!ctx.enabled)
                throw new SketchBookError("conflict", "sharing requires a service with a token " +
                    "(exposed through its tunnel or on an address other than a loopback one)")
            if (!isShelf(shelf) || typeof book !== "string")
                throw new SketchBookError("invalid", "expected shelf and book")
            const ref = { shelf: await ctx.sketchbook.shelf(shelf, ctx.sessionOf(request)), book }
            await ctx.sketchbook.pages(ref)
            return ref
        }
        server.route({
            method:  "GET",
            path:    "/api/shares",
            handler: api(async (request) => {
                const { shelf, book } = await refOf(request, request.query.shelf, request.query.book)
                return this.list(shelf, book)
            })
        })
        server.route({
            method:  "POST",
            path:    "/api/shares",
            options: { payload: { parse: true, allow: "application/json" } },
            handler: api(async (request) => {
                const body   = (request.payload ?? {}) as { shelf?: unknown, book?: unknown, ttl?: unknown,
                    mode?: unknown, grants?: unknown, label?: unknown }
                const ttl    = body.ttl    ?? SHARE_TTL
                const mode   = body.mode   ?? "read-only"
                const grants = body.grants ?? []
                const label  = body.label  ?? SHARE_LABEL
                if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 60 || ttl > SHARE_TTL_MAX
                    || !SHARE_MODES.includes(mode as ShareMode)
                    || !Array.isArray(grants) || !grants.every((grant) => SHARE_GRANTS.includes(grant as ShareGrant))
                    || (grants.length > 0 && mode !== "read-write")
                    || typeof label !== "string" || !SHARE_LABELS.test(label))
                    throw new SketchBookError("invalid", `expected { shelf, book, ttl?: <60..${SHARE_TTL_MAX} seconds>, ` +
                        `mode?: ${SHARE_MODES.join("|")}, grants?: [ ${SHARE_GRANTS.join("|")} ] (for read-write only), ` +
                        "label?: <1..64 characters> }")
                const { shelf, book } = await refOf(request, body.shelf, body.book)
                return this.create(shelf, book, { mode: mode as ShareMode,
                    grants: [ ...new Set(grants as ShareGrant[]) ], label, ttl })
            })
        })
        server.route({
            method:  "DELETE",
            path:    "/api/shares/{id}",
            handler: api(async (request, h) => {
                if (!this.revoke(request.params.id as string))
                    throw new SketchBookError("missing", `share "${request.params.id as string}" not found`)
                return h.response().code(204)
            })
        })
    }
}

