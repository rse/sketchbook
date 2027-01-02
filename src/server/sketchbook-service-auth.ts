/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                       from "node:crypto"

import type Hapi                         from "@hapi/hapi"

import type { Share }                    from "../common/sketchbook-common.js"
import type { ServiceShares }            from "./sketchbook-service-share.js"
import { shareTag }                      from "./sketchbook-service-share.js"
import { log }                           from "./sketchbook-util-log.js"

/*  the validity of a ticket in milliseconds  */
const TICKET_TTL = 10 * 60 * 1000

/*  the validity of a session in seconds  */
const SESSION_TTL = 30 * 24 * 60 * 60

/*  the bucket of failed authentication attempts on a guessable token, refilled by one every
    6 seconds, globally (as all tunnel requests come from a loopback address), so guessing
    is limited to a burst of 20 and then 10 attempts per minute, while valid tickets and an
    unguessable token are never throttled (so bogus attempts cannot lock them out)  */
const ATTEMPTS_MAX    = 20
const ATTEMPTS_REFILL = 6 * 1000

/*  the verdict of an authentication check: the owner, a share session (its share), or a failure  */
export type AuthVerdict = "valid" | "invalid" | "throttled" | Share

/*  the digest of a secret, for comparing it in constant time  */
const digest = (data: string): Buffer =>
    crypto.createHash("sha256").update(data).digest()

/*  the authentication of the requests to a service with a token: the token as bearer token
    (of the CLI and the bridge) and, on "/api" only, the session cookie of a browser, which it
    obtains by redeeming a ticket of a rich client URL (reusable while valid) or the token,
    or the share cookie of a share, obtained by redeeming the ticket of the share  */
export class ServiceAuth {
    private tokenDigest:  Buffer
    private bearerDigest: Buffer
    private sessionKey:   Buffer
    private cookie:       string
    private tickets  = new Map<string, number>()
    private attempts = ATTEMPTS_MAX
    private refilled = Date.now()

    /*  create the authentication for the token of the service on a port (guessable if given,
        unlike a generated one), where the session cookie is named after the port (as cookies are
        shared across the ports of a host) and marked as secure if the browser reached the service
        through HTTPS (directly with TLS, or through the tunnel of the current tunnel host)  */
    constructor (token: string, private guessable: boolean, port: number, private tls: boolean,
        private tunnelHost: () => string | null, private shares: ServiceShares | null = null) {
        this.tokenDigest  = digest(token)
        this.bearerDigest = digest(`Bearer ${token}`)
        this.sessionKey   = crypto.createHmac("sha256", token).update("sketchbook-session").digest()
        this.cookie       = `sketchbook-${port}`
    }

