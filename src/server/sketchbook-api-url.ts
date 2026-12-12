/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { SHELF_KEYWORDS, SHELF_ID,
    DEFAULT_BOOK }                 from "../common/sketchbook-common.js"

/*  the reference to a book or one of its pages on a shelf (an explicit shelf id,
    or, before its resolution relative to the caller, a shelf keyword)  */
export interface SketchbookRef {
    shelf:  string
    book:   string
    page?:  number
    alias?: string
}

/*  the syntax of book names and page aliases  */
export const NAME = /^[a-z][a-z0-9_-]{0,63}$/

/*  check whether a text is a shelf keyword or an explicit shelf id  */
export const isShelf = (shelf: unknown): shelf is string =>
    typeof shelf === "string" && (SHELF_KEYWORDS.includes(shelf) || SHELF_ID.test(shelf))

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

/*  parse a sketchbook URL "sketchbook:[//<shelf>][/<book>][#<page>|#<alias>]", where the
    shelf is left unresolved, and the page is only set if given (as the caller falls back
    to the book or its first page)  */
export const parseSketchbookUrl = (url: string, defaultShelf: string): SketchbookRef => {
    const m = url.match(/^sketchbook:(?:\/\/([^/#]*))?(?:\/([^#]*))?(?:#(.*))?$/)
    if (m === null)
        throw new Error(`invalid sketchbook URL "${url}"`)
    const shelf = m[1] || defaultShelf
    const book  = m[2] || DEFAULT_BOOK
    if (!isShelf(shelf))
        throw new Error(`invalid sketchbook shelf "${shelf}"`)
    if (!NAME.test(book))
        throw new Error(`invalid sketchbook book name "${book}"`)
    return { shelf, book, ...(m[3] ? parsePage(m[3]) : {}) }
}

