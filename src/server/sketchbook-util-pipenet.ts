/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import net                                from "node:net"
import type { Socket }                    from "node:net"
import * as tls                           from "node:tls"

import { pipenet, Tunnel, TunnelCluster } from "pipenet"

import { log, errorMessage }              from "./sketchbook-util-log.js"

/*  the default pipenet tunnel server  */
export const TUNNEL_SERVER = "pipenet.dev"

/*  cap the number of connections of a pipenet tunnel, as the tunnel server announces more
    (100) than it accepts (16), so the surplus ones are dropped and re-opened endlessly,
    delaying the re-opening of the regular ones in the throttling below
    (FIXME: to be removed once pipenet gets the actual number from the tunnel server),
    and take over the announcement of TLS on the tunnel connections (by "sketchbook tunnel")  */
interface TunnelInfo { maxConn: number, name?: string, tls?: boolean }
interface TunnelInternals { _getInfo (body: unknown): TunnelInfo }
const tunnelProto = Tunnel.prototype as unknown as TunnelInternals
const tunnelInfo  = tunnelProto._getInfo
const CONN_MAX    = 10
tunnelProto._getInfo = function (this: Tunnel, body: unknown): TunnelInfo {
    const info = tunnelInfo.call(this, body)
    info.maxConn = Math.min(info.maxConn, CONN_MAX)
    info.tls     = (body as { tls?: unknown } | null)?.tls === true
    return info
}

/*  open a connection of a pipenet tunnel, on an announced TLS through TLS-PSK with the tunnel name
    as identity and the secret of its secret tunnel id "<name>:<hmac>" as key, by swapping the
    "net.connect" of pipenet during its opening, as it connects to the tunnel server synchronously
    there, but to the local service only later (FIXME: to be removed once pipenet supports TLS)  */
const netConnect  = net.connect
const clusterOpen = TunnelCluster.prototype.open
const open = (cluster: TunnelCluster): void => {
    const info = (cluster as unknown as { opts: TunnelInfo }).opts
    if (info.tls !== true) {
        clusterOpen.call(cluster)
        return
    }
    const [ identity, mac ] = (info.name ?? "").split(":")
    const psk = Buffer.from(mac ?? "", "base64url")
    net.connect = ((options: net.TcpNetConnectOpts) => tls.connect({ ...options,
        minVersion: "TLSv1.3", pskCallback: () => ({ identity, psk }) })) as unknown as typeof net.connect
    try {
        clusterOpen.call(cluster)
    }
    finally {
        net.connect = netConnect
    }
}

/*  throttle the (re-)opening of the connections of a pipenet tunnel, as pipenet re-opens a
    dropped one immediately (each also connecting to the local service), so a tunnel server
    dropping them causes a storm of connections, flooding the local service: the pending openings
    are spaced by a gap, doubled for every unused connection dropped within a second (up to 10
    seconds) and reset by any used or longer living one, as the tunnel server drops most used
    ones right after their request (FIXME: to be removed once pipenet backs off itself)  */
interface Throttle {
    pending: number
    timer:   ReturnType<typeof setTimeout> | null
    gap:     number
    opened:  WeakMap<object, number>
    dead:    WeakSet<object>
}
const throttles   = new WeakMap<TunnelCluster, Throttle>()
const GAP_MIN     = 50
const GAP_MAX     = 10 * 1000

/*  open the next pending connection and schedule the following one after the gap  */
const pump = (cluster: TunnelCluster, throttle: Throttle): void => {
    if (throttle.pending === 0) {
        throttle.timer = null
        return
    }
    throttle.pending--
    open(cluster)
    throttle.timer = setTimeout(() => { pump(cluster, throttle) }, throttle.gap)
    throttle.timer.unref()
}

