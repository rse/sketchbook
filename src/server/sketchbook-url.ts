/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                 from "node:crypto"

import { SCOPES, DEFAULT_BOOK }    from "../common/sketchbook-common.js"
import type { Scope }              from "../common/sketchbook-common.js"

/*  the reference to a book or one of its pages, where the session and the
    project directory are set by the caller, never parsed from a URL  */
export interface SketchbookRef {
    scope:    Scope
    book:     string
    page?:    number
    alias?:   string
    session?: string
    project?: string
}

/*  the syntax of book names and page aliases  */
export const NAME = /^[a-z][a-z0-9_-]{0,63}$/

/*  the syntax of session ids, and the fixed session of requests without one  */
export const SESSION        = /^[a-z0-9]{16}$/
export const REMOTE_SESSION = "remote"

/*  generate a random session id  */
export const sessionId = (): string => {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    return Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("")
}

/*  parse a page designation: an all-digit one is a page number, otherwise an alias  */
export const parsePage = (text: string): Pick<SketchbookRef, "page" | "alias"> => {
    if (/^\d+$/.test(text)) {
        const page = Number(text)
        if (page < 1 || !Number.isSafeInteger(page))
            throw new Error(`invalid page number "${text}"`)
        return { page }
    }
    if (!NAME.test(text))
        throw new Error(`invalid page alias "${text}"`)
    return { alias: text }
}

/*  parse a sketchbook URL "sketchbook:[//<scope>][/<book>][#<page>|#<alias>]"  */
export const parseSketchbookUrl = (url: string, defaultScope: Scope): SketchbookRef => {
    const m = url.match(/^sketchbook:(?:\/\/([^/#]*))?(?:\/([^#]*))?(?:#(.*))?$/)
    if (m === null)
        throw new Error(`invalid sketchbook URL "${url}"`)
    const scope = m[1] || defaultScope
    const book  = m[2] || DEFAULT_BOOK
    if (!SCOPES.includes(scope))
        throw new Error(`invalid sketchbook scope "${scope}"`)
    if (!NAME.test(book))
        throw new Error(`invalid sketchbook book name "${book}"`)
    return { scope: scope as Scope, book, ...(m[3] ? parsePage(m[3]) : {}) }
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

