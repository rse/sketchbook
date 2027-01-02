/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                 from "node:crypto"
import * as path                   from "node:path"

import type Hapi                   from "@hapi/hapi"

import { SESSION, REMOTE_SESSION,
    clientHash }                   from "../common/sketchbook-common.js"
import type { Share }              from "../common/sketchbook-common.js"
import { SketchBookError }         from "./sketchbook-api-store.js"
import type { SketchbookRef }      from "./sketchbook-api-url.js"

/*  the maximum number of sessions bound to a project directory (evicting the oldest ones)  */
const PROJECTS_MAX = 1000

/*  the determination of the session of a request and the project directory bound to the
    session (if any), relative to which the shelf keywords of the request are resolved  */
export type SessionOf = (request: Hapi.Request) => { session: string, project?: string | null }

/*  create the determination of the session of a request (default: "REMOTE"), where the
    project directory of a session (an empty one: explicitly none) is taken from header
    "Sketchbook-Project" only on trusted requests (local ones of the same user, to a
    service without a pinned project directory)  */
export const sessionResolver = (trusted: (request: Hapi.Request) => boolean): SessionOf => {
    const projects = new Map<string, string | null>()
    return (request) => {
        const session = request.headers["sketchbook-session"] ?? REMOTE_SESSION
        if (typeof session !== "string" || (session !== REMOTE_SESSION && !SESSION.test(session)))
            throw new SketchBookError("invalid", "invalid session")
        const project = request.headers["sketchbook-project"]
        if (typeof project === "string" && (project === "" || path.isAbsolute(project)) && trusted(request)) {
            projects.delete(session)
            projects.set(session, project !== "" ? project : null)
            if (projects.size > PROJECTS_MAX)
                projects.delete(projects.keys().next().value ?? "")
        }
        return { session, project: projects.get(session) }
    }
}

/*  the share of a request, as determined by the access guard (null for the owner)  */
export const shareOf = (request: Hapi.Request): Share | null =>
    (request.plugins as { sketchbook?: { share?: Share } }).sketchbook?.share ?? null

/*  generate a random session id of 8 upper-case letters and digits  */
export const sessionId = (): string => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    return Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("")
}

/*  build the rich client URL "#/<shelf>/<book>/<page-or-alias>[/<ticket>]" of a book
    (page) on a resolved shelf below the base URL of the service (default: its last selected
    page, as remembered by the rich client)  */
export const clientUrl = (base: string, ref: SketchbookRef, ticket?: string): string => {
    const page = ref.page !== undefined ? String(ref.page) : ref.alias ?? ""
    return base.replace(/\/*$/, "/") + clientHash(ref.shelf, ref.book, page, ticket)
}

