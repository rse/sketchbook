/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { pipenet,
    TunnelCluster }          from "pipenet"
import type { Tunnel }       from "pipenet"

import { log, errorMessage } from "./sketchbook-util-log.js"

/*  the default pipenet tunnel server  */
export const TUNNEL_SERVER = "pipenet.dev"

/*  throttle the (re-)opening of the connections of a pipenet tunnel, as pipenet re-opens a
    dropped one immediately (each also connecting to the local service), so a tunnel server
    dropping them causes a storm of connections, flooding the local service: the openings are
    spaced by a gap, doubled for every connection dropped within a second (up to 10 seconds)
    and reset by any longer living one (FIXME: to be removed once pipenet backs off itself)  */
interface Throttle { next: number, gap: number, opened: WeakMap<object, number> }
const throttles   = new WeakMap<TunnelCluster, Throttle>()
const clusterOpen = TunnelCluster.prototype.open
const GAP_MIN     = 50
const GAP_MAX     = 10 * 1000
TunnelCluster.prototype.open = function (this: TunnelCluster): void {
    let throttle = throttles.get(this)
    if (throttle === undefined) {
        const state: Throttle = { next: 0, gap: GAP_MIN, opened: new WeakMap() }
        this.on("open", (remote: object) => { state.opened.set(remote, Date.now()) })
        this.on("dead", (remote: object) => {
            const opened = state.opened.get(remote)
            state.gap = opened === undefined || Date.now() - opened < 1000 ?
                Math.min(state.gap * 2, GAP_MAX) : GAP_MIN
        })
        throttles.set(this, state)
        throttle = state
    }
    const now   = Date.now()
    const delay = Math.max(0, throttle.next - now)
    throttle.next = now + delay + throttle.gap
    setTimeout(() => { clusterOpen.call(this) }, delay).unref()
}

/*  the options of a tunnel: the tunnel server (host name or URL), the requested
    tunnel name (if any), and the local endpoint (port, host, and whether it is TLS)  */
export interface PipenetOptions {
    server:     string
    name?:      string
    port:       number
    localHost:  string
    localHttps: boolean
}

/*  a pipenet tunnel, exposing a local endpoint externally, which re-establishes itself with
    increasing delay once it fails (where a local TLS endpoint is accepted with any certificate,
    as it is just the loopback)  */
export class PipenetTunnel {
    private tunnel: Tunnel | null = null
    private timer?: ReturnType<typeof setTimeout>
    private closed = false
    private delay  = 1000
    private host:   string

    /*  create the tunnel and start establishing it  */
    constructor (private opts: PipenetOptions) {
        this.host = opts.server.includes("://") ? opts.server : `https://${opts.server}`
        log.write("info", `tunnel: establishing via ${this.host}`)
        this.establish()
    }

    /*  the external URL of the tunnel, while it is established  */
    url (): string | null {
        return this.tunnel?.url ?? null
    }

    /*  close the tunnel for good  */
    close (): void {
        this.closed = true
        clearTimeout(this.timer)
        this.tunnel?.close()
        this.tunnel = null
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
            localHost:        this.opts.localHost,
            localHttps:       this.opts.localHttps,
            allowInvalidCert: this.opts.localHttps
        }).then((established) => {
            /*  the tunnel reports only the loss of its connection to the tunnel server, so drop it
                and establish a fresh one (registered first, as an unhandled "error" event would crash)  */
            established.on("error", (err: Error) => {
                if (this.tunnel !== established)
                    return
                this.tunnel = null
                established.close()
                this.retry(`failed: ${errorMessage(err)}`)
            })

            /*  drop the tunnel if closed meanwhile, else take it over  */
            if (this.closed) {
                established.close()
                return
            }
            this.tunnel = established
            this.delay  = 1000
            log.write("info", `tunnel: established at ${established.url}`)
            if (this.opts.name && !(established.url ?? "").includes(`//${this.opts.name}.`))
                log.write("warning", `tunnel: requested name "${this.opts.name}" not granted`)
        }).catch((err: unknown) => {
            this.retry(`failed: ${errorMessage(err)}`)
        })
    }
}

