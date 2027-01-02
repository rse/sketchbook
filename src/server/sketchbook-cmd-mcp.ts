/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as path                         from "node:path"

import { StdioServerTransport }          from "@modelcontextprotocol/sdk/server/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { ErrorCode, isJSONRPCRequest,
    isJSONRPCResultResponse,
    isJSONRPCErrorResponse }             from "@modelcontextprotocol/sdk/types.js"
import type { JSONRPCMessage, JSONRPCRequest,
    JSONRPCResultResponse, CallToolResult,
    RequestId }                          from "@modelcontextprotocol/sdk/types.js"

import type { Command }                  from "commander"

import { SketchbookCmdService, serviceUrl, localHeaders,
    addrOption, portOption }             from "./sketchbook-cmd-service.js"
import type { ServiceRef }               from "./sketchbook-cmd-service.js"
import { projectDirOf }                  from "./sketchbook-api-store.js"
import { sessionId }                     from "./sketchbook-service-session.js"
import { parseService, tokenOption, TUNNEL_ENV, tunnelOption, noTunnelOption,
    tunnelServerOption, tunnelNameOption, tunnelHeaderOption,
    tunnelTokenOption }                  from "./sketchbook-util-cli.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { SketchbookMirror }              from "./sketchbook-util-mirror.js"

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

/*  write the exported resource of a result of "sketchbook_export" into the local file
    "output" (never following a symbolic link of it), and let the result report the URI
    and the file instead (or fail if it cannot be written)  */
const writeExportResult = async (output: string, msg: JSONRPCResultResponse): Promise<JSONRPCMessage> => {
    try {
        const result = msg.result as CallToolResult
        const item   = result.content[0]
        if (result.isError || item?.type !== "resource")
            return msg
        const resource = item.resource
        const data     = "blob" in resource ?
            Buffer.from(resource.blob, "base64") :
            Buffer.from(resource.text, "utf8")
        const flag = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW
        await fs.promises.writeFile(output, data, { flag })
        const info = { uri: resource.uri, output }
        return { ...msg, result: { content: [ { type: "text", text: JSON.stringify(info, null, 4) } ] } }
    }
    catch (err: unknown) {
        const error = `ERROR: failed to write export locally: ${errorMessage(err)}`
        return { ...msg, result: { isError: true, content: [ { type: "text", text: error } ] } }
    }
}

/*  confine a local file to the working directory (also behind symbolic links of its directory),
    as the agent must neither read nor overwrite arbitrary files of the user  */
