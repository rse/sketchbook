/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as os                           from "node:os"
import * as path                         from "node:path"
import { spawn }                         from "node:child_process"
import { fileURLToPath }                 from "node:url"

import { McpServer }                     from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport }          from "@modelcontextprotocol/sdk/server/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { ErrorCode, isJSONRPCRequest }   from "@modelcontextprotocol/sdk/types.js"
import type { JSONRPCMessage }           from "@modelcontextprotocol/sdk/types.js"
import { z }                             from "zod"

import { SketchBook, version }           from "./sketchbook-api.js"
import { projectDirOf }                  from "./sketchbook-store.js"
import { parseSketchbookUrl, clientUrl,
    sessionId }                          from "./sketchbook-url.js"
import type { SketchbookRef }            from "./sketchbook-url.js"
import type { ServiceOptions }           from "./sketchbook-service.js"

/*  the inactivity in seconds after which an on-the-fly started service stops itself  */
const IDLE_TIMEOUT = 30 * 60

/*  the environment variable marking the detached "sketchbook service start" to serve itself  */
export const SERVE_ENV = "SKETCHBOOK_SERVICE_SERVE"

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

/*  the options of a local service to reach or start on the fly  */
export type ServiceRef = Pick<McpOptions, "addr" | "port" | "tunnel" | "tunnelServer" | "tunnelName" | "token">

/*  FIXME: the MCP tool "sketchbook_read" is disabled, as the agent instead reads the
    page PNG files directly, and is to be removed later  */
const SKETCHBOOK_READ_ENABLED = false

/*  render an error with its cause chain into a message  */
const errorMessage = (err: unknown): string => {
    let msg = err instanceof Error ? err.message : String(err)
    for (let cause = err instanceof Error ? err.cause : undefined;
        cause instanceof Error;
        cause = cause.cause)
        msg += `: ${cause.message}`
    return msg
}

/*  render an error into a tool error result  */
const errorResult = (err: unknown) => ({
    isError: true as const,
    content: [ { type: "text" as const, text: `ERROR: ${errorMessage(err)}` } ]
})

/*  build a fresh MCP server providing the SketchBook functionality as "sketchbook_<cmd>"
    MCP tools (served by "sketchbook service start") on the shared SketchBook instance, resolving
    the scopes "temp" and "project" within the session, where the rich client of a book is
    linked below the base URL of the client (carrying the token of the service, if any)  */
export const buildMcpServer = (sketchbook: SketchBook, session: string, project: string | undefined,
    client: { url: string, token?: string }): McpServer => {
    const server = new McpServer({ name: "sketchbook", version })

    /*  resolve a sketchbook URL (default: the singleton book of scope "temp") within the session  */
    const resolve = (url: string | undefined): SketchbookRef =>
        ({ ...parseSketchbookUrl(url ?? "sketchbook:", "temp"), session, project })

    /*  render a page rendering into an image content  */
    const image = async (ref: SketchbookRef) => ({
        type:     "image" as const,
        data:     (await sketchbook.read(ref, "png")).toString("base64"),
        mimeType: "image/png"
    })

    server.registerTool("sketchbook_open", {
        title:       "SketchBook Open",
        description: "Open a sketchbook (creating it with an empty first page if it is missing) " +
            "and return its rich client URL, the absolute paths of its \"index.txt\" (page count) " +
            "and of all its page PNG files, plus the rendering of every page as an image.",
        inputSchema: {
            url: z.string().optional().describe("sketchbook URL \"sketchbook:[//{temp,user,project}][/<book>]\" " +
                "(default: \"sketchbook:\", i.e., book \"default\" of scope \"temp\")")
        }
    }, async ({ url }) => {
        try {
            const ref  = resolve(url)
            const book = await sketchbook.open(ref)
            const info = {
                url:   clientUrl(client.url, { ...ref, page: undefined, alias: undefined }, client.token),
                index: path.join(book.dir, "index.txt"),
                pages: book.pages.map((p) => p.png)
            }
            const images = await Promise.all(book.pages.map((p) => image({ ...ref, page: p.page, alias: undefined })))
            return { content: [ { type: "text" as const, text: JSON.stringify(info, null, 4) }, ...images ] }
        }
        catch (err) {
            return errorResult(err)
        }
    })

    server.registerTool("sketchbook_list", {
        title:       "SketchBook List",
        description: "List the pages of a sketchbook as their positions and optional aliases.",
        inputSchema: {
            url: z.string().optional().describe("sketchbook URL \"sketchbook:[//{temp,user,project}][/<book>]\" " +
                "(default: \"sketchbook:\", i.e., book \"default\" of scope \"temp\")")
        }
    }, async ({ url }) => {
        try {
            const pages = await sketchbook.pages(resolve(url))
            return { content: [ { type: "text" as const, text: JSON.stringify(pages, null, 4) } ] }
        }
        catch (err) {
            return errorResult(err)
        }
    })

    /*  FIXME: disabled (see SKETCHBOOK_READ_ENABLED), to be removed later  */
    if (SKETCHBOOK_READ_ENABLED) {
        server.registerTool("sketchbook_read", {
            title:       "SketchBook Read",
            description: "Read a page of a sketchbook: its rendering as an image and its scene as Excalidraw JSON.",
            inputSchema: {
                url: z.string().describe("sketchbook URL \"sketchbook:[//{temp,user,project}][/<book>]#<page>|#<alias>\"")
            }
        }, async ({ url }) => {
            try {
                const ref   = resolve(url)
                const scene = (await sketchbook.read(ref, "excalidraw")).toString("utf8")
                return { content: [ await image(ref), { type: "text" as const, text: scene } ] }
            }
            catch (err) {
                return errorResult(err)
            }
        })
    }

    server.registerTool("sketchbook_version", {
        title:       "SketchBook Version",
        description: "Determine the version of SketchBook.",
        inputSchema: {}
    }, async () => {
        try {
            return { content: [ { type: "text", text: sketchbook.version() } ] }
        }
        catch (err) {
            return errorResult(err)
        }
    })

    return server
}

