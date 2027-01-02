/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as net                          from "node:net"
import * as tls                          from "node:tls"
import * as http                         from "node:http"
import * as https                        from "node:https"
import * as crypto                       from "node:crypto"
import type { Duplex }                   from "node:stream"

import { ClientManager }                 from "pipenet/server"
import type { TunnelServer }             from "pipenet/server"
import { Option }                        from "commander"
import type { Command }                  from "commander"

import { parseInteger, collect }         from "./sketchbook-util-cli.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"

/*  the default TCP port of the tunnel connections  */
const TUNNEL_PORT = 41235

/*  the default landing page of the tunnel server  */
const LANDING = "https://sketchbook.tools"

/*  the syntax of a tunnel name (as of pipenet)  */
const TUNNEL_NAME = /^(?:[a-z0-9][a-z0-9-]{4,63}[a-z0-9]|[a-z0-9]{4,63})$/

/*  the bucket of failed authentication attempts, refilled by one every 6 seconds, globally
    (as source addresses are cheap to vary), so guessing the token is limited to a burst of 20
    and then 10 attempts per minute  */
const ATTEMPTS_MAX    = 20
const ATTEMPTS_REFILL = 6 * 1000

/*  determine the tunnel name of a host through a sub-domain of the domains
    (empty for the domains themselves, undefined for a foreign host)  */
const tunnelOf = (domains: string[], host: string | undefined): string | undefined => {
    const hostname = (host ?? "").toLowerCase().replace(/:\d+$/, "")
    for (const domain of domains) {
        if (hostname === domain)
            return ""
        if (hostname.endsWith(`.${domain}`))
            return hostname.slice(0, -(domain.length + 1))
    }
    return undefined
}

/*  the options of the tunnel server: the IP address and TCP port of its HTTP(S) endpoint
    and of its tunnel connections, its DNS names (of the tunnels below them), the token
    required on the registration of a tunnel, the optional TLS certificate/key files,
    whether its tunnel URLs are HTTPS (implied by TLS, e.g. behind a reverse proxy),
    and its landing page  */
export interface TunnelOptions {
    addr:       string
    port?:      number
    tunnelPort: number
    domain:     string[]
    token:      string
    tlsCert?:   string
    tlsKey?:    string
    secure:     boolean
    landing:    string
}

/*  the tunnel command of SketchBook  */
export class SketchbookCmdTunnel {
    /*  register the CLI command "tunnel", serving a pipenet tunnel server in the foreground  */
    static register (command: Command): void {
        command
            .option("-a, --addr <addr>", "IP address to listen on", "0.0.0.0")
            .option("-p, --port <port>", "TCP port of the HTTP(S) endpoint (default: 80, or 443 with TLS)",
                parseInteger(1, 65535))
            .option("-P, --tunnel-port <port>", "TCP port of the tunnel connections",
                parseInteger(1, 65535), TUNNEL_PORT)
            .requiredOption("-d, --domain <domain>", "DNS name of the tunnel server, " +
                "with the tunnels as its sub-domains (repeatable)", collect)
            .addOption(new Option("-k, --token <token>", "authentication token required on the registration of a tunnel")
                .env("SKETCHBOOK_TUNNEL_TOKEN").makeOptionMandatory())
            .option("-C, --tls-cert <file>", "TLS certificate file (PEM, for the domains and their sub-domains)")
            .option("-K, --tls-key <file>", "TLS private key file (PEM) for serving HTTPS")
            .option("-s, --secure", "announce HTTPS tunnel URLs (e.g. behind a TLS-terminating reverse proxy)", false)
            .option("--no-secure", "announce HTTP tunnel URLs (unless serving HTTPS)")
            .option("-l, --landing <url>", "landing page of the tunnel server", LANDING)
            .action(async (opts: TunnelOptions) => {
                await SketchbookCmdTunnel.serve(opts)
            })
    }

