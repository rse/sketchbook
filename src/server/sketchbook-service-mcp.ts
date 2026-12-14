/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as path                         from "node:path"

import type Hapi                         from "@hapi/hapi"
import { McpServer }                     from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { z }                             from "zod"

import { DEFAULT_SHELF }                 from "../common/sketchbook-common.js"
import type { SketchBook }               from "./sketchbook-api.js"
import { parseSketchbookUri,
    formatSketchbookUri, noAttachment }  from "./sketchbook-api-url.js"
import type { SketchbookRef }            from "./sketchbook-api-url.js"
import { MEDIA_TYPE }                    from "./sketchbook-service-rest.js"
import { clientUrl }                     from "./sketchbook-service-session.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"

/*  the context of the MCP endpoint: the shared SketchBook instance, the session determination,
    the base URL of the rich client for a request, the tunnel base URL of the rich client
    (while established), and the minting of a ticket of the rich client URLs (with a token)  */
export interface McpContext {
    sketchbook: SketchBook
    sessionOf:  SessionOf
    baseUrl:    (request: Hapi.Request) => string
    tunnelUrl:  () => string | null
    ticket:     () => string | undefined
}

/*  render an error into a tool error result  */
const errorResult = (err: unknown) => ({
    isError: true as const,
    content: [ { type: "text" as const, text: `ERROR: ${errorMessage(err)}` } ]
})

/*  build a fresh MCP server providing the SketchBook functionality as "sketchbook_<cmd>"
    MCP tools (served by "sketchbook service start") on the shared SketchBook instance, resolving
    the shelf keywords relative to the session, where the rich client of a book is linked
    below the base URL of the client, and additionally below its tunnel base URL, if any
    and different (both carrying a fresh ticket of the service, if it has a token)  */