/*  queue the (re-)opening of a connection of a tunnel cluster, spaced by its throttle  */
TunnelCluster.prototype.open = function (this: TunnelCluster): void {
    let throttle = throttles.get(this)
    if (throttle === undefined) {
        const state: Throttle = { pending: 0, timer: null, gap: GAP_MIN, opened: new WeakMap(), dead: new WeakSet() }

        /*  report the death of a connection exactly once, also when pipenet misses its closing
            (as on a timeout of its local connection), as else it is never re-opened
            (FIXME: to be removed once pipenet reports every closing itself)  */
        const emit = this.emit.bind(this)
        this.emit = (event: string | symbol, ...args: unknown[]): boolean => {
            if (event === "dead") {
                if (state.dead.has(args[0] as object))
                    return false
                state.dead.add(args[0] as object)
            }
            return emit(event, ...args)
        }
        this.on("open", (remote: Socket) => {
            state.opened.set(remote, Date.now())
            remote.once("close", () => { setImmediate(() => { this.emit("dead", remote) }) })
        })
        this.prependListener("dead", (remote: Socket) => {
            const opened = state.opened.get(remote)
            state.gap = remote.bytesRead === 0 && (opened === undefined || Date.now() - opened < 1000) ?
                Math.min(state.gap * 2, GAP_MAX) : GAP_MIN
        })
        throttles.set(this, state)
        throttle = state
    }
    throttle.pending++
    if (throttle.timer === null)
        pump(this, throttle)
}

/*  stop the pending (re-)openings of the connections of a closed pipenet tunnel,
    as else they still connect to the tunnel server  */
const tunnelClose = Tunnel.prototype.close
Tunnel.prototype.close = function (this: Tunnel): void {
    const throttle = this.tunnelCluster !== undefined ? throttles.get(this.tunnelCluster) : undefined
    if (throttle !== undefined) {
        throttle.pending = 0
        if (throttle.timer !== null)
            clearTimeout(throttle.timer)
        throttle.timer = null
    }
    tunnelClose.call(this)
}

/*  the options of a tunnel: the tunnel server (host name or URL), the requested tunnel name
    (if any), the HTTP headers "<name>: <value>" of its registration at the tunnel server (e.g.
    credentials checked by a reverse proxy in front of it), and the local endpoint (port, host,
    and whether it is TLS)  */
export interface PipenetOptions {
    server:     string
    name?:      string
    headers?:   string[]
    port:       number
    localHost:  string
    localHttps: boolean
}

/*  a pipenet tunnel, exposing a local endpoint externally, which re-establishes itself with
    increasing delay once it fails (where a local TLS endpoint is accepted with any certificate,
    as it is just the loopback)  */
export class PipenetTunnel {
    private tunnel:    Tunnel | null = null
    private timer?:    ReturnType<typeof setTimeout>
    private watchdog?: ReturnType<typeof setInterval>
    private prober?:   ReturnType<typeof setTimeout>
    private closed     = false
    private delay      = 1000
    private host:      string
    private headers:   Record<string, string>
    private settle!:   () => void
    private first      = new Promise<void>((resolve) => { this.settle = resolve })

    /*  create the tunnel and start establishing it  */
    constructor (private opts: PipenetOptions) {
        this.host    = opts.server.includes("://") ? opts.server : `https://${opts.server}`
        this.headers = Object.fromEntries((opts.headers ?? []).map((header) =>
            [ header.slice(0, header.indexOf(":")), header.slice(header.indexOf(":") + 1).trim() ]))
        log.write("info", `tunnel: establishing via tunnel server ${this.host}`)
        this.establish()
    }

    /*  the external URL of the tunnel, while it is established  */
    url (): string | null {
        return this.tunnel?.url ?? null
    }

    /*  await the first establishment of the tunnel, up to a timeout
        in milliseconds, returning whether it is established  */
    async established (timeout: number): Promise<boolean> {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([ this.first, new Promise((resolve) => { timer = setTimeout(resolve, timeout) }) ])
        clearTimeout(timer)
        return this.tunnel !== null
    }

    /*  close the tunnel for good  */
    close (): void {
        this.closed = true
        clearTimeout(this.timer)
        clearInterval(this.watchdog)
        clearTimeout(this.prober)
        this.tunnel?.close()
        this.tunnel = null
        this.settle()
    }

    /*  drop the established tunnel (if still current) and establish a fresh one  */
    private drop (established: Tunnel, reason: string): void {
        if (this.tunnel !== established)
            return
        clearInterval(this.watchdog)
        clearTimeout(this.prober)
        this.tunnel = null
        established.close()
        this.retry(reason)
    }