/*  log a message of the bridge (on stderr, as stdout carries the MCP protocol)  */
const log = (msg: string): void => {
    process.stderr.write(`sketchbook: mcp: ${msg}\n`)
}

/*  the URL of an endpoint of the service, reached through a loopback
    address when the service listens on all interfaces  */
export const serviceUrl = (opts: Pick<ServiceRef, "addr" | "port">, endpoint: string): URL => {
    const host = opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr
    return new URL(`http://${host.includes(":") ? `[${host}]` : host}:${opts.port}${endpoint}`)
}

/*  the log file or the PID file of the service on a port  */
export const serviceFile = (port: number, kind: "log" | "pid"): string =>
    path.join(os.homedir(), ".sketchbook", `service-${port}.${kind}`)

/*  probe the service: true if it answers, false if a foreign service answers, null if none  */
export const probe = async (opts: Pick<ServiceRef, "addr" | "port">): Promise<boolean | null> => {
    try {
        const response = await fetch(serviceUrl(opts, "/hello"), { signal: AbortSignal.timeout(2000) })
        const data     = await response.json().catch(() => null) as { service?: unknown } | null
        return response.ok && data?.service === "sketchbook"
    }
    catch (_err: unknown) {
        return null
    }
}

/*  determine whether an error is caused by a refused connection  */
const isConnRefused = (err: unknown): boolean => {
    for (let cause = err; cause instanceof Error; cause = cause.cause)
        if ((cause as NodeJS.ErrnoException).code === "ECONNREFUSED")
            return true
    return false
}

/*  ensure the service runs, by spawning "sketchbook service start" detached (with the service
    options passed through, default idle timeout: 30 minutes), logging into a file, and awaiting
    its readiness signal over IPC or its answer (where a concurrently started service, which won
    the race for the port, is accepted as well), returning whether it was started  */