    /*  create the server of the tunnel connections, encrypted through TLS-PSK with the tunnel name
        as identity and its secret as key, accepting one only with the secret tunnel id
        "<name>:<hmac>" as its first line (within 5 seconds), passing it with its remaining data
        to the handler of its tunnel  */
    private static connectionServer (handlers: Map<string, (socket: net.Socket) => void>,
        secret: (name: string) => Buffer): tls.Server {
        const server = tls.createServer({
            minVersion:       "TLSv1.3",
            handshakeTimeout: 5 * 1000,
            pskCallback:      (socket, identity) => handlers.has(identity) ? secret(identity) : null
        }, (socket) => {
            let buffer   = Buffer.alloc(0)
            const timer  = setTimeout(() => { socket.destroy() }, 5 * 1000)
            const onData = (data: Buffer): void => {
                buffer = Buffer.concat([ buffer, data ])
                const eol = buffer.indexOf("\n")
                if (eol < 0) {
                    if (buffer.length > 256)
                        socket.destroy()
                    return
                }
                clearTimeout(timer)
                socket.off("data", onData)
                const [ name, mac ] = buffer.subarray(0, eol).toString("utf8").trim().split(":")
                const given   = Buffer.from(mac ?? "", "base64url")
                const handler = handlers.get(name)
                if (handler === undefined || given.length !== 32 || !crypto.timingSafeEqual(given, secret(name))) {
                    log.write("warning", `tunnel: rejected connection from ${socket.remoteAddress ?? "?"}`)
                    socket.destroy()
                    return
                }
                if (eol + 1 < buffer.length)
                    socket.unshift(buffer.subarray(eol + 1))
                handler(socket)
            }
            socket.on("data", onData)

            /*  ignore connection errors (e.g., resets), as the socket closes on them anyway  */
            socket.on("error", () => {})
            socket.on("close", () => { clearTimeout(timer) })
        })

        /*  report the connections failing the TLS handshake (e.g., plaintext or with a wrong key)  */
        server.on("tlsClientError", (err: NodeJS.ErrnoException, socket: tls.TLSSocket) => {
            log.write("warning", `tunnel: rejected connection from ${socket.remoteAddress ?? "?"} ` +
                `(${err.code ?? err.message})`)
        })
        return server
    }

    /*  create the handler of a request of the tunnel server itself: redirect to the landing page, or
        (with the token only, throttled on failures of a presented one) register a tunnel ("/?new"
        or "/<name>") or report the status ("/api/status")  */
    private static controlHandler (opts: TunnelOptions, manager: ClientManager, domains: string[], scheme: string,
        secret: (name: string) => Buffer): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> {
        /*  the token, compared through hashes in constant time  */
        const digest      = (data: string): Buffer => crypto.createHash("sha256").update(data).digest()
        const tokenDigest = digest(`Bearer ${opts.token}`)

        /*  determine whether failed authentication attempts are left, after refilling the bucket  */
        let attempts = ATTEMPTS_MAX
        let refilled = Date.now()
        const available = (): boolean => {
            const now = Date.now()
            if (attempts >= ATTEMPTS_MAX)
                refilled = now
            else {
                const refill = Math.floor((now - refilled) / ATTEMPTS_REFILL)
                attempts = Math.min(attempts + refill, ATTEMPTS_MAX)
                refilled += refill * ATTEMPTS_REFILL
            }
            return attempts > 0
        }

        /*  answer the request  */
        return async (req, res) => {
            const url  = new URL(req.url ?? "/", "http://localhost")
            const json = (status: number, body: unknown): void => {
                res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body))
            }
            if (url.pathname === "/" && !url.searchParams.has("new")) {
                res.writeHead(302, { Location: opts.landing }).end()
                return
            }