const buildMcpServer = (sketchbook: SketchBook, session: string, project: string | undefined,
    client: { url: string, tunnel: string | null, ticket: () => string | undefined }): McpServer => {
    const server = new McpServer({ name: "sketchbook", version: sketchbook.version() })

    /*  resolve a sketchbook URI (default: the singleton book of the shelf "temp") into its
        canonical form and its reference, where a shelf keyword is resolved relative to the
        session and its project directory, and the attachment of a page only is permitted
        for the tools supporting it  */
    const resolve = async (uri: string | undefined, tool: string, attachment = false): Promise<{ uri: string, ref: SketchbookRef }> => {
        const ref = parseSketchbookUri(uri ?? "", DEFAULT_SHELF)
        if (!attachment)
            noAttachment(ref, tool)
        return { uri: formatSketchbookUri(ref), ref: { ...ref, shelf: await sketchbook.shelf(ref.shelf, { session, project }) } }
    }

    /*  render a page rendering into an image content  */
    const image = async (ref: SketchbookRef) => ({
        type:     "image" as const,
        data:     (await sketchbook.read(ref, "png")).toString("base64"),
        mimeType: "image/png"
    })

    /*  provide the tool to open a sketchbook  */
    server.registerTool("sketchbook_open", {
        title:       "SketchBook Open",
        description: "Open a sketchbook (creating it with an empty first page if it is missing) " +
            "and return its canonical sketchbook URI, its rich client URL (plus its external tunnel " +
            "URL, if any), the absolute path of its \"index.json\" (pages with hashes), and its " +
            "explicit shelf id and book name. Clients without access to this local path " +
            "(e.g., remote ones) read the pages with \"sketchbook_read\" instead.",
        inputSchema: {
            uri: z.string().optional().describe("sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", where <shelf> is " +
                "\"temp\" (this session), \"project\" (this project), \"user\", or an explicit id \"T-<id>\" or \"P-<id>\" " +
                "(default: \"sk://temp/default\")")
        }
    }, async (args) => {
        try {
            const { uri, ref } = await resolve(args.uri, "sketchbook_open")
            const book   = await sketchbook.open(ref)
            const target = { ...ref, page: undefined, alias: undefined }
            const ticket = client.ticket()
            const tunnel = client.tunnel !== null && client.tunnel !== client.url ?
                { tunnel: clientUrl(client.tunnel, target, ticket) } : {}
            const info = {
                uri,
                url:   clientUrl(client.url, target, ticket),
                ...tunnel,
                index: path.join(book.dir, "index.json"),
                shelf: ref.shelf,
                book:  ref.book
            }
            return { content: [ { type: "text" as const, text: JSON.stringify(info, null, 4) } ] }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    /*  provide the tool to read a page (or, without a page or alias, all pages) of a sketchbook,
        for clients without access to the page PNG files (e.g., remote ones)  */
    server.registerTool("sketchbook_read", {
        title:       "SketchBook Read",
        description: "Read a page of a sketchbook: its rendering as a PNG image, optionally plus its " +
            "scene as Excalidraw JSON. Without a page, read all pages of the sketchbook: its " +
            "\"index.json\" (pages with hashes), followed by each page's URI and rendering " +
            "(plus optional scene). Use it whenever the paths returned by \"sketchbook_open\" " +
            "are not accessible (e.g., for remote clients).",
        inputSchema: {
            uri: z.string().optional().describe("sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\" " +
                "(default: \"sk://temp/default\")"),
            scene: z.boolean().optional().describe("whether to additionally return the scene of every read " +
                "page as Excalidraw JSON (default: false)")
        }
    }, async (args) => {
        try {
            const { ref } = await resolve(args.uri, "sketchbook_read")

            /*  read a single page as its rendering and its optional scene  */
            const page = async (target: SketchbookRef) => [
                await image(target),
                ...(args.scene ? [ { type: "text" as const,
                    text: (await sketchbook.read(target, "excalidraw")).toString("utf8") } ] : [])
            ]
            if (ref.page !== undefined || ref.alias !== undefined)
                return { content: await page(ref) }

            /*  read all pages of the book, each preceded by its URI  */
            const index = (await sketchbook.index(ref)).toString("utf8")
            const content: Awaited<ReturnType<typeof page>> = [ { type: "text" as const, text: index } ]
            for (const p of await sketchbook.pages(ref)) {
                const target = { ...ref, page: p.page, alias: undefined }
                content.push({ type: "text" as const, text: `page: ${formatSketchbookUri(target)}` })
                content.push(...await page(target))
            }
            return { content }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    /*  provide the tool to export a page as PNG, SVG, or PDF, or (without a page or alias) all
        pages of a sketchbook as one PDF, as an embedded resource, where only the stdio bridge
        "sketchbook mcp" writes it into the local file of "output" (and hence strips it)  */
    server.registerTool("sketchbook_export", {
        title:       "SketchBook Export",
        description: "Export a page of a sketchbook as PNG, SVG, or PDF, or, without a page, all pages " +
            "of the sketchbook as one PDF, or, with \"@\" after the page, the attachment of the page " +
            "(in its own format, PNG or SVG). With \"output\", write the export into this local file and " +
            "return the canonical sketchbook URI and the absolute path of the file, else return the export " +
            "as an embedded resource (SVG as text, PNG and PDF as Base64 blob).",
        inputSchema: {
            uri: z.string().describe("sketchbook URI \"sk:[//<shelf>][/<book>][#<page>[@]|#<alias>[@]]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>[@]\", " +
                "where a page is required for PNG and SVG"),
            format: z.enum([ "png", "svg", "pdf" ]).optional().describe("export format (default: \"pdf\")"),
            output: z.string().optional().describe("path of the local file to write the export into, " +
                "relative to the working directory of the agent tool (default: return the export)")
        }
    }, async (args) => {
        try {
            if (args.output !== undefined)
                throw new Error("exporting into a local file requires the stdio bridge \"sketchbook mcp\"")
            const { uri, ref } = await resolve(args.uri, "sketchbook_export", true)
            let format = args.format ?? "pdf"
            if (ref.page === undefined && ref.alias === undefined && format !== "pdf")
                throw new Error(`export format "${format}" requires a page in the URI`)
            let data: Buffer
            if (ref.attachment)
                ({ data, format } = await sketchbook.readAttachment(ref))
            else
                data = await sketchbook.read(ref, format)
            const resource = format === "svg" ?
                { uri, mimeType: MEDIA_TYPE[format], text: data.toString("utf8") } :
                { uri, mimeType: MEDIA_TYPE[format], blob: data.toString("base64") }
            return { content: [ { type: "resource" as const, resource } ] }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    /*  provide the tool to import an SVG or PNG image into a page, replacing its content, where
        only the stdio bridge "sketchbook mcp" reads the local file of "input" (and hence strips it)  */
    server.registerTool("sketchbook_import", {
        title:       "SketchBook Import",
        description: "Import an SVG or PNG image into a page of a sketchbook, replacing its content " +
            "(an SVG converted into native Excalidraw shapes), or, with \"@\" after the page, into the " +
            "attachment of the page (whose preview then becomes the sole content of the page), where " +
            "the image is either read from the local file \"input\", or given as \"data\" (SVG as text, " +
            "PNG as Base64) plus \"format\". The replacement is irreversible, so use it only on an " +
            "explicit request.",
        inputSchema: {
            uri: z.string().describe("sketchbook URI \"sk:[//<shelf>][/<book>]#<page>[@]|#<alias>[@]\", " +
                "or a short form \"<book>#<page>[@]\", \"<shelf>/<book>#<page>[@]\", or \"#<page>[@]\", " +
                "where the page is required and its content is replaced"),
            input: z.string().optional().describe("path of the local SVG or PNG file to import " +
                "(\"*.svg\" or \"*.png\"), relative to the working directory of the agent tool"),
            data: z.string().optional().describe("image to import, instead of \"input\": " +
                "SVG as text, or PNG as Base64"),
            format: z.enum([ "svg", "png" ]).optional().describe("format of \"data\"")
        }
    }, async (args) => {
        try {
            if (args.input !== undefined)
                throw new Error("importing from a local file requires the stdio bridge \"sketchbook mcp\"")
            if (args.data === undefined || args.format === undefined)
                throw new Error("import requires either \"input\", or \"data\" plus \"format\"")
            const { uri, ref } = await resolve(args.uri, "sketchbook_import", true)
            if (ref.page === undefined && ref.alias === undefined)
                throw new Error("import requires a page in the URI")
            const data = Buffer.from(args.data, args.format === "svg" ? "utf8" : "base64")
            await sketchbook.import(ref, data, args.format)
            return { content: [ { type: "text" as const, text: `imported: ${uri}` } ] }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    /*  provide the tool to remove a page or (without a page or alias) an entire sketchbook  */
    server.registerTool("sketchbook_remove", {
        title:       "SketchBook Remove",
        description: "Remove a page of a sketchbook (renumbering the pages after it), where the only " +
            "page of a sketchbook cannot be removed, or, without a page, remove the entire sketchbook " +
            "with all its pages. The removal is irreversible, so use it only on an explicit request.",
        inputSchema: {
            uri: z.string().describe("sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\"")
        }
    }, async (args) => {
        try {
            const { uri, ref } = await resolve(args.uri, "sketchbook_remove")
            await sketchbook.remove(ref)
            return { content: [ { type: "text" as const, text: `removed: ${uri}` } ] }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    return server
}

/*  register the MCP endpoint "/mcp", serving the MCP tools statelessly over Streamable HTTP,
    with a fresh MCP server per request, within the session of the request (where invalid
    sessions are rejected)  */
export const registerMcp = (server: Hapi.Server, ctx: McpContext): void => {
    /*  handle an MCP request within its session, through a fresh transport and MCP server  */
    const handler = async (request: Hapi.Request, h: Hapi.ResponseToolkit, body?: unknown) => {
        let context: ReturnType<SessionOf>
        try {
            context = ctx.sessionOf(request)
        }
        catch (err: unknown) {
            return h.response({ error: errorMessage(err) }).code(400)
        }
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
        const mcp       = buildMcpServer(ctx.sketchbook, context.session, context.project,
            { url: ctx.baseUrl(request), tunnel: ctx.tunnelUrl(), ticket: ctx.ticket })

        /*  release the transport and the MCP server with the connection (errors are irrelevant, as it is gone)  */
        request.raw.res.on("close", () => {
            transport.close().catch(() => {})
            mcp.close().catch(() => {})
        })
        try {
            await mcp.connect(transport)
            await transport.handleRequest(request.raw.req, request.raw.res, body)
        }
        catch (err: unknown) {
            log.write("error", `service: mcp: ${errorMessage(err)}`)
            if (!request.raw.res.headersSent)
                request.raw.res.statusCode = 500
            if (!request.raw.res.writableEnded)
                request.raw.res.end()
        }
        return h.abandon
    }

    /*  route the MCP requests (POST with a JSON payload, large enough for the Base64 data
        of an image import, GET and DELETE without one)  */
    server.route({
        method:  "POST",
        path:    "/mcp",
        options: { payload: { parse: true, allow: "application/json", maxBytes: 70 * 1024 * 1024 } },
        handler: (request, h) => handler(request, h, request.payload)
    })
    server.route({
        method:  [ "GET", "DELETE" ],
        path:    "/mcp",
        handler: (request, h) => handler(request, h)
    })
}

