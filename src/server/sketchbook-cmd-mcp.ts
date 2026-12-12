/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { StdioServerTransport }          from "@modelcontextprotocol/sdk/server/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { ErrorCode, isJSONRPCRequest }   from "@modelcontextprotocol/sdk/types.js"
import type { JSONRPCMessage }           from "@modelcontextprotocol/sdk/types.js"

import type { Command }                from "commander"

import { SketchbookCmdService, serviceUrl,
    SERVICE_ADDR, SERVICE_PORT }         from "./sketchbook-cmd-service.js"
import { projectDirOf }                  from "./sketchbook-api-store.js"
import { sessionId }                     from "./sketchbook-service-session.js"
import { parseInteger, parseService,
    tokenOption }                        from "./sketchbook-util-cli.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { TUNNEL_SERVER }                 from "./sketchbook-util-pipenet.js"

/*  the options of the bridge: the service ("local" or the base URL of a remote one),
    the IP address and TCP port of the local service, the pipenet tunnel options
    passed through to a started local service, and the optional token of the service  */
export interface McpOptions {
    service:      string
    addr:         string
    port:         number
    tunnel:       boolean
    tunnelServer: string
    tunnelName?:  string
    token?:       string
}

/*  determine whether an error is caused by a refused connection  */
const isConnRefused = (err: unknown): boolean => {
    for (let cause = err; cause instanceof Error; cause = cause.cause)
        if ((cause as NodeJS.ErrnoException).code === "ECONNREFUSED")
            return true
    return false
}

/*  the mcp command of SketchBook  */
export class SketchbookCmdMcp {
    /*  register the CLI command "mcp", bridging the MCP tools of the
        service to stdio, starting a local service detached on the fly  */
    static register (command: Command): void {
        command
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
            .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
            .option("-T, --tunnel", "expose a started service through a pipenet tunnel", false)
            .option("-S, --tunnel-server <server>", "pipenet tunnel server of a started service", TUNNEL_SERVER)
            .option("-N, --tunnel-name <name>", "requested pipenet tunnel name of a started service")
            .action(async (opts: McpOptions) => {
                await SketchbookCmdMcp.serve(opts)
                process.exit(0)
            })
    }

    /*  bridge MCP over stdio to the MCP tools of the service over Streamable HTTP,
        where a local service is started on the fly (and re-started once it is gone)
        and a remote service is reached below its base URL, all within a unique session
        (bound to the project directory of the working directory for a local service)  */
    static async serve (opts: McpOptions): Promise<void> {
        const server = new StdioServerTransport()
        const local  = opts.service === "local"
        const url    = local ? serviceUrl(opts, "/mcp") : new URL(opts.service)
        if (!local)
            url.pathname = `${url.pathname.replace(/\/+$/, "")}/mcp`
        const headers: Record<string, string> = { "Sketchbook-Session": sessionId() }
        const project = local ? projectDirOf(process.cwd()) : null
        if (project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const init   = { requestInit: { headers } }

        /*  the connection to the service, established on demand and dropped on failure
            (typed through the initializer, as it is only assigned inside closures)  */
        let client = null as Promise<StreamableHTTPClientTransport> | null
        const connect = (): Promise<StreamableHTTPClientTransport> => {
            if (client === null) {
                const next: Promise<StreamableHTTPClientTransport> = (async () => {
                    if (local)
                        await SketchbookCmdService.start(opts)
                    const transport = new StreamableHTTPClientTransport(url, init)
                    transport.onmessage = (msg: JSONRPCMessage) => {
                        server.send(msg).catch((err: unknown) => { log.write("error", `mcp: stdout send: ${errorMessage(err)}`) })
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
            forward(msg).catch((err: unknown) => {
                log.write("error", `mcp: ${errorMessage(err)}`)
                if (isJSONRPCRequest(msg)) {
                    const error = { code: ErrorCode.InternalError, message: `sketchbook service unavailable: ${errorMessage(err)}` }
                    server.send({ jsonrpc: "2.0", id: msg.id, error }).catch(() => {})
                }
            })
        }
        server.onerror = (err: Error) => { log.write("error", `mcp: stdio: ${errorMessage(err)}`) }

        /*  start the stdio side and, in the background, already the connection  */
        await server.start()
        connect().catch(() => {})

        /*  await the stdio side to be closed, then shut down the bridge  */
        await new Promise<void>((resolve) => {
            process.stdin.once("end",   resolve)
            process.stdin.once("close", resolve)
        })
        const transport = client !== null ? await client.catch(() => null) : null
        await Promise.allSettled([ server.close(), transport?.close() ])
    }
}