            /*  reject a request without any token unthrottled, so scanner noise never locks out
                the registrations, as only a presented token can be a guess  */
            if (req.headers.authorization === undefined) {
                json(401, { message: "missing token" })
                return
            }
            if (!available()) {
                res.writeHead(429, { "Content-Type": "application/json", "Retry-After": String(ATTEMPTS_REFILL / 1000) })
                    .end(JSON.stringify({ message: "too many failed authentications" }))
                return
            }
            if (!crypto.timingSafeEqual(digest(req.headers.authorization), tokenDigest)) {
                log.write("warning", `tunnel: rejected registration from ${req.socket.remoteAddress ?? "?"}`)
                if (--attempts === 0)
                    log.write("warning", "tunnel: too many failed authentications, throttling")
                json(401, { message: "invalid token" })
                return
            }
            if (url.pathname === "/api/status") {
                json(200, { tunnels: manager.stats.tunnels })
                return
            }
            const requested = url.pathname === "/" ? undefined : url.pathname.slice(1)
            if (requested !== undefined && !TUNNEL_NAME.test(requested)) {
                json(403, { message: "invalid tunnel name" })
                return
            }
            const host = req.headers.host ?? domains[0]
            const info = await manager.newClient(requested, "", host.replace(/:\d+$/, ""))
            const link = `${scheme}://${info.id}.${host}`
            json(200, { id: `${info.id}:${secret(info.id).toString("base64url")}`, url: link,
                port: opts.tunnelPort, maxConnCount: info.maxConnCount, sharedTunnel: true, tls: true })
        }
    }

    /*  serve the pipenet tunnel server, which (unlike the one of pipenet) requires the token on
        the registration of a tunnel and accepts only the tunnel connections of the registrant,
        as it hands out a secret tunnel id "<name>:<hmac>" on registration, which the (patched)
        pipenet client sends on its tunnel connections, instead of the public tunnel name, and
        which keys their encryption through TLS-PSK, announced by "tls" on registration  */
    static async serve (opts: TunnelOptions): Promise<void> {
        /*  reject an empty token, which no registration could reliably present  */
        if (opts.token === "")
            throw new Error("token must not be empty")

        /*  serve over HTTPS if both TLS certificate and key are given  */
        if ((opts.tlsCert === undefined) !== (opts.tlsKey === undefined))
            throw new Error("TLS requires both certificate and key")
        const credentials = opts.tlsCert !== undefined && opts.tlsKey !== undefined ?
            { cert: fs.readFileSync(opts.tlsCert), key: fs.readFileSync(opts.tlsKey) } : undefined
        const port    = opts.port ?? (credentials !== undefined ? 443 : 80)
        const scheme  = credentials !== undefined || opts.secure ? "https" : "http"
        const domains = opts.domain.map((domain) => domain.toLowerCase())

        /*  the secret of a tunnel name (keyed per process, so a restart invalidates all tunnels)  */
        const key    = crypto.randomBytes(32)
        const secret = (name: string): Buffer => crypto.createHmac("sha256", key).update(name).digest()

        /*  the handlers of the tunnel connections per tunnel name, registered by the
            tunnels of the client manager (as a stand-in for the shared tunnel server of pipenet)  */
        const handlers = new Map<string, (socket: net.Socket) => void>()
        const registry = {
            registerHandler:   (name: string, handler: (socket: net.Socket) => void) => { handlers.set(name, handler) },
            unregisterHandler: (name: string) => { handlers.delete(name) }
        }
        const manager = new ClientManager({
            maxTcpSockets:   10,
            tunnelServer:    registry as unknown as TunnelServer,
            onTunnelCreated: (tunnel) => { log.write("info", `tunnel: created: ${tunnel.id}`) },
            onTunnelClosed:  (tunnel) => { log.write("info", `tunnel: closed: ${tunnel.id}`) }
        })

        /*  accept the tunnel connections of the registered tunnels only  */
        const tunnels = SketchbookCmdTunnel.connectionServer(handlers, secret)

        /*  answer a request of the tunnel server itself  */
        const control = SketchbookCmdTunnel.controlHandler(opts, manager, domains, scheme, secret)

        /*  route a request through its tunnel, or else to the tunnel server itself  */
        const server = credentials !== undefined ? https.createServer(credentials) : http.createServer()
        server.on("request", (req, res) => {
            const name = tunnelOf(domains, req.headers.host)
            if (name === "") {
                control(req, res).catch((err: unknown) => {
                    log.write("error", `tunnel: ${errorMessage(err)}`)
                    if (!res.headersSent)
                        res.writeHead(500).end()
                })
                return
            }
            const client = name !== undefined ? manager.getClient(name) : undefined
            if (client === undefined)
                res.writeHead(404).end("404")
            else
                client.handleRequest(req, res)
        })
        server.on("upgrade", (req: http.IncomingMessage, socket: Duplex) => {
            const name   = tunnelOf(domains, req.headers.host)
            const client = name ? manager.getClient(name) : undefined
            if (client === undefined)
                socket.destroy()
            else
                client.handleUpgrade(req, socket)
        })

        /*  listen for the tunnel connections and the requests  */
        await new Promise<void>((resolve, reject) => {
            tunnels.once("error", reject).listen(opts.tunnelPort, opts.addr, resolve)
        })
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject).listen(port, opts.addr, resolve)
        })
        process.title = `sketchbook tunnel (${opts.addr}:${port})`
        log.write("info", `tunnel: listening on ${opts.addr}:${port}${credentials !== undefined ? " (TLS)" : ""} ` +
            `for ${domains.join(", ")}, and on ${opts.addr}:${opts.tunnelPort} for tunnel connections (TLS-PSK)`)

        /*  stop on termination signals  */
        for (const signal of [ "SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT" ] as const)
            process.on(signal, () => {
                log.write("info", `tunnel: received ${signal}, stopping`)
                server.close()
                tunnels.close()
                process.exit(0)
            })
    }
}

