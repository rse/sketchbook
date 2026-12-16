/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                       from "node:crypto"

import type Hapi                         from "@hapi/hapi"

import { log }                           from "./sketchbook-util-log.js"

/*  the validity of a ticket in milliseconds  */
const TICKET_TTL = 10 * 60 * 1000

/*  the validity of a session in seconds  */
const SESSION_TTL = 30 * 24 * 60 * 60

/*  the bucket of failed authentication attempts (by token or ticket), refilled by one every
    6 seconds, globally (as all tunnel requests come from a loopback address), so guessing
    is limited to a burst of 20 and then 10 attempts per minute  */
const ATTEMPTS_MAX    = 20
const ATTEMPTS_REFILL = 6 * 1000

/*  the verdict of an authentication check  */
export type AuthVerdict = "valid" | "invalid" | "throttled"

/*  the digest of a secret, for comparing it in constant time  */
const digest = (data: string): Buffer =>
    crypto.createHash("sha256").update(data).digest()

/*  the authentication of the requests to a service with a token: the token as bearer token
    (of the CLI and the bridge) and, on "/api" only, the session cookie of a browser, which it
    obtains by redeeming a ticket of a rich client URL (reusable while valid) or the token  */
export class ServiceAuth {
    private tokenDigest:  Buffer
    private bearerDigest: Buffer
    private sessionKey:   Buffer
    private cookie:       string
    private tickets  = new Map<string, number>()
    private attempts = ATTEMPTS_MAX
    private refilled = Date.now()

    /*  create the authentication for the token of the service on a port, where the session
        cookie is named after the port (as cookies are shared across the ports of a host)
        and marked as secure if the browser reached the service through HTTPS (directly with
        TLS, or through the tunnel of the current tunnel host)  */
    constructor (token: string, port: number, private tls: boolean, private tunnelHost: () => string | null) {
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

    /*  determine whether failed authentication attempts are left, after refilling the bucket  */
    private available (): boolean {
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
        if (--this.attempts === 0)
            log.write("warning", "service: auth: too many failed authentications, throttling")
    }

    /*  check whether a request carries the token as bearer token  */
    private bearer (request: Hapi.Request): boolean {
        const auth = (request.headers.authorization as string | undefined) ?? ""
        return crypto.timingSafeEqual(digest(auth), this.bearerDigest)
    }

    /*  check whether a request carries a valid session cookie, sent by a page of the service
        itself (as "SameSite" ignores the port and WebSockets are not subject to CORS), where
        the page of the tunnel host is accepted, too (as the tunnel replaces the "Host" header)  */
    private session (request: Hapi.Request): boolean {
        const site   = request.headers["sec-fetch-site"] as string | undefined
        const origin = request.headers.origin as string | undefined
        const host   = origin !== undefined ? URL.parse(origin)?.host : undefined
        if ((site !== undefined && site !== "same-origin")
            || (origin !== undefined && host !== request.headers.host && host !== this.tunnelHost()))
            return false
        const cookie = ((request.headers.cookie as string | undefined) ?? "").split(/;\s*/)
            .find((pair) => pair.startsWith(`${this.cookie}=`))?.slice(this.cookie.length + 1)
        const match  = /^(\d+\.[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(cookie ?? "")
        if (match === null || Number(match[1].split(".")[0]) * 1000 <= Date.now())
            return false
        const mac      = Buffer.from(match[2], "base64url")
        const expected = this.sign(match[1])
        return mac.length === expected.length && crypto.timingSafeEqual(mac, expected)
    }

    /*  check whether a request is authenticated (by the session cookie on "/api" only, which is
        not guessable, or else by a bearer token, which is throttled on failures)  */
    check (request: Hapi.Request): AuthVerdict {
        if (request.path.startsWith("/api/") && this.session(request))
            return "valid"
        else if (request.headers.authorization === undefined)
            return "invalid"
        else if (!this.available())
            return "throttled"
        else if (this.bearer(request))
            return "valid"
        this.failed()
        return "invalid"
    }

    /*  register the endpoints "/api/login" (redeeming a ticket or the token for a session cookie,
        or renewing a still valid one, so a session in use never expires) and "/api/ticket"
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
                    if (ticket !== "" && !this.available())
                        return h.response({ error: "too many failed authentications" }).code(429)
                            .header("Retry-After", String(ATTEMPTS_REFILL / 1000))
                    if (!((expires !== undefined && expires > Date.now())
                        || crypto.timingSafeEqual(digest(ticket), this.tokenDigest))) {
                        if (ticket !== "")
                            this.failed()
                        return h.response({ error: "invalid or expired ticket" }).code(401)
                    }
                }
                const data    = `${Math.floor(Date.now() / 1000) + SESSION_TTL}.${crypto.randomBytes(16).toString("base64url")}`
                const session = `${data}.${this.sign(data).toString("base64url")}`
                const origin  = request.headers.origin as string | undefined
                const host    = origin !== undefined ? URL.parse(origin)?.host : request.headers.host
                const secure  = this.tls || (host !== undefined && host === this.tunnelHost())
                return h.response().code(204).header("Set-Cookie", `${this.cookie}=${session}; Path=/; ` +
                    `Max-Age=${SESSION_TTL}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`)
            }
        })
        server.route({
            method:  "POST",
            path:    "/api/ticket",
            handler: () => ({ ticket: this.ticket() })
        })
    }
}