const confined = async (file: string): Promise<string> => {
    const abs = path.resolve(file)
    const dir = await fs.promises.realpath(path.dirname(abs))
    const rel = path.relative(await fs.promises.realpath(process.cwd()), dir)
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
        throw new Error(`invalid file "${file}": expected a file inside the working directory`)
    return path.join(dir, path.basename(abs))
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
            .addOption(tunnelOption("expose a started service through a pipenet tunnel"))
            .addOption(noTunnelOption("do not expose a started service through a pipenet tunnel"))
            .addOption(tunnelServerOption("pipenet tunnel server of a started service"))
            .addOption(tunnelNameOption("requested pipenet tunnel name of a started service"))
            .addOption(tunnelHeaderOption("HTTP header \"<name>: <value>\" of the pipenet tunnel " +
                "registration of a started service (repeatable)"))
            .addOption(tunnelTokenOption("token of the pipenet tunnel registration of a started service"))
            .action(async (opts: McpOptions) => {
                /*  keep a started service from applying the variable again (against "--no-tunnel")  */
                process.env[TUNNEL_ENV] = ""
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
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const init = { requestInit: { headers } }

        /*  the local mirror of the books of a remote service, as the agent cannot read the
            "index.json" and page renderings of a book on the file system of the service  */
        const mirror  = local ? null : new SketchbookMirror(base, headers, session)
        const opens   = new Set<RequestId>()

        /*  the local output files of the pending calls of "sketchbook_export"  */
        const outputs = new Map<RequestId, string>()

        /*  relay a message of the service to stdio, letting the result of "sketchbook_open"
            point to the mirrored "index.json" of the book (or fail if it cannot be mirrored),
            and writing the export of a result of "sketchbook_export" into its local file  */
        const relay = async (msg: JSONRPCMessage): Promise<JSONRPCMessage> => {
            const id = isJSONRPCResultResponse(msg) || isJSONRPCErrorResponse(msg) ? msg.id : undefined
            if (id === undefined)
                return msg
            const open   = opens.delete(id)
            const output = outputs.get(id)
            outputs.delete(id)
            if (!isJSONRPCResultResponse(msg))
                return msg
            if (open && mirror !== null)
                return mirrorOpenResult(mirror, msg)
            if (output !== undefined)
                return writeExportResult(output, msg)
            return msg
        }

        /*  the connection to the service, established on demand and dropped on failure
            (typed through the initializer, as it is only assigned inside closures)  */
        let client = null as Promise<StreamableHTTPClientTransport> | null
        const connect = (): Promise<StreamableHTTPClientTransport> => {
            if (client === null) {
                const next = (async () => {
                    /*  start a local service on demand (or warn about the options not honored by
                        an already running one), and bind the session to the project directory
                        with the local key of the service  */
                    if (local) {
                        if (!await SketchbookCmdService.start(opts))
                            await SketchbookCmdService.unhonored(opts)
                        Object.assign(headers, localHeaders(opts.port, project))
                    }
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

        /*  prepare a tool call: track a call of "sketchbook_open" for mirroring, take the local
            output file (inside the working directory) off a call of "sketchbook_export" (by
            default exporting in the format of its extension), and pass on the content of the
            local input file (inside the working directory) of a call of "sketchbook_import"  */
        const prepare = async (msg: JSONRPCRequest): Promise<JSONRPCRequest> => {
            const name = msg.params?.name
            const args = msg.params?.arguments as Record<string, unknown> | undefined
            if (mirror !== null && name === "sketchbook_open")
                opens.add(msg.id)
            else if (name === "sketchbook_export" && typeof args?.output === "string") {
                const { output, ...rest } = args
                const m = output.match(/\.(png|svg|pdf)$/i)
                if (m === null)
                    throw new Error(`unsupported file "${output}": expected "*.png", "*.svg", or "*.pdf"`)
                outputs.set(msg.id, await confined(output))
                const format = rest.format ?? m[1].toLowerCase()
                return { ...msg, params: { ...msg.params, arguments: { ...rest, format } } }
            }
            else if (name === "sketchbook_import" && typeof args?.input === "string") {
                const { input, ...rest } = args
                const m = input.match(/\.(svg|png)$/i)
                if (m === null)
                    throw new Error(`unsupported file "${input}": expected "*.svg" or "*.png"`)
                const format = m[1].toLowerCase()
                const flag   = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
                const data   = await fs.promises.readFile(await confined(input), { flag })
                const text   = format === "svg" ? data.toString("utf8") : data.toString("base64")
                return { ...msg, params: { ...msg.params, arguments: { ...rest, format, data: text } } }
            }
            return msg
        }

        /*  send a message to the service, answering a failed request with an error,
            as an unanswered request lets the agent tool hang  */
        const send = (msg: JSONRPCMessage): void => {
            forward(msg).catch((err: unknown) => {
                log.write("error", `mcp: ${errorMessage(err)}`)
                if (isJSONRPCRequest(msg)) {
                    opens.delete(msg.id)
                    outputs.delete(msg.id)
                    const error = { code: ErrorCode.InternalError, message: `sketchbook service unavailable: ${errorMessage(err)}` }
                    server.send({ jsonrpc: "2.0", id: msg.id, error }).catch(() => {})
                }
            })
        }

        /*  wire the stdio side, preparing the tool calls first (answering a failed preparation
            with a tool error result)  */
        server.onmessage = (msg: JSONRPCMessage) => {
            if (!isJSONRPCRequest(msg) || msg.method !== "tools/call") {
                send(msg)
                return
            }
            prepare(msg).then(send, (err: unknown) => {
                const result = { isError: true, content: [ { type: "text", text: `ERROR: ${errorMessage(err)}` } ] }
                server.send({ jsonrpc: "2.0", id: msg.id, result }).catch(() => {})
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

