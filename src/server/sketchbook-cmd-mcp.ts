/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { StdioServerTransport }          from "@modelcontextprotocol/sdk/server/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { ErrorCode, isJSONRPCRequest,
    isJSONRPCResultResponse,
    isJSONRPCErrorResponse }             from "@modelcontextprotocol/sdk/types.js"
import type { JSONRPCMessage, JSONRPCResultResponse,
    CallToolResult, RequestId }          from "@modelcontextprotocol/sdk/types.js"

import type { Command }                  from "commander"

import { SketchbookCmdService, serviceUrl,
    addrOption, portOption }             from "./sketchbook-cmd-service.js"
import type { ServiceRef }               from "./sketchbook-cmd-service.js"
import { projectDirOf }                  from "./sketchbook-api-store.js"
import { sessionId }                     from "./sketchbook-service-session.js"
import { parseService, tokenOption, tunnelHeaderOption,
    tunnelTokenOption }                  from "./sketchbook-util-cli.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { SketchbookMirror }              from "./sketchbook-util-mirror.js"
import { TUNNEL_SERVER }                 from "./sketchbook-util-pipenet.js"

/*  the options of the bridge: the service ("local" or the base URL of a remote one),
    plus the options of a local service to reach or start on the fly (incl. the token)  */
export type McpOptions = ServiceRef & { service: string }

/*  determine whether an error is caused by a refused connection  */
const isConnRefused = (err: unknown): boolean => {
    for (let cause = err; cause instanceof Error; cause = cause.cause)
        if ((cause as NodeJS.ErrnoException).code === "ECONNREFUSED")
            return true
    return false
}

/*  let a result of "sketchbook_open" point to the mirrored "index.json"
    of the book (or fail if it cannot be mirrored)  */
const mirrorOpenResult = async (mirror: SketchbookMirror, msg: JSONRPCResultResponse): Promise<JSONRPCMessage> => {
    try {
        const result = msg.result as CallToolResult
        const text   = result.content[0]?.type === "text" ? result.content[0].text : null
        if (result.isError || text === null)
            return msg
        const info = JSON.parse(text) as { shelf: string, book: string, index: string }
        info.index = await mirror.open(info.shelf, info.book)
        return { ...msg, result: { ...result, content: [ { type: "text", text: JSON.stringify(info, null, 4) } ] } }
    }
    catch (err: unknown) {
        const error = `ERROR: failed to mirror book locally: ${errorMessage(err)}`
        return { ...msg, result: { isError: true, content: [ { type: "text", text: error } ] } }
    }
}

/*  the mcp command of SketchBook  */
export class SketchbookCmdMcp {
    /*  register the CLI command "mcp", bridging the MCP tools of the
        service to stdio, starting a local service detached on the fly  */
    static register (command: Command): void {
        command
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .option("-T, --tunnel", "expose a started service through a pipenet tunnel", false)
            .option("--no-tunnel", "do not expose a started service through a pipenet tunnel")
            .option("-S, --tunnel-server <server>", "pipenet tunnel server of a started service", TUNNEL_SERVER)
            .option("-N, --tunnel-name <name>", "requested pipenet tunnel name of a started service")
            .addOption(tunnelHeaderOption("HTTP header \"<name>: <value>\" of the pipenet tunnel " +
                "registration of a started service (repeatable)"))
            .addOption(tunnelTokenOption("token of the pipenet tunnel registration of a started service"))
            .action(async (opts: McpOptions) => {
                await SketchbookCmdMcp.serve(opts)
                process.exit(0)
            })
    }

