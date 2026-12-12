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
import { parseSketchbookUrl }            from "./sketchbook-api-url.js"
import type { SketchbookRef }            from "./sketchbook-api-url.js"
import { clientUrl }                     from "./sketchbook-service-session.js"
import type { SessionOf }                from "./sketchbook-service-session.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { Version }                       from "./sketchbook-util-version.js"

/*  the context of the MCP endpoint: the shared SketchBook instance, the session
    determination, the base URL of the rich client for a request, and the token of the service  */
export interface McpContext {
    sketchbook: SketchBook
    sessionOf:  SessionOf
    baseUrl:    (request: Hapi.Request) => string
    token?:     string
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
    the shelf keywords relative to the session, where the rich client of a book is
    linked below the base URL of the client (carrying the token of the service, if any)  */
const buildMcpServer = (sketchbook: SketchBook, session: string, project: string | undefined,
    client: { url: string, token?: string }): McpServer => {
    const server = new McpServer({ name: "sketchbook", version: Version.current() })

    /*  resolve a sketchbook URL (default: the singleton book of the shelf "temp"), where a shelf
        keyword is resolved relative to the session and its project directory  */
    const resolve = async (url: string | undefined): Promise<SketchbookRef> => {
        const ref = parseSketchbookUrl(url ?? "sk:", DEFAULT_SHELF)
        return { ...ref, shelf: await sketchbook.shelf(ref.shelf, { session, project }) }
    }

    /*  render a page rendering into an image content  */
    const image = async (ref: SketchbookRef) => ({
        type:     "image" as const,
        data:     (await sketchbook.read(ref, "png")).toString("base64"),
        mimeType: "image/png"
    })

    /*  provide the tool to open a sketchbook (optionally with the renderings of all its pages)  */
    server.registerTool("sketchbook_open", {
        title:       "SketchBook Open",
        description: "Open a sketchbook (creating it with an empty first page if it is missing) " +
            "and return its rich client URL and the absolute paths of its \"index.json\" (pages with hashes) " +
            "and of all its page PNG files, optionally plus the rendering of every page as an image.",
        inputSchema: {
            url: z.string().optional().describe("sketchbook URL \"sk:[//<shelf>][/<book>]\", where <shelf> is " +
                "\"temp\" (this session), \"project\" (this project), \"user\", or an explicit id \"T-<id>\" or \"P-<id>\" " +
                "(default: \"sk:\", i.e., book \"default\" of shelf \"temp\")"),
            images: z.boolean().optional().describe("whether to additionally return the rendering of every page " +
                "as an image, for clients without access to the page PNG files, e.g., remote ones (default: false)")
        }
    }, async ({ url, images }) => {
        try {
            const ref  = await resolve(url)
            const book = await sketchbook.open(ref)
            const info = {
                url:   clientUrl(client.url, { ...ref, page: undefined, alias: undefined }, client.token),
                index: path.join(book.dir, "index.json"),
                pages: book.pages.map((p) => p.png)
            }
            const text = { type: "text" as const, text: JSON.stringify(info, null, 4) }
            if (!images)
                return { content: [ text ] }
            const renderings = await Promise.all(book.pages.map((p) => image({ ...ref, page: p.page, alias: undefined })))
            return { content: [ text, ...renderings ] }
        }
        catch (err: unknown) {
            return errorResult(err)
        }
    })

    /*  provide the tool to list the pages of a sketchbook  */
    server.registerTool("sketchbook_list", {
        title:       "SketchBook List",
        description: "List the pages of a sketchbook as their positions and optional aliases.",
        inputSchema: {
            url: z.string().optional().describe("sketchbook URL \"sk:[//<shelf>][/<book>]\", where <shelf> is " +
                "\"temp\" (this session), \"project\" (this project), \"user\", or an explicit id \"T-<id>\" or \"P-<id>\" " +
                "(default: \"sk:\", i.e., book \"default\" of shelf \"temp\")")
        }
    }, async ({ url }) => {
        try {
            const pages = await sketchbook.pages(await resolve(url))
            return { content: [ { type: "text" as const, text: JSON.stringify(pages, null, 4) } ] }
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
                url: z.string().describe("sketchbook URL \"sk:[//<shelf>][/<book>]#<page>|#<alias>\"")
            }
        }, async ({ url }) => {
            try {
                const ref   = await resolve(url)
                const scene = (await sketchbook.read(ref, "excalidraw")).toString("utf8")
                return { content: [ await image(ref), { type: "text" as const, text: scene } ] }
            }
            catch (err: unknown) {
                return errorResult(err)
            }
        })
    }

    /*  provide the tool to determine the version  */
    server.registerTool("sketchbook_version", {
        title:       "SketchBook Version",
        description: "Determine the version of SketchBook.",
        inputSchema: {}
    }, async () => ({
        content: [ { type: "text" as const, text: sketchbook.version() } ]
    }))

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
            { url: ctx.baseUrl(request), token: ctx.token })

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

