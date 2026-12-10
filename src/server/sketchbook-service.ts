/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as os                           from "node:os"
import * as path                         from "node:path"
import * as crypto                       from "node:crypto"
import type { Server as TLSServer }      from "node:tls"
import { fileURLToPath }                 from "node:url"

import Hapi                              from "@hapi/hapi"
import Inert                             from "@hapi/inert"
import HAPIWebSocket                     from "hapi-plugin-websocket"
import tmp                               from "tmp"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { pipenet }                       from "pipenet"
import type { Tunnel }                   from "pipenet"

import { SCOPES }                        from "../common/sketchbook-common.js"
import type { Scope, Page, Change }      from "../common/sketchbook-common.js"
import { SketchBook }                    from "./sketchbook-api.js"
import { buildMcpServer, serviceFile }   from "./sketchbook-mcp.js"
import { letsencrypt }                   from "./sketchbook-letsencrypt.js"
import { SketchBookError, projectDirOf } from "./sketchbook-store.js"
import { SESSION, REMOTE_SESSION,
    parsePage }                          from "./sketchbook-url.js"
import type { SketchbookRef }            from "./sketchbook-url.js"

/*  the default IP address and TCP port the service listens on  */
export const SERVICE_ADDR = "127.0.0.1"
export const SERVICE_PORT = 41234

/*  the default pipenet tunnel server  */
export const TUNNEL_SERVER = "pipenet.dev"

/*  the options of the service: the IP address and TCP port to listen on,
    the inactivity in seconds after which it stops itself (0: never),
    the pipenet tunnel (enabled, server, and optional requested name),
    the optional token required on "/mcp" and "/api", the optional TLS certificate/key files,
    the Let's Encrypt certificate (enabled and optional additional DNS names),
    and the optional directories of the scopes "temp", "user", and "project"  */
export interface ServiceOptions {
    addr:               string
    port:               number
    timeout:            number
    tunnel:             boolean
    tunnelServer:       string
    tunnelName?:        string
    token?:             string
    tlsCert?:           string
    tlsKey?:            string
    letsencrypt:        boolean
    letsencryptDomain?: string[]
    tempDir?:           string
    userDir?:           string
    projectDir?:        string
}

/*  the HTTP status codes of the store errors  */
const STATUS = { invalid: 400, missing: 404, conflict: 409 } as const

/*  log a message of the service (on stderr, which is the log file when detached)  */
const log = (msg: string): void => {
    process.stderr.write(`${new Date().toISOString()} sketchbook: service: ${msg}\n`)
}

/*  run the SketchBook backing service, serving the HTTP endpoints for the web
    and the SketchBook MCP tools over Streamable HTTP for the "sketchbook mcp" bridge  */