    /*  bridge MCP over stdio to the MCP tools of the service over Streamable HTTP,
        where a local service is started on the fly (and re-started once it is gone)
        and a remote service is reached below its base URL, all within a unique session
        (bound to the project directory of the working directory for a local service),
        where the books opened on a remote service are mirrored locally for the agent  */
    static async serve (opts: McpOptions): Promise<void> {
        const server  = new StdioServerTransport()
        const local   = opts.service === "local"
        const base    = local ? serviceUrl(opts, "/") : new URL(opts.service.replace(/\/*$/, "/"))
        const url     = new URL("mcp", base)
        const session = sessionId()
        const headers: Record<string, string> = { "Sketchbook-Session": session }
        const project = local ? projectDirOf(process.cwd()) : null
        if (project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const init = { requestInit: { headers } }

        /*  the local mirror of the books of a remote service, as the agent cannot read the
            "index.json" and page renderings of a book on the file system of the service  */
        const mirror = local ? null : new SketchbookMirror(base, headers, session)
        const opens  = new Set<RequestId>()

        /*  relay a message of the service to stdio, letting the result of "sketchbook_open"
            point to the mirrored "index.json" of the book (or fail if it cannot be mirrored)  */
        const relay = async (msg: JSONRPCMessage): Promise<JSONRPCMessage> => {
            const id = isJSONRPCResultResponse(msg) || isJSONRPCErrorResponse(msg) ? msg.id : undefined
            if (mirror === null || id === undefined || !opens.delete(id) || !isJSONRPCResultResponse(msg))
                return msg
            return mirrorOpenResult(mirror, msg)
        }

        /*  the connection to the service, established on demand and dropped on failure
            (typed through the initializer, as it is only assigned inside closures)  */
        let client = null as Promise<StreamableHTTPClientTransport> | null
        const connect = (): Promise<StreamableHTTPClientTransport> => {
            if (client === null) {
                const next = (async () => {
                    if (local)
                        await SketchbookCmdService.start(opts)
                    const transport = new StreamableHTTPClientTransport(url, init)
                    transport.onmessage = (msg: JSONRPCMessage) => {
                        relay(msg).then((out) => server.send(out))
                            .catch((err: unknown) => { log.write("error", `mcp: stdout send: ${errorMessage(err)}`) })
                    }
                    transport.onerror = (err: Error) => { log.write("error", `mcp: http: ${errorMessage(err)}`) }
                    await transport.start()
                    return transport
                })()
                next.catch(() => {
                    if (client === next)
                        client = null
                })
                client = next
            }
            return client
        }

        /*  forward a message to the service, re-connecting once if the service is gone  */
        const forward = async (msg: JSONRPCMessage, retry = true): Promise<void> => {
            const current   = connect()
            const transport = await current
            try {
                await transport.send(msg)
            }
            catch (err: unknown) {
                if (!retry || !isConnRefused(err))
                    throw err
                if (client === current)
                    client = null
                transport.close().catch(() => {})
                await forward(msg, false)
            }
        }

        /*  wire the stdio side, answering a failed request with an error,
            as an unanswered request lets the agent tool hang  */
        server.onmessage = (msg: JSONRPCMessage) => {
            if (mirror !== null && isJSONRPCRequest(msg) && msg.method === "tools/call"
                && msg.params?.name === "sketchbook_open")
                opens.add(msg.id)
            forward(msg).catch((err: unknown) => {
                log.write("error", `mcp: ${errorMessage(err)}`)
                if (isJSONRPCRequest(msg)) {
                    opens.delete(msg.id)
                    const error = { code: ErrorCode.InternalError, message: `sketchbook service unavailable: ${errorMessage(err)}` }
                    server.send({ jsonrpc: "2.0", id: msg.id, error }).catch(() => {})
                }
            })
        }
        server.onerror = (err: Error) => { log.write("error", `mcp: stdio: ${errorMessage(err)}`) }

        /*  start the stdio side and, in the background, already the connection  */
        await server.start()
        connect().catch(() => {})

        /*  await the stdio side to be closed, then shut down the bridge (removing the mirror)  */
        await new Promise<void>((resolve) => {
            process.stdin.once("end",   resolve)
            process.stdin.once("close", resolve)
        })
        const transport = client !== null ? await client.catch(() => null) : null
        await Promise.allSettled([ server.close(), transport?.close(), mirror?.close() ])
    }
}

