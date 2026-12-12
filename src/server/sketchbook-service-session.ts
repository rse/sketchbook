/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                 from "node:crypto"
import * as path                   from "node:path"

import type Hapi                   from "@hapi/hapi"

import { SketchBookError }         from "./sketchbook-api-store.js"
import type { SketchbookRef }      from "./sketchbook-api-url.js"

/*  the syntax of session ids, and the fixed session of requests without one  */
export const SESSION        = /^[a-z0-9]{16}$/
export const REMOTE_SESSION = "remote"

/*  the determination of the session of a request (optionally given explicitly)
    and the project directory bound to the session (if any)  */
export type SessionOf = (request: Hapi.Request, given?: unknown) => { session: string, project?: string }

/*  create the determination of the session of a request (default: "remote"), where the
    project directory of a session is taken from header "Sketchbook-Project" only on
    trusted requests (local ones to a token-less service without a pinned project directory)  */
export const sessionResolver = (trusted: (request: Hapi.Request) => boolean): SessionOf => {
    const projects = new Map<string, string>()
    return (request, given) => {
        const session = given ?? request.headers["sketchbook-session"] ?? REMOTE_SESSION
        if (typeof session !== "string" || (session !== REMOTE_SESSION && !SESSION.test(session)))
            throw new SketchBookError("invalid", "invalid session")
        const project = request.headers["sketchbook-project"]
        if (typeof project === "string" && path.isAbsolute(project) && trusted(request))
            projects.set(session, project)
        return { session, project: projects.get(session) }
    }
}

/*  generate a random session id  */
export const sessionId = (): string => {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    return Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("")
}

/*  build the rich client URL of a book below the base URL of the service  */
export const clientUrl = (base: string, ref: SketchbookRef, token?: string): string => {
    const params = new URLSearchParams({ book: ref.book, scope: ref.scope })
    if (ref.page !== undefined)
        params.set("page", String(ref.page))
    if (ref.alias !== undefined)
        params.set("alias", ref.alias)
    if (ref.session !== undefined)
        params.set("session", ref.session)
    if (token !== undefined)
        params.set("token", token)
    return `${base.replace(/\/*$/, "/")}#${params.toString()}`
}

