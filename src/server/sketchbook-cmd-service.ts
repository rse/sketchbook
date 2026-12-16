/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                           from "node:fs"
import * as crypto                       from "node:crypto"
import * as https                        from "node:https"
import * as os                           from "node:os"
import * as path                         from "node:path"
import { spawn }                         from "node:child_process"
import type { ChildProcess }             from "node:child_process"
import { fileURLToPath }                 from "node:url"
import { setTimeout as sleep }           from "node:timers/promises"
import { json }                          from "node:stream/consumers"

import Hapi                              from "@hapi/hapi"
import Inert                             from "@hapi/inert"
import HAPIWebSocket                     from "hapi-plugin-websocket"
import tmp                               from "tmp"
import chalk                             from "chalk"
import QRCode                            from "qrcode"
import { Option }                        from "commander"
import type { Command }                  from "commander"

import { clientHash }                    from "../common/sketchbook-common.js"
import type { Info }                     from "../common/sketchbook-common.js"
import { SketchBook }                    from "./sketchbook-api.js"
import { projectDirOf }                  from "./sketchbook-api-store.js"
import { registerMcp }                   from "./sketchbook-service-mcp.js"
import { registerRest }                  from "./sketchbook-service-rest.js"
import { ServiceAuth }                   from "./sketchbook-service-auth.js"
import { ServiceShares, shareOf }        from "./sketchbook-service-share.js"
import { sessionResolver, sessionId }    from "./sketchbook-service-session.js"
import { acme }                          from "./sketchbook-util-acme.js"
import type { Certificate }              from "./sketchbook-util-acme.js"
import { AGENT_TOOLS, agentAvailable }   from "./sketchbook-util-agent.js"
import type { AgentTool }                from "./sketchbook-util-agent.js"
import { parseInteger, collect, tokenOption, tunnelHeaderOption,
    tunnelTokenOption, tunnelHeaders,
    writeStdout }                        from "./sketchbook-util-cli.js"
import { flagsVar }                      from "./sketchbook-util-env.js"
import { log, errorMessage }             from "./sketchbook-util-log.js"
import { PipenetTunnel, TUNNEL_SERVER }  from "./sketchbook-util-pipenet.js"

/*  the default IP address and TCP port the service listens on  */
export const SERVICE_ADDR = "127.0.0.1"
export const SERVICE_PORT = 41234

/*  the options of the service: the IP address and TCP port to listen on,
    the inactivity in seconds after which it stops itself (0: never),
    the pipenet tunnel (enabled, server, optional requested name, and headers and token of its registration),
    the optional token required on "/mcp" and "/api", the optional TLS certificate/key files,
    the Let's Encrypt certificate (enabled and optional additional DNS names),
    the optional directories of the shelves "temp", "user", and "project",
    and the agent tool of the AI generation  */
export interface ServiceOptions {
    addr:               string
    port:               number
    timeout:            number
    tunnel:             boolean
    tunnelServer:       string
    tunnelName?:        string
    tunnelHeader?:      string[]
    tunnelToken?:       string
    token?:             string
    tlsCert?:           string
    tlsKey?:            string
    letsencrypt:        boolean
    letsencryptDomain?: string[]
    tempDir?:           string
    userDir?:           string
    projectDir?:        string
    agent:              AgentTool
}

/*  the options of a local service to reach or start on the fly  */
export type ServiceRef = Pick<ServiceOptions,
    "addr" | "port" | "tunnel" | "tunnelServer" | "tunnelName" | "tunnelHeader" | "tunnelToken" | "token">

/*  the state of a service: answering ("running"), answered by another service ("foreign"),
    accepting but not answering in time ("unresponsive"), or not accepting at all ("absent"),
    and its description  */
export type ServiceState = "running" | "foreign" | "unresponsive" | "absent"
export const SERVICE_STATE_TEXT: Readonly<Record<ServiceState, string>> = {
    running:      "running",
    foreign:      "occupied by foreign service",
    unresponsive: "not responding",
    absent:       "not running"
}

/*  create the CLI options of the IP address and TCP port of the service, falling
    back to the environment variables "SKETCHBOOK_ADDR" and "SKETCHBOOK_PORT"  */
export const addrOption = (description: string): Option =>
    new Option("-a, --addr <addr>", description).env("SKETCHBOOK_ADDR").default(SERVICE_ADDR)
export const portOption = (description: string): Option =>
    new Option("-p, --port <port>", description).env("SKETCHBOOK_PORT")
        .argParser(parseInteger(1, 65535)).default(SERVICE_PORT)

/*  the IP address and TCP port of the service without CLI options, taken from
    the environment variables "SKETCHBOOK_ADDR" and "SKETCHBOOK_PORT" (if set)  */
export const serviceAddress = (): Pick<ServiceOptions, "addr" | "port"> => ({
    addr: process.env.SKETCHBOOK_ADDR ?? SERVICE_ADDR,
    port: process.env.SKETCHBOOK_PORT !== undefined ?
        parseInteger(1, 65535)(process.env.SKETCHBOOK_PORT) : SERVICE_PORT
})

/*  the inactivity in seconds after which an on-the-fly started service stops itself  */
const IDLE_TIMEOUT = 30 * 60

/*  the time in milliseconds "service {start,restart}" awaits the tunnel of a started service,
    and its notices on a tunnel not yet established or absent from an already running service  */
const TUNNEL_WAIT    = 10 * 1000
const TUNNEL_PENDING = "sketchbook: service tunnel: not established yet (still trying in the background)\n"
const TUNNEL_ABSENT  = "sketchbook: service tunnel: not established (if the running service was started " +
    "without option \"--tunnel\", apply it with \"sketchbook service restart\")\n"

