/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { EMBEDDED } from "./sketchbook-api"

/*  the messages between an embedded rich client (query parameter "embed") and its embedding
    page, all tagged with "sketchbook: 1": the events of the client ("ready", "dirty", "saved",
    and "error"), and the requests of the page ("flush"), each answered by a reply ("flushed")  */
export type EmbedMessage = { sketchbook: 1, type: string, [ field: string ]: unknown }

/*  whether the client is embedded into another page  */
const embedded = EMBEDDED && window.parent !== window

/*  notify the embedding page of an event, which carries no content of the book (and hence
    may go to any origin, as the client does not know the one of the embedding page)  */
export const notify = (type: string, data: Record<string, unknown> = {}): void => {
    if (embedded)
        window.parent.postMessage({ ...data, sketchbook: 1, type } satisfies EmbedMessage, "*")
}

/*  handle the requests of the embedding page (of the parent window only), answering each with
    the reply of the handler to the origin of the request, and return the unsubscription  */
export const onRequest = (handler: (request: EmbedMessage) => Promise<Record<string, unknown>>): (() => void) => {
    if (!embedded)
        return () => {}
    const listener = (ev: MessageEvent): void => {
        const request = ev.data as Partial<EmbedMessage> | null
        if (ev.source !== window.parent || request?.sketchbook !== 1 || typeof request.type !== "string")
            return
        handler(request as EmbedMessage).then((reply) => {
            window.parent.postMessage({ ...reply, sketchbook: 1 }, ev.origin)
        }).catch(() => {
            /*  the handler answers its failures itself  */
        })
    }
    window.addEventListener("message", listener)
    return () => { window.removeEventListener("message", listener) }
}