    /*  sign the data of a session with a key derived from the token, so sessions need no
        state and survive restarts of the service (while its token stays the same)  */
    private sign (data: string): Buffer {
        return crypto.createHmac("sha256", this.sessionKey).update(data).digest()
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

    /*  determine whether failed authentication attempts are left, after refilling the bucket
        (always for an unguessable token)  */
    private available (): boolean {
        if (!this.guessable)
            return true
        const now = Date.now()
        if (this.attempts >= ATTEMPTS_MAX)
            this.refilled = now
        else {
            const refill = Math.floor((now - this.refilled) / ATTEMPTS_REFILL)
            this.attempts = Math.min(this.attempts + refill, ATTEMPTS_MAX)
            this.refilled += refill * ATTEMPTS_REFILL
        }
        return this.attempts > 0
    }

    /*  consume a failed authentication attempt, warning once the bucket is empty  */
    private failed (): void {
        if (this.guessable && --this.attempts === 0)
            log.write("warning", "service: auth: too many failed authentications, throttling")
    }

    /*  check whether a request carries the token as bearer token  */
    private bearer (request: Hapi.Request): boolean {
        const auth = (request.headers.authorization as string | undefined) ?? ""
        return crypto.timingSafeEqual(digest(auth), this.bearerDigest)
    }

    /*  determine the signed data of a cookie of a request (null if absent, invalid, or expired),
        sent by a page of the service itself (as "SameSite" ignores the port and WebSockets are
        not subject to CORS), where the page of the tunnel host is accepted, too (as the tunnel
        replaces the "Host" header), and where the data of a share cookie is signed with the prefix
        "share:" (so it never passes as the data of a session cookie)  */
    private cookieData (request: Hapi.Request, name: string, prefix: string): string | null {
        const site   = request.headers["sec-fetch-site"] as string | undefined
        const origin = request.headers.origin as string | undefined
        const host   = origin !== undefined ? URL.parse(origin)?.host : undefined
        if ((site !== undefined && site !== "same-origin")
            || (origin !== undefined && host !== request.headers.host && host !== this.tunnelHost()))
            return null
        const cookie = ((request.headers.cookie as string | undefined) ?? "").split(/;\s*/)
            .find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1)
        const match  = /^(\d+\.[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(cookie ?? "")
        if (match === null || Number(match[1].split(".")[0]) * 1000 <= Date.now())
            return null
        const mac      = Buffer.from(match[2], "base64url")
        const expected = this.sign(prefix + match[1])
        return mac.length === expected.length && crypto.timingSafeEqual(mac, expected) ? match[1] : null
    }

    /*  check whether a request carries a valid session cookie (of the owner)  */
    private session (request: Hapi.Request): boolean {
        return this.cookieData(request, this.cookie, "") !== null
    }

    /*  determine the still valid share of the share cookie of a request (null if none)  */
    private shared (request: Hapi.Request): Share | null {
        const data = this.cookieData(request, `${this.cookie}-share`, "share:")
        return data !== null && this.shares !== null ? this.shares.lookup(data.replace(/^\d+\./, "")) : null
    }

    /*  create a cookie of signed data, valid for a number of seconds, and secure if the browser
        reached the service through HTTPS (also through a TLS-terminating reverse proxy), where its
        omitted "Path" defaults to the "/api" below any path prefix of a reverse proxy  */
    private cookieOf (request: Hapi.Request, name: string, prefix: string, data: string, ttl: number): string {
        const origin = request.headers.origin as string | undefined
        const host   = origin !== undefined ? URL.parse(origin)?.host : request.headers.host
        const secure = this.tls || (host !== undefined && host === this.tunnelHost())
            || origin?.startsWith("https:") === true
        return `${name}=${data}.${this.sign(prefix + data).toString("base64url")}; ` +
            `Max-Age=${ttl}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`
    }

    /*  check whether a request is authenticated (by the session cookie of the owner or the share
        cookie of a share, both on "/api" only and not guessable, or else by a bearer
        token, which is throttled on failures if guessable), determining the share of a share session  */
    check (request: Hapi.Request): AuthVerdict {
        if (request.path.startsWith("/api/")) {
            if (this.session(request))
                return "valid"
            const share = this.shared(request)
            if (share !== null)
                return share
        }
        if (request.headers.authorization === undefined)
            return "invalid"
        else if (!this.available())
            return "throttled"
        else if (this.bearer(request))
            return "valid"
        this.failed()
        return "invalid"
    }

    /*  register the endpoints "/api/login" (redeeming a ticket or the token, throttled on failures
        only if no valid ticket, for a session cookie, or renewing a still valid one, so a session in
        use never expires, or redeeming the ticket of a share for a share cookie, valid while the
        share, unless the owner already has a session, which takes precedence) and "/api/ticket"
        (minting a ticket for the QR-Codes)  */
    register (server: Hapi.Server): void {
        server.route({
            method:  "POST",
            path:    "/api/login",
            options: { payload: { parse: true, allow: "application/json" } },
            handler: (request, h) => {
                const body    = (request.payload ?? {}) as { ticket?: unknown }
                const ticket  = typeof body.ticket === "string" ? body.ticket : ""
                const expires = this.tickets.get(ticket)
                if (!this.session(request)) {
                    const share = ticket.startsWith("S-") && this.shares !== null ? this.shares.lookup(ticket) : null
                    if (share !== null) {
                        log.write("info", `service: share ${shareTag(share.id)} ("${share.label}"): redeemed (${share.mode})`)
                        const until = Math.floor(Math.min(share.expires, Date.now() + SESSION_TTL * 1000) / 1000)
                        return h.response().code(204).header("Set-Cookie", this.cookieOf(request,
                            `${this.cookie}-share`, "share:", `${until}.${share.id}`, until - Math.floor(Date.now() / 1000)))
                    }
                    const valid = expires !== undefined && expires > Date.now()
                    if (!valid && ticket !== "" && !this.available())
                        return h.response({ error: "too many failed authentications" }).code(429)
                            .header("Retry-After", String(ATTEMPTS_REFILL / 1000))
                    if (!(valid || crypto.timingSafeEqual(digest(ticket), this.tokenDigest))) {
                        if (ticket !== "")
                            this.failed()
                        return h.response({ error: "invalid or expired ticket" }).code(401)
                    }
                }
                const data = `${Math.floor(Date.now() / 1000) + SESSION_TTL}.${crypto.randomBytes(16).toString("base64url")}`
                return h.response().code(204).header("Set-Cookie", this.cookieOf(request, this.cookie, "", data, SESSION_TTL))
            }
        })
        server.route({
            method:  "POST",
            path:    "/api/ticket",
            handler: () => ({ ticket: this.ticket() })
        })
    }
}