export const serveService = async (opts: ServiceOptions): Promise<void> => {
    /*  serve over HTTPS if both TLS certificate and key are given,
        or with a Let's Encrypt certificate (which needs port 80 for its challenge)  */
    if ((opts.tlsCert === undefined) !== (opts.tlsKey === undefined))
        throw new Error("TLS requires both certificate and key")
    if (opts.letsencrypt && opts.tlsCert !== undefined)
        throw new Error("Let's Encrypt excludes TLS certificate and key")
    if (opts.letsencrypt && opts.port === 80)
        throw new Error("Let's Encrypt requires port 80 for its HTTP-01 challenge")
    if (!opts.letsencrypt && opts.letsencryptDomain !== undefined)
        throw new Error("Let's Encrypt domains require Let's Encrypt")
    const domains     = opts.letsencryptDomain ?? []
    const certificate = opts.letsencrypt ? await letsencrypt(opts.addr, domains) : null
    if (certificate !== null)
        log(`letsencrypt: certificate valid until ${certificate.expires.toISOString()}`)
    const tls = certificate !== null ?
        { cert: certificate.cert, key: certificate.key } :
        opts.tlsCert !== undefined && opts.tlsKey !== undefined ?
            { cert: fs.readFileSync(opts.tlsCert), key: fs.readFileSync(opts.tlsKey) } :
            undefined

    /*  determine the scope directories (where the default temporary directory is removed
        on exit in any case), where an explicitly given project directory pins scope
        "project" for all sessions, and create the shared SketchBook instance on them  */
    tmp.setGracefulCleanup()
    const tempDir    = path.resolve(opts.tempDir ?? tmp.dirSync({ prefix: "sketchbook-", unsafeCleanup: true }).name)
    const userDir    = path.resolve(opts.userDir ?? path.join(os.homedir(), ".sketchbook"))
    const projectDir = opts.projectDir !== undefined ? path.resolve(opts.projectDir) : projectDirOf(process.cwd())
    const sketchbook = new SketchBook({ temp: tempDir, user: userDir, project: projectDir })

    /*  create the HTTP server  */
    const server = Hapi.server({ address: opts.addr, port: opts.port, tls })

    /*  keep idle connections long (default: 5s), as a request on an idle connection
        otherwise races the service closing that connection  */
    server.listener.keepAliveTimeout = 65 * 1000
    server.listener.headersTimeout   = 66 * 1000

    /*  serve static files (rich client) and WebSockets (change events)  */
    await server.register(Inert)
    await server.register(HAPIWebSocket)

    /*  accept only local "Host" headers on the MCP and API endpoints, to defeat DNS rebinding
        attacks from browser pages (the bridge connects through a loopback address)  */
    const allowedHosts = new Set([ "localhost", "127.0.0.1", "[::1]",
        opts.addr.includes(":") ? `[${opts.addr}]` : opts.addr, ...domains ].map((host) => `${host}:${opts.port}`))
    const isLocal = (request: Hapi.Request): boolean =>
        allowedHosts.has(((request.headers.host as string | undefined) ?? "").toLowerCase())

    /*  with a token, instead accept any "Host" header on the MCP and API endpoints, but require
        the token as a bearer token (compared through hashes in constant time)  */
    const digest      = (data: string): Buffer => crypto.createHash("sha256").update(data).digest()
    const tokenDigest = opts.token ? digest(`Bearer ${opts.token}`) : null

    /*  track the requests in flight (except the WebSocket messages injected as requests,
        as WebSocket peers are tracked separately) and the last activity, for the idle timeout  */
    let lastActivity = Date.now()
    let inFlight     = 0
    let peers        = 0
    server.ext("onRequest", (request, h) => {
        lastActivity = Date.now()
        if (request.websocket().mode !== "websocket") {
            inFlight++
            request.raw.res.once("close", () => {
                inFlight--
                lastActivity = Date.now()
            })
        }
        const guarded = request.path === "/mcp" || request.path === "/api" || request.path.startsWith("/api/")
        if (guarded && tokenDigest !== null) {
            /*  browsers cannot set headers on WebSockets, so they pass the token as query parameter  */
            const query = request.path === "/api/events" ? request.query.access_token : undefined
            const auth  = (request.headers.authorization as string | undefined) ??
                (typeof query === "string" ? `Bearer ${query}` : "")
            if (!crypto.timingSafeEqual(digest(auth), tokenDigest))
                return h.response({ error: "invalid token" }).code(401)
                    .header("WWW-Authenticate", "Bearer").takeover()
        }
        else if (guarded && !isLocal(request))
            return h.response({ error: "invalid Host header" }).code(421).takeover()
        return h.continue
    })

    /*  the base URLs of the service: for local clients through a loopback address, and
        for remote clients through the tunnel or else through the listen address (where
        a wildcard address is replaced by the first external IPv4 address)  */
    const hostUrl   = (host: string): string =>
        `${tls !== undefined ? "https" : "http"}://${host.includes(":") ? `[${host}]` : host}:${opts.port}/`
    const wildcard  = opts.addr === "0.0.0.0" || opts.addr === "::"
    const localUrl  = hostUrl(opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr)
    const publicUrl = (): string => {
        if (tunnel?.url)
            return tunnel.url.replace(/\/*$/, "/")
        const external = Object.values(os.networkInterfaces()).flat()
            .find((iface) => iface?.family === "IPv4" && !iface.internal)?.address
        return wildcard && external !== undefined ? hostUrl(external) : wildcard ? localUrl : hostUrl(opts.addr)
    }

    /*  the project directories of the sessions, taken from header "Sketchbook-Project" only
        on local requests to a token-less service without an explicitly given project directory  */
    const projects = new Map<string, string>()

    /*  determine the session of a request (default: "remote") and its project directory  */
    const sessionOf = (request: Hapi.Request, given?: unknown): { session: string, project?: string } => {
        const session = given ?? request.headers["sketchbook-session"] ?? REMOTE_SESSION
        if (typeof session !== "string" || (session !== REMOTE_SESSION && !SESSION.test(session)))
            throw new SketchBookError("invalid", "invalid session")
        const project = request.headers["sketchbook-project"]
        if (typeof project === "string" && path.isAbsolute(project)
            && opts.projectDir === undefined && tokenDigest === null && isLocal(request))
            projects.set(session, project)
        return { session, project: projects.get(session) }
    }

    /*  determine the reference of an API request, with an optional page designation  */
    const refOf = (request: Hapi.Request, page?: string): SketchbookRef => {
        const { session, project } = sessionOf(request)
        const scope = request.params.scope as string
        if (!SCOPES.includes(scope))
            throw new SketchBookError("invalid", `invalid scope "${scope}"`)
        const ref: SketchbookRef = { scope: scope as Scope, book: (request.params.book as string | undefined) ?? "", session, project }
        try {
            return page !== undefined ? { ...ref, ...parsePage(page) } : ref
        }
        catch (err: unknown) {
            throw new SketchBookError("invalid", err instanceof Error ? err.message : String(err))
        }
    }

    /*  wrap an API handler, mapping the store errors onto HTTP status codes  */
    const api = (handler: (request: Hapi.Request, h: Hapi.ResponseToolkit) => Promise<Hapi.Lifecycle.ReturnValue>) =>
        async (request: Hapi.Request, h: Hapi.ResponseToolkit): Promise<Hapi.Lifecycle.ReturnValue> => {
            try {
                return await handler(request, h)
            }
            catch (err: unknown) {
                if (err instanceof SketchBookError)
                    return h.response({ error: err.message }).code(STATUS[err.kind])
                throw err
            }
        }

    /*  greet the caller, which also identifies the service (to the web and the bridge)  */
    server.route({
        method:  "GET",
        path:    "/hello",
        options: { cors: true },
        handler: (_request, h) => {
            return h.response({ service: "sketchbook", version: sketchbook.version() }).code(200)
        }
    })

    /*  provide the information the rich client needs about the service  */
    server.route({
        method:  "GET",
        path:    "/api/info",
        handler: api(async (request) => {
            const { project } = sessionOf(request)
            const url  = publicUrl()
            const host = new URL(url).hostname
            return { projectDir: project ?? projectDir, publicUrl: url,
                loopback: /^127\./.test(host) || host === "[::1]" || host === "localhost" }
        })
    })

    /*  list the books of a scope  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}",
        handler: api(async (request) => sketchbook.books(refOf(request)))
    })

    /*  open a book, creating it with its initial page if it is missing or empty  */
    const pageOf = ({ page, alias }: Page): Page => alias !== undefined ? { page, alias } : { page }
    server.route({
        method:  "POST",
        path:    "/api/{scope}/{book}",
        handler: api(async (request) => (await sketchbook.open(refOf(request))).pages.map(pageOf))
    })

    /*  list the pages of a book  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}/{book}",
        handler: api(async (request) => sketchbook.pages(refOf(request)))
    })

    /*  read the scene or the rendering of a page  */
    server.route({
        method:  "GET",
        path:    "/api/{scope}/{book}/{page}",
        handler: api(async (request, h) => {
            const m = (request.params.page as string).match(/^(.+)\.(excalidraw|png)$/)
            if (m === null)
                throw new SketchBookError("invalid", "expected \"<page>.excalidraw\" or \"<page>.png\"")
            const format = m[2] as "excalidraw" | "png"
            const data   = await sketchbook.read(refOf(request, m[1]), format)
            return h.response(data).type(format === "png" ? "image/png" : "application/json")
        })
    })

    /*  create or update a page from its scene and its rendering (PNG in Base64)  */
    server.route({
        method:  "PUT",
        path:    "/api/{scope}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json", maxBytes: 50 * 1024 * 1024 } },
        handler: api(async (request) => {
            const body = request.payload as { excalidraw?: unknown, png?: unknown } | null
            if (typeof body?.excalidraw !== "string" || typeof body.png !== "string")
                throw new SketchBookError("invalid", "expected { excalidraw: <string>, png: <base64> }")
            return pageOf(await sketchbook.write(refOf(request, request.params.page as string),
                body.excalidraw, Buffer.from(body.png, "base64")))
        })
    })

    /*  delete a page  */
    server.route({
        method:  "DELETE",
        path:    "/api/{scope}/{book}/{page}",
        handler: api(async (request, h) => {
            await sketchbook.remove(refOf(request, request.params.page as string))
            return h.response().code(204)
        })
    })

    /*  rename (alias, or null to remove it) and/or move (position) a page  */
    server.route({
        method:  "PATCH",
        path:    "/api/{scope}/{book}/{page}",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: api(async (request) => {
            const body = (request.payload ?? {}) as { alias?: unknown, page?: unknown }
            if ((body.alias !== undefined && body.alias !== null && typeof body.alias !== "string")
                || (body.page !== undefined && typeof body.page !== "number")
                || (body.alias === undefined && body.page === undefined))
                throw new SketchBookError("invalid", "expected { alias?: <string> | null, page?: <number> }")
            let ref    = refOf(request, request.params.page as string)
            let result = null as Page | null
            if (body.alias !== undefined) {
                result = await sketchbook.rename(ref, body.alias as string | null)
                ref    = { ...ref, page: result.page, alias: undefined }
            }
            if (body.page !== undefined)
                result = await sketchbook.move(ref, body.page as number)
            return result !== null ? pageOf(result) : null
        })
    })

    /*  push the changes of a book to the WebSocket peers which subscribed
        to it (by a message "{ scope, session, book }")  */
    server.route({
        method:  "POST",
        path:    "/api/events",
        options: {
            plugins: {
                websocket: {
                    only:       true,
                    initially:  true,
                    autoping:   30 * 1000,
                    connect:    () => { peers++ },
                    disconnect: ({ ctx }) => {
                        peers--
                        lastActivity = Date.now()
                        const unwatch = ctx.unwatch as (() => void) | undefined
                        unwatch?.()
                    }
                }
            }
        },
        handler: api(async (request, h) => {
            const { initially, ws, ctx } = request.websocket()
            if (!initially) {
                const sub = (request.payload ?? {}) as { scope?: unknown, session?: unknown, book?: unknown }
                if (typeof sub.scope !== "string" || !SCOPES.includes(sub.scope) || typeof sub.book !== "string")
                    throw new SketchBookError("invalid", "expected { scope, session, book }")
                const { session, project } = sessionOf(request, sub.session)
                const ref     = { scope: sub.scope as Scope, book: sub.book, session, project }
                const unwatch = ctx.unwatch as (() => void) | undefined
                unwatch?.()
                ctx.unwatch = sketchbook.watch(ref, ({ scope, book, page, op }) => {
                    const change: Change = { scope, book, page, op }
                    if (ws.readyState === ws.OPEN)
                        ws.send(JSON.stringify(change))
                })
            }
            return h.response().code(204)
        })
    })

    /*  serve the rich client, which uses relative URLs only (so it also works under any path prefix)  */
    server.route({
        method:  "GET",
        path:    "/{file*}",
        handler: { directory: { path: fileURLToPath(new URL("../client/", import.meta.url)), index: true } }
    })

    /*  serve the MCP tools statelessly, with a fresh MCP server per request,
        within the session of the request (where invalid sessions are rejected)  */
    const mcpHandler = async (request: Hapi.Request, h: Hapi.ResponseToolkit, body?: unknown) => {
        let context: { session: string, project?: string }
        try {
            context = sessionOf(request)
        }
        catch (err: unknown) {
            return h.response({ error: err instanceof Error ? err.message : String(err) }).code(400)
        }
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
        const mcp       = buildMcpServer(sketchbook, context.session, context.project,
            { url: isLocal(request) ? localUrl : publicUrl(), token: opts.token })
        request.raw.res.on("close", () => {
            transport.close().catch(() => {})
            mcp.close().catch(() => {})
        })
        try {
            await mcp.connect(transport)
            await transport.handleRequest(request.raw.req, request.raw.res, body)
        }
        catch (err: unknown) {
            log(`mcp: ${err instanceof Error ? err.message : String(err)}`)
            if (!request.raw.res.headersSent) {
                request.raw.res.statusCode = 500
                request.raw.res.end()
            }
        }
        return h.abandon
    }
    server.route({
        method:  "POST",
        path:    "/mcp",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: (request, h) => mcpHandler(request, h, request.payload)
    })
    server.route({
        method:  [ "GET", "DELETE" ],
        path:    "/mcp",
        handler: (request, h) => mcpHandler(request, h)
    })

    /*  stop the service once (typing the tunnel through the initializer,
        as it is only assigned inside closures), removing its PID file
        only if it was not taken over by another service meanwhile  */
    const pidFile = serviceFile(opts.port, "pid")
    let stopping  = false
    let tunnel    = null as Tunnel | null
    const stop = async (reason: string): Promise<void> => {
        if (stopping)
            return
        stopping = true
        log(`${reason}, stopping`)
        tunnel?.close()
        await server.stop({ timeout: 1000 }).catch(() => {})
        fs.rmSync(tempDir, { recursive: true, force: true })
        if (fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim() === String(process.pid))
            fs.rmSync(pidFile, { force: true })
        process.exit(0)
    }
    for (const signal of [ "SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT" ] as const)
        process.on(signal, () => { stop(`received ${signal}`).catch(() => {}) })

    /*  start the service and record its process in its PID file (for "sketchbook service stop")  */
    await server.start()
    fs.mkdirSync(path.dirname(pidFile), { recursive: true })
    fs.writeFileSync(pidFile, `${process.pid}\n`)
    process.title = `sketchbook service (${opts.addr}:${opts.port})`
    log(`listening on ${opts.addr}:${opts.port}${tls ? " (TLS)" : ""}`)
    log(`scopes: temp ${tempDir}, user ${userDir}, project ${projectDir ?? "(none)"}`)

    /*  signal the readiness to the spawning "sketchbook service start" over IPC (if any)  */
    if (process.connected)
        process.send?.("ready", undefined, undefined, () => {})

    /*  renew the Let's Encrypt certificate at its renewal time (retrying hourly on failure)
        and swap it into the running listener, which keeps the existing connections  */
    if (certificate !== null) {
        const renew = (at: Date): void => {
            setTimeout(() => {
                letsencrypt(opts.addr, domains).then((renewed) => {
                    (server.listener as unknown as TLSServer).setSecureContext({ cert: renewed.cert, key: renewed.key })
                    log(`letsencrypt: certificate renewed, valid until ${renewed.expires.toISOString()}`)
                    renew(renewed.renewAt)
                }).catch((err: unknown) => {
                    log(`letsencrypt: renewal failed: ${err instanceof Error ? err.message : String(err)}, retrying in 1h`)
                    renew(new Date(Date.now() + 60 * 60 * 1000))
                })
            }, Math.max(at.getTime() - Date.now(), 0)).unref()
        }
        renew(certificate.renewAt)
    }

    /*  expose the service through a pipenet tunnel (where "/mcp" and "/api" stay local due to their
        "Host" check without a token), re-establishing it with increasing delay once it fails
        (where a local TLS endpoint is accepted with any certificate, as it is just the loopback)  */
    if (opts.tunnel) {
        const host      = opts.tunnelServer.includes("://") ? opts.tunnelServer : `https://${opts.tunnelServer}`
        const localHost = opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr
        let delay = 1000
        const retry = (reason: string): void => {
            if (stopping)
                return
            log(`tunnel: ${reason}, re-establishing in ${delay / 1000}s`)
            setTimeout(establish, delay)
            delay = Math.min(delay * 2, 60 * 1000)
        }
        const establish = (): void => {
            if (stopping)
                return
            pipenet({ port: opts.port, host, subdomain: opts.tunnelName, localHost,
                localHttps: tls !== undefined, allowInvalidCert: tls !== undefined }).then((established) => {
                if (stopping) {
                    established.close()
                    return
                }
                tunnel = established
                delay  = 1000
                log(`tunnel: established at ${established.url}`)
                if (opts.tunnelName && !(established.url ?? "").includes(`//${opts.tunnelName}.`))
                    log(`tunnel: WARNING: requested name "${opts.tunnelName}" not granted`)

                /*  the tunnel reports only the loss of its connection to the
                    tunnel server, so drop it and establish a fresh one  */
                established.on("error", (err: Error) => {
                    if (tunnel !== established)
                        return
                    tunnel = null
                    established.close()
                    retry(`failed: ${err.message}`)
                })
            }).catch((err: unknown) => {
                retry(`failed: ${err instanceof Error ? err.message : String(err)}`)
            })
        }
        log(`tunnel: establishing via ${host}`)
        establish()
    }

    /*  stop the service after the idle timeout  */
    if (opts.timeout > 0) {
        setInterval(() => {
            if (!stopping && inFlight === 0 && peers === 0 && Date.now() - lastActivity > opts.timeout * 1000)
                stop("idle timeout reached").catch(() => {})
        }, Math.min(opts.timeout * 1000, 60 * 1000)).unref()
    }
}

