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
import { parseSketchbookUrl,
    formatSketchbookUri }                from "./sketchbook-api-url.js"
import type { SketchbookRef }            from "./sketchbook-api-url.js"
import { clientUrl }                     from "./sketchbook-service-session.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { Version }                       from "./sketchbook-util-version.js"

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

/*  FIXME: the MCP tool "sketchbook_read" is disabled, as the agent instead reads the
    page PNG files directly, and is to be removed later  */
const SKETCHBOOK_READ_ENABLED = false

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
    const server = new McpServer({ name: "sketchbook", version: Version.current() })

    /*  resolve a sketchbook URI (default: the singleton book of the shelf "temp") into its
        canonical form and its reference, where a shelf keyword is resolved relative to the
        session and its project directory  */
    const resolve = async (uri: string | undefined): Promise<{ uri: string, ref: SketchbookRef }> => {
        const ref = parseSketchbookUrl(uri ?? "", DEFAULT_SHELF)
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
            "explicit shelf id and book name.",
        inputSchema: {
            uri: z.string().optional().describe("sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", where <shelf> is " +
                "\"temp\" (this session), \"project\" (this project), \"user\", or an explicit id \"T-<id>\" or \"P-<id>\" " +
                "(default: \"sk://temp/default\")")
        }
    }, async (args) => {
        try {
            const { uri, ref } = await resolve(args.uri)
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

    /*  FIXME: disabled (see SKETCHBOOK_READ_ENABLED), to be removed later  */
    if (SKETCHBOOK_READ_ENABLED) {
        server.registerTool("sketchbook_read", {
            title:       "SketchBook Read",
            description: "Read a page of a sketchbook: its rendering as an image and its scene as Excalidraw JSON.",
            inputSchema: {
                uri: z.string().describe("sketchbook URI \"sk:[//<shelf>][/<book>]#<page>|#<alias>\"")
            }
        }, async ({ uri }) => {
            try {
                const { ref } = await resolve(uri)
                const scene = (await sketchbook.read(ref, "excalidraw")).toString("utf8")
                return { content: [ await image(ref), { type: "text" as const, text: scene } ] }
            }
            catch (err: unknown) {
                return errorResult(err)
            }
        })
    }

    return server
}

/*  register the MCP endpoint "/mcp", serving the MCP tools statelessly over Streamable HTTP,
    with a fresh MCP server per request, within the session of the request (where invalid
    sessions are rejected)  */
export const registerMcp = (server: Hapi.Server, ctx: McpContext): void => {
    /*  handle an MCP request within its session, through a fresh transport and MCP server  */
    const handler = async (request: Hapi.Request, h: Hapi.ResponseToolkit, body?: unknown) => {
        let context: { session: string, project?: string }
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

    /*  route the MCP requests (POST with a JSON payload, GET and DELETE without one)  */
    server.route({
        method:  "POST",
        path:    "/mcp",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: (request, h) => handler(request, h, request.payload)
    })
    server.route({
        method:  [ "GET", "DELETE" ],
        path:    "/mcp",
        handler: (request, h) => handler(request, h)
    })
}