    /*  re-establish the tunnel after the current delay, doubling it (up to 60 seconds)  */
    private retry (reason: string): void {
        if (this.closed)
            return
        log.write("warning", `tunnel: ${reason}, re-establishing in ${this.delay / 1000}s`)
        this.timer = setTimeout(() => { this.establish() }, this.delay)
        this.delay = Math.min(this.delay * 2, 60 * 1000)
    }

    /*  establish the tunnel  */
    private establish (): void {
        if (this.closed)
            return
        pipenet({
            port:             this.opts.port,
            host:             this.host,
            subdomain:        this.opts.name,
            headers:          this.headers,
            localHost:        this.opts.localHost,
            localHttps:       this.opts.localHttps,
            allowInvalidCert: this.opts.localHttps
        }).then((established) => {
            /*  the tunnel reports only the loss of its connection to the tunnel server, so drop it
                and establish a fresh one (registered first, as an unhandled "error" event would crash)  */
            established.on("error", (err: Error) => {
                this.drop(established, `failed: ${errorMessage(err)}`)
            })

            /*  drop the tunnel if closed meanwhile, else take it over  */
            if (this.closed) {
                established.close()
                return
            }
            this.tunnel = established
            this.settle()

            /*  drop the tunnel once it has no connection for 5 seconds, as pipenet loses them
                silently (e.g., on failed re-openings) and the tunnel server then forgets it  */
            let live  = 0
            let alive = Date.now()
            established.tunnelCluster?.on("open", () => { live++ })
            established.tunnelCluster?.on("dead", () => { live-- })
            clearInterval(this.watchdog)
            this.watchdog = setInterval(() => {
                if (live > 0)
                    alive = Date.now()
                else if (Date.now() - alive > 5 * 1000)
                    this.drop(established, "lost all connections")
            }, 1000)
            this.watchdog.unref()

            /*  probe the tunnel end-to-end every 10 seconds (first after 2 seconds, as after a quick
                restart the tunnel server answers a re-registered name with 404), as its traffic keeps
                the tunnel server (behind a proxy dropping idle connections unnoticed) from forgetting
                it, and drop it after a 404 (only the tunnel server answers it) or two other failed
                probes in a row, where only a successful probe resets the delay of re-establishing it,
                like any external client, i.e., without the credentials of its registration. A host
                name not resolved locally (e.g. as cached by the DNS resolver) is just told once, as a
                fresh tunnel has the same one  */
            let failures   = 0
            let unresolved = false
            const probe    = new URL("/probe", established.url ?? this.host)
            const check    = (delay: number): void => {
                this.prober = setTimeout(() => {
                    let dns = false
                    fetch(probe, { redirect: "manual", signal: AbortSignal.timeout(5 * 1000) }).then((response) => {
                        response.body?.cancel().catch(() => {})
                        return response.ok ? null : `HTTP ${response.status}`
                    }).catch((err: unknown) => {
                        const cause = err instanceof Error ? err.cause as NodeJS.ErrnoException | undefined : undefined
                        dns = cause?.code === "ENOTFOUND" || cause?.code === "EAI_AGAIN"
                        return errorMessage(err)
                    }).then((error) => {
                        if (dns && !unresolved && this.tunnel === established)
                            log.write("warning", `tunnel: cannot be probed, as local DNS does not resolve ${probe.hostname}, ` +
                                "keeping it")
                        unresolved = dns
                        if (error === null) {
                            failures   = 0
                            this.delay = 1000
                        }
                        else if (!dns)
                            failures++
                        if (!dns && (failures >= 2 || error === "HTTP 404"))
                            this.drop(established, `probe failed: ${error}`)
                        else if (this.tunnel === established)
                            check(10 * 1000)
                    })
                }, delay)
                this.prober.unref()
            }
            clearTimeout(this.prober)
            check(2 * 1000)
            log.write("info", `tunnel: established, exposing service at ${established.url}`)
            if (this.opts.name && !(established.url ?? "").includes(`//${this.opts.name}.`))
                log.write("warning", `tunnel: requested name "${this.opts.name}" not granted`)
        }).catch((err: unknown) => {
            this.retry(`failed: ${errorMessage(err)}`)
        })
    }
}

