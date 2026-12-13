/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                       from "node:crypto"

import type Hapi                         from "@hapi/hapi"

/*  the validity of a ticket in milliseconds  */
const TICKET_TTL = 10 * 60 * 1000

/*  the maximum number of sessions (where the oldest ones are evicted)  */
const SESSIONS_MAX = 1000

/*  the digest of a secret, for comparing it in constant time  */
const digest = (data: string): Buffer =>
    crypto.createHash("sha256").update(data).digest()

/*  the authentication of the requests to a service with a token: the token as bearer token
    (of the CLI and the bridge) and, on "/api" only, the session cookie of a browser, which it
    obtains by redeeming a ticket of a rich client URL (reusable while valid) or the token  */
export class ServiceAuth {
    private tokenDigest:  Buffer
    private bearerDigest: Buffer
    private cookie:       string
    private tickets  = new Map<string, number>()
    private sessions = new Set<string>()

    /*  create the authentication for the token of the service on a port, where the session
        cookie is named after the port (as cookies are shared across the ports of a host)
        and marked as secure if the request reached the service through HTTPS  */
    constructor (token: string, port: number, private secure: (request: Hapi.Request) => boolean) {
        this.tokenDigest  = digest(token)
        this.bearerDigest = digest(`Bearer ${token}`)
        this.cookie       = `sketchbook-${port}`
    }

    /*  mint a ticket "X-<id>" of 16 random upper-case letters and digits, as the ids of the
        temporary and project shelves (after dropping the expired ones)  */
    ticket (): string {
        const now = Date.now()
        for (const [ expired, expires ] of this.tickets)
            if (expires <= now)
                this.tickets.delete(expired)
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
        const ticket   = "X-" + Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("")
        this.tickets.set(ticket, now + TICKET_TTL)
        return ticket
    }

    /*  check whether a request carries the token as bearer token  */
    private bearer (request: Hapi.Request): boolean {
        const auth = (request.headers.authorization as string | undefined) ?? ""
        return crypto.timingSafeEqual(digest(auth), this.bearerDigest)
    }

    /*  check whether a request carries a valid session cookie, sent by a page of the service
        itself (as "SameSite" ignores the port and WebSockets are not subject to CORS)  */
    private session (request: Hapi.Request): boolean {
        const site   = request.headers["sec-fetch-site"] as string | undefined
        const origin = request.headers.origin as string | undefined
        if ((site !== undefined && site !== "same-origin")
            || (origin !== undefined && URL.parse(origin)?.host !== request.headers.host))
            return false
        const cookie = ((request.headers.cookie as string | undefined) ?? "").split(/;\s*/)
            .find((pair) => pair.startsWith(`${this.cookie}=`))?.slice(this.cookie.length + 1)
        return cookie !== undefined && this.sessions.has(cookie)
    }

    /*  check whether a request is authenticated (by the session cookie on "/api" only)  */
    check (request: Hapi.Request): boolean {
        return this.bearer(request) || (request.path.startsWith("/api/") && this.session(request))
    }

    /*  register the endpoints "/api/login" (redeeming a ticket or the token for a session cookie,
        unless already holding a valid one) and "/api/ticket" (minting a ticket for the QR-Codes)  */
    register (server: Hapi.Server): void {
        server.route({
            method:  "POST",
            path:    "/api/login",
            options: { payload: { parse: true, allow: "application/json" } },
            handler: (request, h) => {
                if (this.session(request))
                    return h.response().code(204)
                const body    = (request.payload ?? {}) as { ticket?: unknown }
                const ticket  = typeof body.ticket === "string" ? body.ticket : ""
                const expires = this.tickets.get(ticket)
                if (!((expires !== undefined && expires > Date.now())
                    || crypto.timingSafeEqual(digest(ticket), this.tokenDigest)))
                    return h.response({ error: "invalid or expired ticket" }).code(401)
                const session = crypto.randomBytes(32).toString("base64url")
                if (this.sessions.size >= SESSIONS_MAX)
                    this.sessions.delete(this.sessions.values().next().value ?? "")
                this.sessions.add(session)
                return h.response().code(204).header("Set-Cookie", `${this.cookie}=${session}; Path=/; ` +
                    `HttpOnly; SameSite=Strict${this.secure(request) ? "; Secure" : ""}`)
            }
        })
        server.route({
            method:  "POST",
            path:    "/api/ticket",
            handler: () => ({ ticket: this.ticket() })
        })
    }
}

