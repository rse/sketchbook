/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { pipenet }           from "pipenet"
import type { Tunnel }       from "pipenet"

import { log, errorMessage } from "./sketchbook-util-log.js"

/*  the default pipenet tunnel server  */
export const TUNNEL_SERVER = "pipenet.dev"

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

