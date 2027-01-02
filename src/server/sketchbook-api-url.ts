/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { SHELF_KEYWORDS, SHELF_ID,
    DEFAULT_BOOK }                 from "../common/sketchbook-common.js"

/*  the reference to a book, one of its pages, or the attachment of a page on a shelf (an
    explicit shelf id, or, before its resolution relative to the caller, a shelf keyword)  */
export interface SketchbookRef {
    shelf:       string
    book:        string
    page?:       number
    alias?:      string
    attachment?: boolean
}

/*  the syntax of book names and page aliases  */
export const NAME = /^[a-z][a-z0-9_-]{0,63}$/

/*  check whether a text is a shelf keyword or an explicit shelf id  */
export const isShelf = (shelf: unknown): shelf is string =>
    typeof shelf === "string" && (SHELF_KEYWORDS.includes(shelf) || SHELF_ID.test(shelf))

/*  parse a page designation: an all-digit one is a page number, otherwise an alias,
    each optionally followed by "@" for the attachment of the page  */
export const parsePage = (text: string): Pick<SketchbookRef, "page" | "alias" | "attachment"> => {
    if (text === "@")
        throw new Error("invalid page \"@\"")
    const name       = text.replace(/@$/, "")
    const attachment = name !== text ? { attachment: true } : {}
    if (/^\d+$/.test(name)) {
        const page = Number(name)
        if (page < 1 || !Number.isSafeInteger(page))
            throw new Error(`invalid page number "${name}"`)
        return { page, ...attachment }
    }
    if (!NAME.test(name))
        throw new Error(`invalid page alias "${name}"`)
    return { alias: name, ...attachment }
}

/*  reject the reference of an attachment for an operation not supporting it  */
export const noAttachment = (ref: SketchbookRef, operation: string): SketchbookRef => {
    if (ref.attachment)
        throw new Error(`attachment URI not supported by ${operation}`)
    return ref
}

/*  parse a sketchbook URI "sk:[//<shelf>][/<book>][#<page>[@]|#<alias>[@]]", also in its
    unambiguous short forms (with an optional "sk:" prefix): "//<shelf>[/<book>]", "/<book>",
    "<shelf>/<book>", and "<book>" (or an explicit shelf id), each with an optional fragment,
    where the shelf is left unresolved, and the page is only set if given (as the caller falls
    back to the book or its first page)  */
export const parseSketchbookUri = (url: string, defaultShelf: string): SketchbookRef => {
    const m = url.trim().match(/^(?:sk:)?(?:\/\/([^/#:]*)(?:\/([^/#:]*))?|\/([^/#:]*)|([^/#:]+)\/([^/#:]*)|([^/#:]*))(?:#(.*))?$/i)
    if (m === null)
        throw new Error(`invalid sketchbook URI "${url}"`)

    /*  a single segment is a book, unless it can only be an explicit shelf id  */
    const id    = m[6] !== undefined && !NAME.test(m[6]) && SHELF_ID.test(m[6])
    const shelf = (id ? m[6] : m[1] ?? m[4]) || defaultShelf
    const book  = (id ? "" : m[2] ?? m[3] ?? m[5] ?? m[6]) || DEFAULT_BOOK
    if (!isShelf(shelf))
        throw new Error(`invalid sketchbook shelf "${shelf}"`)
    if (!NAME.test(book))
        throw new Error(`invalid sketchbook book name "${book}"`)
    return { shelf, book, ...(m[7] ? parsePage(m[7]) : {}) }
}

/*  format the canonical sketchbook URI "sk://<shelf>/<book>[#<page>[@]|#<alias>[@]]" of a reference  */
export const formatSketchbookUri = (ref: SketchbookRef): string =>
    `sk://${ref.shelf}/${ref.book}` +
    (ref.page !== undefined ? `#${ref.page}` : ref.alias !== undefined ? `#${ref.alias}` : "") +
    (ref.attachment && (ref.page !== undefined || ref.alias !== undefined) ? "@" : "")