/*  determine whether the terminal of stdout can show QR-Codes: an interactive one with colors
    (for dark modules on a light background in any theme) and the Unicode block characters
    (not the Linux console, and no explicitly set locale other than UTF-8)  */
const terminalQr = (): boolean =>
    process.stdout.isTTY === true && chalk.level > 0 && (process.platform !== "win32" ?
        process.env.TERM !== "linux"
        && /^$|utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || "") :
        process.env.WT_SESSION !== undefined
        || process.env.TERM_PROGRAM === "vscode"
        || process.env.TERMINAL_EMULATOR === "JetBrains-JediTerm"
        || [ "xterm-256color", "alacritty" ].includes(process.env.TERM ?? ""))

/*  render QR-Codes for the terminal, each with its label above, side by side if they fit
    its width, else among each other, else not at all (also if one exceeds its height), where two
    vertically adjacent modules share one character (the upper half block, colored as both)  */
const terminalQrCodes = (codes: { label: string, url: string }[]): string => {
    const quiet  = 2
    const blocks = codes.map(({ label, url }) => {
        const modules = QRCode.create(url, { errorCorrectionLevel: "L" }).modules
        const width   = modules.size + 2 * quiet
        const dark    = (row: number, col: number): boolean =>
            row >= 0 && row < modules.size && col >= 0 && col < modules.size && modules.get(row, col) === 1
        const lines   = [ chalk.bold(label.padStart(Math.floor((width + label.length) / 2)).padEnd(width)), " ".repeat(width) ]
        for (let row = -quiet; row < modules.size + quiet; row += 2) {
            let line = ""
            for (let col = -quiet; col < modules.size + quiet; col++)
                line += (dark(row, col) ? chalk.black : chalk.whiteBright)[dark(row + 1, col) ? "bgBlack" : "bgWhiteBright"]("▀")
            lines.push(line)
        }
        return { width, lines }
    })
    const gap     = 4
    const columns = process.stdout.columns
    const height  = Math.max(...blocks.map((block) => block.lines.length))
    if (blocks.length === 0 || !(height < process.stdout.rows))
        return ""
    else if (blocks.reduce((sum, block) => sum + block.width, gap * (blocks.length - 1)) <= columns) {
        const lines = Array.from({ length: height }, (_, i) =>
            blocks.map((block) => block.lines[i] ?? " ".repeat(block.width)).join(" ".repeat(gap)))
        return "\n" + lines.join("\n") + "\n\n"
    }
    else if (Math.max(...blocks.map((block) => block.width)) <= columns)
        return blocks.map((block) => "\n" + block.lines.join("\n") + "\n").join("") + "\n"
    else
        return ""
}

/*  the environment variable marking the detached "sketchbook service start" to serve itself  */
const SERVE_ENV = "SKETCHBOOK_SERVICE_SERVE"

/*  the environment variable with the default options of "service start", which "service start"
    and "service restart" empty before starting the service detached (instead of removing it, which
    would let it be reloaded from the environment file), as their options are already complete,
    while the service started on the fly by "open" or "mcp" still applies them  */
const START_FLAGS = flagsVar([ "service", "start" ])

/*  the URL of an endpoint of the service, reached through a loopback
    address when the service listens on all interfaces  */
export const serviceUrl = (opts: Pick<ServiceOptions, "addr" | "port">, endpoint: string): URL => {
    const host = opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr
    return new URL(`http://${host.includes(":") ? `[${host}]` : host}:${opts.port}${endpoint}`)
}

/*  the log file, the PID file, the key file, the token file, or the shares file of the service on a port  */
const serviceFile = (port: number, kind: "log" | "pid" | "key" | "token" | "shares"): string =>
    path.join(os.homedir(), ".sketchbook", `service-${port}.${kind}`)

/*  the local key of the service on a port (null if not yet created), readable only by its user,
    by which local clients of this user prove their locality (header "Sketchbook-Key")  */
const LOCAL_KEY = /^[A-Za-z0-9_-]{43}$/
export const serviceKey = (port: number): string | null => {
    try {
        const key = fs.readFileSync(serviceFile(port, "key"), "utf8").trim()
        return LOCAL_KEY.test(key) ? key : null
    }
    catch (_err: unknown) {
        return null
    }
}

/*  the generated token of the service on a port, required while it is exposed without a given
    token, readable only by its user, and created only once (exclusively, so concurrently started
    services agree on it, and persistently, so its session cookies survive restarts)  */
const serviceToken = (port: number): string => {
    const tokenFile = serviceFile(port, "token")
    const token     = crypto.randomBytes(32).toString("base64url")
    try {
        fs.mkdirSync(path.dirname(tokenFile), { recursive: true })
        fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600, flag: "wx" })
        fs.chmodSync(tokenFile, 0o600)
        log.write("info", `service: token: generated into "${tokenFile}"`)
        return token
    }
    catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST")
            throw err
    }
    const existing = fs.readFileSync(tokenFile, "utf8").trim()
    if (!LOCAL_KEY.test(existing))
        throw new Error(`invalid token file "${tokenFile}"`)
    return existing
}