export const ensureService = async (opts: ServiceRef & Partial<ServiceOptions>): Promise<boolean> => {
    const state = await probe(opts)
    if (state === true)
        return false
    if (state === false)
        throw new Error(`foreign service on ${opts.addr}:${opts.port}`)

    /*  spawn the service detached, logging into its log file  */
    const logFile = serviceFile(opts.port, "log")
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    const fd    = fs.openSync(logFile, "a")
    const entry = fileURLToPath(new URL("./sketchbook-cli.js", import.meta.url))
    const args  = [ entry, "service", "start",
        "--addr", opts.addr, "--port", String(opts.port), "--timeout", String(opts.timeout ?? IDLE_TIMEOUT) ]
    if (opts.tunnel)
        args.push("--tunnel", "--tunnel-server", opts.tunnelServer)
    if (opts.tunnel && opts.tunnelName)
        args.push("--tunnel-name", opts.tunnelName)
    if (opts.letsencrypt)
        args.push("--letsencrypt")
    for (const domain of opts.letsencryptDomain ?? [])
        args.push("--letsencrypt-domain", domain)
    for (const [ option, value ] of [
        [ "--tls-cert",    opts.tlsCert    ],
        [ "--tls-key",     opts.tlsKey     ],
        [ "--temp-dir",    opts.tempDir    ],
        [ "--user-dir",    opts.userDir    ],
        [ "--project-dir", opts.projectDir ]
    ] as const)
        if (value !== undefined)
            args.push(option, value)
    const env   = { ...process.env, [SERVE_ENV]: "1", ...(opts.token ? { SKETCHBOOK_TOKEN: opts.token } : {}) }
    const child = spawn(process.execPath, args, {
        detached: true,
        stdio:    [ "ignore", fd, fd, "ipc" ],
        env
    })
    fs.closeSync(fd)
    let exited = false
    let ready  = false
    child.once("exit", () => { exited = true })
    child.on("message", (msg: unknown) => { ready ||= msg === "ready" })

    /*  release the child, so it outlives this process  */
    const release = (): void => {
        if (child.connected)
            child.disconnect()
        child.unref()
    }

    /*  await the service, up to 5 seconds (2 minutes for issuing a Let's Encrypt
        certificate) or a final probe after the exit of the child  */
    let reason = "failed to start within timeout"
    for (let waited = 0; waited < (opts.letsencrypt ? 120 * 1000 : 5000); waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        const gone  = exited
        if (ready) {
            release()
            return true
        }
        const state = await probe(opts)
        if (state === true) {
            release()
            return !gone
        }
        if (state === false) {
            reason = `lost port ${opts.port} to a foreign service`
            break
        }
        if (gone) {
            reason = `exited during startup (code ${child.exitCode})`
            break
        }
    }
    if (!exited)
        child.kill("SIGTERM")
    release()
    const tail = fs.readFileSync(logFile, "utf8").trimEnd().split("\n").slice(-10).join("\n")
    throw new Error(`service ${reason}\n---- ${logFile} (tail) ----\n${tail}`)
}

/*  stop the service, by signaling the process of its PID file and awaiting it
    to no longer answer (true if it was stopped, false if it was not running)  */
export const stopService = async (opts: Pick<ServiceRef, "addr" | "port">): Promise<boolean> => {
    const state = await probe(opts)
    if (state === null)
        return false
    if (state === false)
        throw new Error(`foreign service on ${opts.addr}:${opts.port}`)

    /*  determine the process of the service (where an invalid PID could address a process group)  */
    const pidFile = serviceFile(opts.port, "pid")
    let pid: string
    try {
        pid = fs.readFileSync(pidFile, "utf8").trim()
    }
    catch (err: unknown) {
        throw new Error(`cannot read PID file "${pidFile}"`, { cause: err })
    }
    if (!/^[1-9]\d*$/.test(pid))
        throw new Error(`invalid PID file "${pidFile}"`)
    process.kill(Number(pid), "SIGTERM")

    /*  await the service to no longer answer, up to 5 seconds  */
    for (let waited = 0; waited < 5000; waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        if (await probe(opts) === null)
            return true
    }
    throw new Error("service failed to stop within timeout")
}

/*  bridge MCP over stdio to the MCP tools of the service over Streamable HTTP,
    where a local service is started on the fly (and re-started once it is gone)
    and a remote service is reached below its base URL, all within a unique session
    (bound to the project directory of the working directory for a local service)  */
export const serveMcp = async (opts: McpOptions): Promise<void> => {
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
                    await ensureService(opts)
                const transport = new StreamableHTTPClientTransport(url, init)
                transport.onmessage = (msg: JSONRPCMessage) => {
                    server.send(msg).catch((err: unknown) => { log(`stdout send: ${errorMessage(err)}`) })
                }
                transport.onerror = (err: Error) => { log(`http: ${errorMessage(err)}`) }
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
            log(errorMessage(err))
            if (isJSONRPCRequest(msg)) {
                const error = { code: ErrorCode.InternalError, message: `sketchbook service unavailable: ${errorMessage(err)}` }
                server.send({ jsonrpc: "2.0", id: msg.id, error }).catch(() => {})
            }
        })
    }
    server.onerror = (err: Error) => { log(`stdio: ${errorMessage(err)}`) }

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