/*  the headers of a client controlling the local service: its local key and the token (if any)  */
const controlHeaders = (opts: Pick<ServiceOptions, "port" | "token">): Record<string, string> => {
    const key = serviceKey(opts.port)
    return { ...(key !== null ? { "Sketchbook-Key": key } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }
}

/*  probe the service over HTTPS (as a TLS service closes a plain HTTP connection), without
    verifying its certificate, as the probe carries no secrets (null if not answering)  */
const probeTls = (opts: Pick<ServiceOptions, "addr" | "port">): Promise<ServiceState | null> =>
    new Promise((resolve) => {
        const url     = serviceUrl(opts, "/probe")
        url.protocol  = "https:"
        const request = https.get(url, { rejectUnauthorized: false, timeout: 2000 }, (response) => {
            json(response).then((data) => {
                const service = (data as { service?: unknown } | null)?.service
                resolve(response.statusCode === 200 && service === "sketchbook" ? "running" : "foreign")
            }, () => { resolve("foreign") })
        })
        request.on("timeout", () => { request.destroy(new Error("probe timeout")) })
        request.on("error", () => { resolve(null) })
    })

/*  determine the TLS setup of the service: none, the given certificate and key files,
    or a Let's Encrypt certificate (which needs port 80 for its HTTP-01 challenge)  */
const serviceTls = async (opts: ServiceOptions): Promise<{ certificate: Certificate | null, tls: https.ServerOptions | undefined }> => {
    if ((opts.tlsCert === undefined) !== (opts.tlsKey === undefined))
        throw new Error("TLS requires both certificate and key")
    if (opts.letsencrypt && opts.tlsCert !== undefined)
        throw new Error("Let's Encrypt excludes TLS certificate and key")
    if (opts.letsencrypt && opts.port === 80)
        throw new Error("Let's Encrypt excludes port 80, as its HTTP-01 challenge needs it")
    if (!opts.letsencrypt && opts.letsencryptDomain !== undefined)
        throw new Error("Let's Encrypt domains require Let's Encrypt")
    const certificate = opts.letsencrypt ? await acme(opts.addr, opts.letsencryptDomain ?? []) : null
    if (certificate !== null)
        log.write("info", `service: acme: certificate valid until ${certificate.expires.toISOString()}`)
    const tls = certificate !== null ?
        { cert: certificate.cert, key: certificate.key } :
        opts.tlsCert !== undefined && opts.tlsKey !== undefined ?
            { cert: fs.readFileSync(opts.tlsCert), key: fs.readFileSync(opts.tlsKey) } :
            undefined
    return { certificate, tls }
}

/*  renew a Let's Encrypt certificate at its renewal time (retrying hourly on failure)
    and swap it into a running TLS listener, which keeps the existing connections  */
const renewCertificate = (listener: https.Server, addr: string, domains: string[], at: Date): void => {
    setTimeout(() => {
        /*  re-arm the timer until the renewal time, as its delay is limited to about 24.8 days  */
        if (Date.now() < at.getTime()) {
            renewCertificate(listener, addr, domains, at)
            return
        }
        acme(addr, domains).then((renewed) => {
            listener.setSecureContext({ cert: renewed.cert, key: renewed.key })
            log.write("info", `service: acme: certificate renewed, valid until ${renewed.expires.toISOString()}`)
            renewCertificate(listener, addr, domains, renewed.renewAt)
        }).catch((err: unknown) => {
            log.write("warning", `service: acme: renewal failed: ${errorMessage(err)}, retrying in 1h`)
            renewCertificate(listener, addr, domains, new Date(Date.now() + 60 * 60 * 1000))
        })
    }, Math.min(Math.max(at.getTime() - Date.now(), 0), 2 ** 31 - 1)).unref()
}

/*  add the CLI options of the backing service to a command starting it  */
const serviceOptions = (command: Command): Command => command
    .addOption(addrOption("IP address to listen on"))
    .addOption(portOption("TCP port to listen on"))
    .option("-t, --timeout <seconds>", "stop after <seconds> of inactivity (0: never)", parseInteger(0, 2 ** 31), 0)
    .option("-T, --tunnel", "expose the service through a pipenet tunnel", false)
    .option("--no-tunnel", "do not expose the service through a pipenet tunnel")
    .option("-S, --tunnel-server <server>", "pipenet tunnel server", TUNNEL_SERVER)
    .option("-N, --tunnel-name <name>", "requested pipenet tunnel name")
    .addOption(tunnelHeaderOption("HTTP header \"<name>: <value>\" of the pipenet tunnel registration (repeatable)"))
    .addOption(tunnelTokenOption("token of the pipenet tunnel registration (as of \"sketchbook tunnel\")"))
    .addOption(tokenOption("authentication token required on the MCP and API endpoints"))
    .option("-C, --tls-cert <file>", "TLS certificate file (PEM) for serving HTTPS")
    .option("-K, --tls-key <file>", "TLS private key file (PEM) for serving HTTPS")
    .option("-L, --letsencrypt", "serve HTTPS with a Let's Encrypt certificate for the (public) IP address", false)
    .option("--no-letsencrypt", "do not serve HTTPS with a Let's Encrypt certificate")
    .option("-D, --letsencrypt-domain <domain>", "additional DNS name of the Let's Encrypt certificate (repeatable)", collect)
    .option("--temp-dir <dir>", "base directory of the shelves \"T-<session>\", removed on stop (default: unique temporary directory)")
    .option("--user-dir <dir>", "directory of the shelf \"user\" (default: \"$HOME/.sketchbook/\")")
    .option("--project-dir <dir>", "directory of the shelf \"project\" for all sessions (default: \"<git-root>/.sketchbook/\" per session)")
    .addOption(new Option("--agent <tool>", "agent tool of the AI generation of the rich client (enabled if found in \"$PATH\")")
        .choices(AGENT_TOOLS).default("claude"))

/*  add the CLI option of a command controlling the service to print only errors, where its
    reports are skipped and its log level is lowered (not the one of a detached service)  */
const quietOptions = (command: Command): Command => command
    .option("-q, --quiet", "print only errors, no informational outputs", false)
    .option("--no-quiet", "print also informational outputs")
const quietly = (opts: { quiet: boolean }): boolean => {
    if (opts.quiet)
        log.logLevel("error")
    return opts.quiet
}

/*  the service command of SketchBook  */
export class SketchbookCmdService {
    /*  register the CLI sub-commands "start", "stop", "restart", and "status" of command "service"  */
    static register (command: Command): void {
        /*  the start command starts the backing service detached (or runs it in the foreground),
            serving HTTP endpoints for the web and the MCP tools over HTTP, where the
            detached service is this command again, marked through the environment  */
        quietOptions(serviceOptions(command.command("start")
            .description("start the SketchBook backing service over HTTP (or run it in the foreground)")
            .option("-f, --foreground", "run the service in the foreground, logging to the terminal", false)
            .option("--no-foreground", "start the service detached, logging into its log file")))
            .action(async (opts: ServiceOptions & { foreground: boolean, quiet: boolean }) => {
                const quiet = quietly(opts)
                if (opts.foreground || process.env[SERVE_ENV] === "1") {
                    Reflect.deleteProperty(process.env, SERVE_ENV)
                    await SketchbookCmdService.serve(opts)
                }
                else {
                    process.env[START_FLAGS] = ""
                    const started  = await SketchbookCmdService.start(opts)

                    /*  warn about an unhonored token of an already running service (but not about
                        its tunnel, as reported below)  */
                    if (!started)
                        await SketchbookCmdService.unhonored({ ...opts, tunnel: false })
                    if (quiet)
                        return
                    const tunneled = !opts.tunnel || await SketchbookCmdService.tunneled(opts, started ? TUNNEL_WAIT : 0)
                    await writeStdout(`sketchbook: service on ${opts.addr}:${opts.port}: ${started ? "started" : "already running"}\n` +
                        await SketchbookCmdService.endpoints(opts, true) +
                        (tunneled ? "" : started ? TUNNEL_PENDING : TUNNEL_ABSENT))
                }
            })

        /*  the stop command stops a running backing service  */
        quietOptions(command.command("stop")
            .description("stop the running SketchBook backing service")
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service")))
            .action(async (opts: Pick<ServiceOptions, "addr" | "port"> & { quiet: boolean }) => {
                const quiet   = quietly(opts)
                const stopped = await SketchbookCmdService.stop(opts)
                if (!quiet)
                    await writeStdout(`sketchbook: service on ${opts.addr}:${opts.port}: ${stopped ? "stopped" : "not running"}\n`)
            })

        /*  the restart command stops a running backing service and starts it detached again,
            with the given options (as the options of the running service are not known)  */
        quietOptions(serviceOptions(command.command("restart")
            .description("restart the SketchBook backing service over HTTP (detached)")))
            .action(async (opts: ServiceOptions & { quiet: boolean }) => {
                const quiet = quietly(opts)
                process.env[START_FLAGS] = ""
                const stopped  = await SketchbookCmdService.restart(opts)
                if (quiet)
                    return
                const tunneled = !opts.tunnel || await SketchbookCmdService.tunneled(opts, TUNNEL_WAIT)
                await writeStdout(`sketchbook: service on ${opts.addr}:${opts.port}: ${stopped ? "restarted" : "started"}\n` +
                    await SketchbookCmdService.endpoints(opts, true) +
                    (tunneled ? "" : TUNNEL_PENDING))
            })

        /*  the status command reports whether the backing service is running, plus its MCP
            endpoints (with exit code 0 if it is running, else 1)  */
        command.command("status")
            .description("report the status of the SketchBook backing service")
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(tokenOption("authentication token of the service"))
            .action(async (opts: Pick<ServiceOptions, "addr" | "port" | "token">) => {
                const state = await SketchbookCmdService.status(opts)
                await writeStdout(`sketchbook: service on ${opts.addr}:${opts.port}: ${SERVICE_STATE_TEXT[state]}\n` +
                    (state === "running" ? await SketchbookCmdService.endpoints(opts) : ""))
                if (state !== "running")
                    process.exit(1)
            })
    }

    /*  run the SketchBook backing service, serving the HTTP endpoints for the web
        and the SketchBook MCP tools over Streamable HTTP for the "sketchbook mcp" bridge  */
    static async serve (opts: ServiceOptions): Promise<void> {
        /*  serve over HTTPS if both TLS certificate and key are given,
            or with a Let's Encrypt certificate  */
        const domains              = opts.letsencryptDomain ?? []
        const { certificate, tls } = await serviceTls(opts)

        /*  determine the shelf directories (where the default temporary directory is removed
            on exit in any case), where an explicitly given project directory pins the shelf
            "project" for all sessions, and create the shared SketchBook instance on them  */
        tmp.setGracefulCleanup()
        const tempDir    = path.resolve(opts.tempDir ?? tmp.dirSync({ prefix: "sketchbook-", unsafeCleanup: true }).name)
        const userDir    = path.resolve(opts.userDir ?? path.join(os.homedir(), ".sketchbook"))
        const projectDir = opts.projectDir !== undefined ? path.resolve(opts.projectDir) : projectDirOf(process.cwd())
        const sketchbook = new SketchBook({ temp: tempDir, user: userDir, project: projectDir })

        /*  determine the agent tool of the AI generation, available only if found in the "$PATH"  */
        const agent = await agentAvailable(opts.agent) ? opts.agent : null
        log.write("info", `service: agent: ${agent !== null ? `"${agent}" available` : `"${opts.agent}" not found (AI generation disabled)`}`)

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
            attacks from browser pages (the bridge connects through a loopback address), plus,
            for a wildcard address, the external addresses (of which the direct URL is one)  */
        const wildcard     = opts.addr === "0.0.0.0" || opts.addr === "::"
        const externals    = wildcard ? Object.values(os.networkInterfaces())
            .flatMap((ifaces) => ifaces ?? []).filter((iface) => !iface.internal).map((iface) => iface.address) : []
        const defaultPort  = opts.port === (tls !== undefined ? 443 : 80)
        const allowedHosts = new Set([ "localhost", "127.0.0.1", "[::1]",
            ...[ opts.addr, ...externals ].map((addr) => addr.includes(":") ? `[${addr}]` : addr), ...domains ]
            .map((host) => host.toLowerCase())
            .flatMap((host) => defaultPort ? [ host, `${host}:${opts.port}` ] : [ `${host}:${opts.port}` ]))
        const isLocal = (request: Hapi.Request): boolean =>
            allowedHosts.has(((request.headers.host as string | undefined) ?? "").toLowerCase())

        /*  require a token while the service is exposed (through the tunnel, or on an address other
            than a loopback one), generating a persistent one if none is given  */
        const loopback = /^127\./.test(opts.addr) || opts.addr === "::1" || opts.addr === "localhost"
        const token    = opts.token || (opts.tunnel || !loopback ? serviceToken(opts.port) : undefined)

        /*  with a token, instead accept any "Host" header on the MCP and API endpoints, but require
            the token as a bearer token or (on the API endpoints) the session cookie of a browser
            (where the cookie is secure if the browser reached the service through HTTPS)  */
        const shares = new ServiceShares(serviceFile(opts.port, "shares"), sketchbook)
        const auth   = token ? new ServiceAuth(token, opts.port, tls !== undefined, () => {
            const tunnel = tunnelUrl()
            return tunnel !== null ? new URL(tunnel).host : null
        }, shares) : null

        /*  the local key of the service (persistent, established once listening), proving the
            locality of a request from a local address (where the tunnel connects through one,
            too, but cannot know the key)  */
        let localKey: Buffer | null = null
        const keyDigest = (key: string): Buffer => crypto.createHash("sha256").update(key).digest()
        const keyed     = (request: Hapi.Request): boolean => {
            const key = request.headers["sketchbook-key"]
            return localKey !== null && typeof key === "string"
                && crypto.timingSafeEqual(keyDigest(key), localKey)
                && [ "127.0.0.1", "::1", "::ffff:127.0.0.1", opts.addr, `::ffff:${opts.addr}` ]
                    .includes(request.info.remoteAddress)
        }

        /*  track the requests in flight (except the WebSocket messages injected as requests,
            as WebSocket peers are tracked separately, and the probes, as the tunnel probes itself
            regularly) and the last activity, for the idle timeout  */
        let lastActivity = Date.now()
        let inFlight     = 0
        let peers        = 0
        server.ext("onRequest", (request, h) => {
            if (request.path === "/probe")
                return h.continue
            lastActivity = Date.now()
            if (request.websocket().mode !== "websocket") {
                inFlight++
                request.raw.res.once("close", () => {
                    inFlight--
                    lastActivity = Date.now()
                })
            }
            const guarded = request.path === "/mcp" || request.path === "/api" || request.path.startsWith("/api/")
            const verdict = guarded && auth !== null && request.path !== "/api/login" && !keyed(request) ?
                auth.check(request) : "valid"
            if (verdict === "throttled")
                return h.response({ error: "too many failed authentications" }).code(429)
                    .header("Retry-After", "6").takeover()
            else if (verdict === "invalid")
                return h.response({ error: "invalid token" }).code(401)
                    .header("WWW-Authenticate", "Bearer").takeover()
            else if (guarded && auth === null && !isLocal(request))
                return h.response({ error: "invalid Host header" }).code(421).takeover()
            else if (typeof verdict === "object")
                Object.assign(request.plugins, { sketchbook: { share: verdict } })
            return h.continue
        })

        /*  restrict a share session to its own book (once routed, with its parameters and
            payload), logging its changes under its label (the frequent saves only on debug level)  */
        server.ext("onPreHandler", (request, h) => {
            const share = shareOf(request)
            if (share === null)
                return h.continue
            if (!ServiceShares.permits(request, share))
                return h.response({ error: `not permitted for a ${share.mode} share` }).code(403).takeover()
            if (request.method !== "get" && request.route.path !== "/api/events")
                log.write(request.method === "put" ? "debug" : "info", `service: share ${share.id} ` +
                    `("${share.label}"): ${request.method.toUpperCase()} ${request.path}`)
            return h.continue
        })

        /*  the pipenet tunnel, while exposing the service  */
        let tunnel: PipenetTunnel | null = null

        /*  the base URLs of the service: for local clients through a loopback address, directly
            through the listen address (where a wildcard address is replaced by the first external
            IPv4 address), through the tunnel (while established), and for remote clients through
            the tunnel or else directly  */
        const hostUrl   = (host: string): string =>
            `${tls !== undefined ? "https" : "http"}://${host.includes(":") ? `[${host}]` : host}:${opts.port}/`
        const localUrl  = hostUrl(opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr)
        const directUrl = (): string => {
            if (!wildcard)
                return hostUrl(opts.addr)
            const external = Object.values(os.networkInterfaces()).flat()
                .find((iface) => iface?.family === "IPv4" && !iface.internal)?.address
            return external !== undefined ? hostUrl(external) : localUrl
        }
        const tunnelUrl = (): string | null =>
            tunnel?.url()?.replace(/\/*$/, "/") || null
        const publicUrl = (): string =>
            tunnelUrl() ?? directUrl()

        /*  determine the session of a request, taking the project directory of a session (with or
            without a token) from local requests carrying the local key, to a service without an
            explicitly given project directory  */
        const sessionOf = sessionResolver((request) =>
            opts.projectDir === undefined && keyed(request))

        /*  answer the probe of the service lifecycle management, identifying the service
            (outside "/api", as it has to answer without any token)  */
        server.route({
            method:  "GET",
            path:    "/probe",
            handler: () => ({ service: "sketchbook", version: sketchbook.version() })
        })

        /*  serve the REST endpoints "/api" and "/api/events" (where the WebSocket
            peers count as activity until they disconnect)  */
        registerRest(server, { sketchbook, projectDir, sessionOf, directUrl, tunnelUrl, agent,
            peer: (connected) => {
                peers += connected ? 1 : -1
                lastActivity = Date.now()
            }
        })

        /*  serve the MCP endpoint "/mcp", linking the rich client below the
            local URL for local requests and else below the public URL
            (and additionally below the tunnel URL, while established)  */
        registerMcp(server, { sketchbook, sessionOf, tunnelUrl,
            ticket:  () => auth?.ticket(),
            baseUrl: (request) => isLocal(request) ? localUrl : publicUrl() })

        /*  serve the redemption of the tickets of the rich client URLs for a session cookie (and its
            renewal) and the minting of tickets (where a service without a token needs neither)  */
        if (auth !== null)
            auth.register(server)
        else {
            server.route({ method: "POST", path: "/api/login",  handler: (_request, h) => h.response().code(204) })
            server.route({ method: "POST", path: "/api/ticket", handler: () => ({ ticket: null }) })
        }

        /*  serve the management of the shares of the books (with a token only)  */
        shares.register(server, { sketchbook, sessionOf, enabled: auth !== null })

        /*  serve the rich client, which uses relative URLs only (so it also works under any path prefix)  */
        server.route({
            method:  "GET",
            path:    "/{file*}",
            handler: { directory: { path: fileURLToPath(new URL("../client/", import.meta.url)), index: true } }
        })

        /*  stop the service once, removing its PID file only
            if it was not taken over by another service meanwhile  */
        const pidFile = serviceFile(opts.port, "pid")
        let stopping  = false
        const stop = async (reason: string): Promise<void> => {
            if (stopping)
                return
            stopping = true
            log.write("info", `service: ${reason}, stopping`)
            tunnel?.close()
            await server.stop({ timeout: 1000 }).catch((err: unknown) => {
                log.write("warning", `service: stop failed: ${errorMessage(err)}`)
            })
            try {
                fs.rmSync(tempDir, { recursive: true, force: true })
                if (fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim() === String(process.pid))
                    fs.rmSync(pidFile, { force: true })
            }
            catch (err: unknown) {
                log.write("warning", `service: cleanup failed: ${errorMessage(err)}`)
            }
            process.exit(0)
        }
        for (const signal of [ "SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT" ] as const)
            process.on(signal, () => { stop(`received ${signal}`).catch(() => {}) })

        /*  expose the service through a self-re-establishing pipenet tunnel (where "/mcp" and "/api"
            always require the token), awaiting its establishment (up to
            3 seconds) before listening, so the first requests on the fly already learn its URL  */
        if (opts.tunnel) {
            tunnel = new PipenetTunnel({ server: opts.tunnelServer, name: opts.tunnelName,
                headers: tunnelHeaders(opts), port: opts.port,
                localHost: opts.addr === "0.0.0.0" ? "127.0.0.1" : opts.addr === "::" ? "::1" : opts.addr,
                localHttps: tls !== undefined })
            await tunnel.established(3000)
        }

        /*  start the service and record its process in its PID file (for "sketchbook service stop")  */
        await server.start()
        fs.mkdirSync(path.dirname(pidFile), { recursive: true })
        fs.writeFileSync(pidFile, `${process.pid}\n`)

        /*  establish the local key, kept across restarts (so clients never hold a stale one) and
            created only once listening (so a concurrently started service, losing the race for the
            port, cannot replace it)  */
        let key = serviceKey(opts.port)
        if (key === null) {
            const keyFile = serviceFile(opts.port, "key")
            key = crypto.randomBytes(32).toString("base64url")
            fs.writeFileSync(keyFile, `${key}\n`, { mode: 0o600 })
            fs.chmodSync(keyFile, 0o600)
        }
        localKey = keyDigest(key)
        process.title = `sketchbook service (${opts.addr}:${opts.port})`
        log.write("info", `service: listening on ${opts.addr}:${opts.port}${tls !== undefined ? " (TLS)" : ""}`)
        log.write("info", `service: shelves: temp ${tempDir}, user ${userDir}, project ${projectDir ?? "(none)"}`)

        /*  signal the readiness to the spawning "sketchbook service start" over IPC (if any)  */
        if (process.connected)
            process.send?.("ready", undefined, undefined, () => {})

        /*  renew the Let's Encrypt certificate in the running listener  */
        if (certificate !== null)
            renewCertificate(server.listener as https.Server, opts.addr, domains, certificate.renewAt)

        /*  stop the service after the idle timeout  */
        if (opts.timeout > 0) {
            setInterval(() => {
                if (!stopping && inFlight === 0 && peers === 0 && Date.now() - lastActivity > opts.timeout * 1000)
                    stop("idle timeout reached").catch(() => {})
            }, Math.min(opts.timeout * 1000, 60 * 1000)).unref()
        }
    }

    /*  determine the state of the service by probing it, where a timeout or a reset or
        closed connection means a busy service (unless it serves TLS, as probed over HTTPS)
        and any other failure means no service  */
    static async status (opts: Pick<ServiceOptions, "addr" | "port">): Promise<ServiceState> {
        try {
            const response = await fetch(serviceUrl(opts, "/probe"), { signal: AbortSignal.timeout(2000) })
            const data     = await response.json().catch(() => null) as { service?: unknown } | null
            return response.ok && data?.service === "sketchbook" ? "running" : "foreign"
        }
        catch (err: unknown) {
            for (let cause = err; cause instanceof Error; cause = cause.cause) {
                if (cause.name === "TimeoutError")
                    return "unresponsive"
                if ([ "ECONNRESET", "EPIPE", "UND_ERR_SOCKET" ].includes((cause as NodeJS.ErrnoException).code ?? ""))
                    return await probeTls(opts) ?? "unresponsive"
            }
            return "absent"
        }
    }

    /*  await the tunnel of a running service to be established, up to a timeout in milliseconds,
        returning whether it is established (or not determinable, e.g. without access)  */
    static async tunneled (opts: Pick<ServiceOptions, "addr" | "port" | "token">, timeout: number): Promise<boolean> {
        const headers = controlHeaders(opts)
        const until   = Date.now() + timeout
        while (true) {
            const response = await fetch(serviceUrl(opts, "/api/info"),
                { headers, signal: AbortSignal.timeout(2000) }).catch(() => null)
            const info = response?.ok ? await response.json().catch(() => null) as Info | null : null
            if (info === null || info.tunnelUrl !== null)
                return true
            if (Date.now() >= until)
                return false
            await sleep(250)
        }
    }

    /*  warn about the options of a start not honored by an already running service (as started
        with other options, by another client), as only a restart applies them  */
    static async unhonored (opts: ServiceRef): Promise<void> {
        const options: string[] = []
        if (opts.tunnel && !await SketchbookCmdService.tunneled(opts, 0))
            options.push("--tunnel")
        if (opts.token) {
            const response = await fetch(serviceUrl(opts, "/api/info"), { signal: AbortSignal.timeout(2000) }).catch(() => null)
            if (response?.ok)
                options.push("--token")
        }
        if (options.length > 0)
            log.write("warning", `service on ${opts.addr}:${opts.port}: already running without ` +
                `honoring option(s) ${options.map((option) => `"${option}"`).join(", ")} ` +
                "(if it was started without them, apply them with \"sketchbook service restart\")")
    }

    /*  report the dashboard URLs and the MCP endpoints of a running service (locally, directly
        unless through a loopback address, and through its tunnel while established), but never
        its token (only the file of a generated one), empty if not determinable (e.g. over TLS),
        optionally followed by the QR-Codes of the dashboard URLs for other devices (direct and
        tunnel), if the terminal can show them  */
    static async endpoints (opts: Pick<ServiceOptions, "addr" | "port" | "token">, qr = false): Promise<string> {
        const headers  = controlHeaders(opts)
        const response = await fetch(serviceUrl(opts, "/api/info"),
            { headers, signal: AbortSignal.timeout(2000) }).catch(() => null)
        if (response?.status === 401)
            return "sketchbook: service requires a token (option \"--token\") for reporting its MCP endpoints\n"
        const data = response?.ok ? await response.json().catch(() => null) as Partial<Info> | null : null
        if (data === null)
            return ""

        /*  take missing URLs (of an older running service) as absent  */
        const info = { ...data, directUrl: data.directUrl ?? null, tunnelUrl: data.tunnelUrl ?? null }

        /*  let the dashboard URLs carry a fresh ticket of a service with a token  */
        const minted = await fetch(serviceUrl(opts, "/api/ticket"), { method: "POST", headers, signal: AbortSignal.timeout(2000) })
            .then((res) => res.ok ? res.json() as Promise<{ ticket: string | null }> : null).catch(() => null)
        const hash   = typeof minted?.ticket === "string" ? clientHash("", "", "", minted.ticket) : ""

        /*  report the dashboard URL and the MCP endpoint per scope (local, direct, tunnel)  */
        const line = (key: string, value: string, hint: string): string =>
            `SketchBook: ${key} ▶ ${chalk.blue(value)}${chalk.dim(` (${hint})`)}\n`
        const urls = (base: string, scope: string): string =>
            line("URL", new URL("", base).href + hash, `dashboard, ${scope}`) +
            line("URL", new URL("mcp", base).href, `MCP, ${scope}`)
        const local  = serviceUrl(opts, "/").href
        const direct = info.directUrl !== null ? new URL("", info.directUrl).href : local
        const codes  = [ { label: "dashboard, direct:", base: info.directUrl }, { label: "dashboard, tunnel:", base: info.tunnelUrl } ]
            .flatMap(({ label, base }) => base !== null ? [ { label, url: new URL("", base).href + hash } ] : [])
        const tokenFile = serviceFile(opts.port, "token")
        const generated = !opts.token && (info.directUrl !== null || info.tunnelUrl !== null) && fs.existsSync(tokenFile)
        return urls(local, info.directUrl !== null && direct === local ? "direct" : "local") +
            (direct !== local ? urls(direct, "direct") : "") +
            (info.tunnelUrl !== null ? urls(info.tunnelUrl, "tunnel") : "") +
            (generated ? line("Token", tokenFile, "MCP, generated, for remote clients") : "") +
            (qr && terminalQr() ? terminalQrCodes(codes) : "")
    }

    /*  ensure the service runs, by spawning "sketchbook service start" detached (with the service
        options passed through, default idle timeout: 30 minutes), logging into a file, and awaiting
        its readiness signal over IPC or its answer (where a concurrently started service, which won
        the race for the port, is accepted as well), returning whether it was started  */
    static async start (opts: ServiceRef & Partial<ServiceOptions>): Promise<boolean> {
        /*  await a busy service to answer, up to 10 seconds, as starting
            another one would just fail on its port being already in use  */
        let state   = await SketchbookCmdService.status(opts)
        const until = Date.now() + 10 * 1000
        while (state === "unresponsive" && Date.now() < until) {
            await sleep(250)
            state = await SketchbookCmdService.status(opts)
        }
        if (state === "running")
            return false
        if (state === "foreign")
            throw new Error(`foreign service on ${opts.addr}:${opts.port}`)
        if (state === "unresponsive")
            throw new Error(`service on ${opts.addr}:${opts.port} not responding`)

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
            [ "--project-dir", opts.projectDir ],
            [ "--agent",       opts.agent      ]
        ] as const)
            if (value !== undefined)
                args.push(option, value)
        const env = { ...process.env, [SERVE_ENV]: "1", ...(opts.token ? { SKETCHBOOK_TOKEN: opts.token } : {}),
            ...(opts.tunnel && opts.tunnelHeader?.length ? { SKETCHBOOK_TUNNEL_HEADER: opts.tunnelHeader.join("\n") } : {}),
            ...(opts.tunnel && opts.tunnelToken ? { SKETCHBOOK_TUNNEL_TOKEN: opts.tunnelToken } : {}) }
        let child: ChildProcess
        try {
            child = spawn(process.execPath, args, {
                detached: true,
                stdio:    [ "ignore", fd, fd, "ipc" ],
                env
            })
        }
        finally {
            fs.closeSync(fd)
        }
        let exited = false
        let ready  = false
        child.once("exit", () => { exited = true })
        child.once("error", () => { exited = true })
        child.on("message", (msg: unknown) => { ready ||= msg === "ready" })

        /*  release the child, so it outlives this process  */
        const release = (): void => {
            if (child.connected)
                child.disconnect()
            child.unref()
        }

        /*  await the service, up to 5 seconds (2 minutes for issuing a Let's Encrypt
            certificate) or a final probe after the exit of the child  */
        let reason     = "failed to start within timeout"
        const deadline = Date.now() + (opts.letsencrypt ? 120 * 1000 : 5000)
        while (Date.now() < deadline) {
            await sleep(100)
            const gone = exited
            if (ready) {
                release()
                return true
            }
            const probed = await SketchbookCmdService.status(opts)
            if (probed === "running") {
                release()
                return !gone
            }
            if (probed === "foreign") {
                reason = `lost port ${opts.port} to a foreign service`
                break
            }
            if (gone) {
                reason = `exited during startup (${child.signalCode ?? `code ${child.exitCode ?? "unknown"}`})`
                break
            }
        }
        if (!exited)
            child.kill("SIGTERM")
        release()
        const tail = fs.readFileSync(logFile, "utf8").trimEnd().split("\n").slice(-10).join("\n")
        throw new Error(`service ${reason}\n---- ${logFile} (tail) ----\n${tail}`)
    }

    /*  stop the service (even if not responding), by signaling the process of its PID file and
        awaiting it to no longer accept (true if it was stopped, false if it was not running)  */
    static async stop (opts: Pick<ServiceOptions, "addr" | "port">): Promise<boolean> {
        const state = await SketchbookCmdService.status(opts)
        if (state === "absent")
            return false
        if (state === "foreign")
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

        /*  await the service to no longer accept, up to 5 seconds  */
        const deadline = Date.now() + 5000
        while (Date.now() < deadline) {
            await sleep(100)
            if (await SketchbookCmdService.status(opts) === "absent")
                return true
        }
        throw new Error("service failed to stop within timeout")
    }

    /*  restart the service, by stopping a running one and starting it detached again
        (with the given options, as the options of the running service are not known),
        returning whether a running service was stopped  */
    static async restart (opts: ServiceRef & Partial<ServiceOptions>): Promise<boolean> {
        const stopped = await SketchbookCmdService.stop(opts)
        await SketchbookCmdService.start(opts)
        return stopped
    }
}

/*  the headers binding a fresh session to the project directory (an empty one: explicitly none,
    instead of the default one of the service) on the local service, proven by its local key  */
export const localHeaders = (port: number, project: string | null): Record<string, string> => {
    const key = serviceKey(port)
    return key !== null ? { "Sketchbook-Key": key, "Sketchbook-Project": project ?? "" } : {}
}

/*  the base URL and the request headers of a fresh session (bound to the project directory
    for a local service) of the service of a command, starting a local service on demand  */
export const serviceAccess = async (opts: Pick<ServiceOptions, "addr" | "port" | "token"> & { service: string },
    project: string | null): Promise<{ base: string, headers: Record<string, string> }> => {
    const local = opts.service === "local"
    if (local) {
        const ref = { ...opts, tunnel: false, tunnelServer: TUNNEL_SERVER }
        if (!await SketchbookCmdService.start(ref))
            await SketchbookCmdService.unhonored(ref)
    }
    const base = local ? serviceUrl(opts, "/").href : opts.service.replace(/\/*$/, "/")
    const headers: Record<string, string> = { "Sketchbook-Session": sessionId(),
        ...(local ? localHeaders(opts.port, project) : {}) }
    if (opts.token)
        headers.Authorization = `Bearer ${opts.token}`
    return { base, headers }
}

