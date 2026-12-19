/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                                      from "node:crypto"
import chalk                                            from "chalk"
import { InvalidArgumentError }                         from "commander"
import type { Command }                                 from "commander"
import WebSocket                                        from "ws"

import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { parseInteger, parseService, tokenOption,
    projectDirOption, writeStdout }                     from "./sketchbook-util-cli.js"

/*  the options of awaiting a change of a book or page: the delay of quiescence (in seconds),
    the optional known state hash, the service ("local" or the base URL of a remote one),
    the optional token of the service, the IP address and TCP port of the local service,
    and the directory of its shelf "project"  */
export interface AwaitOptions {
    delay:       number
    hash?:       string
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
}

/*  the outcome of awaiting a change: the canonical URI, whether the book or page was removed,
    and the state hash after the change  */
export interface AwaitResult {
    canonical: string
    removed:   boolean
    hash:      string
}

/*  parse a state hash option value  */
const parseHash = (value: string): string => {
    if (!/^(?:[0-9a-f]{40}|none)$/.test(value))
        throw new InvalidArgumentError("expected a SHA-1 hash (40 hex digits) or \"none\"")
    return value
}

/*  the await command of SketchBook  */
export class SketchbookCmdAwait {
    /*  register the CLI command "await"  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where a page awaits just a change of this page, and its absence any change of the book")
            .option("-d, --delay <seconds>", "seconds without any further change after the change",
                parseInteger(0, 3600), 2)
            .option("--hash <sha1>", "known state hash: of the page rendering (as listed in \"index.json\", " +
                "or \"none\"), or of \"index.json\" for a book (default: the state at the start)", parseHash)
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .action(async (uri: string, opts: AwaitOptions) => {
                const result = await SketchbookCmdAwait.await(uri, opts)
                if (result.removed) {
                    await writeStdout(`SketchBook: URI ▶ ${chalk.blue(result.canonical)}${chalk.dim(" (removed)")}\n`)
                    process.exitCode = 2
                }
                else
                    await writeStdout(`SketchBook: URI ▶ ${chalk.blue(result.canonical)}${chalk.dim(" (changed)")}\n` +
                        `SketchBook: SHA1 ▶ ${chalk.blue(result.hash)}${chalk.dim(" (state)")}\n`)
            })
    }

    /*  await a change of a page or (without a page) of a book, through the change events and the
        index of the service (resolving the shelf keywords like the open command), which ends once
        the state differs from the known one and then stayed unchanged for the delay, or at once
        on the removal of the book or page, returning the outcome  */
    static async await (uri: string, opts: AwaitOptions): Promise<AwaitResult> {
        const local     = opts.service === "local"
        const project   = local ? projectDirFor(opts.projectDir) : null
        const ref       = noAttachment(parseSketchbookUri(uri, project !== null ? "project" : "user"), "await")
        const page      = ref.page !== undefined ? String(ref.page) : ref.alias
        const canonical = formatSketchbookUri(ref)
        const { base, headers } = await serviceAccess(opts, project)

        /*  determine the current state hash of the page (the hash of its rendering, as listed
            in the index) or of the book (the hash of its index), null on its removal (as reported
            by the service itself), or undefined on an unreachable service, also behind a tunnel
            or proxy, which answers on its own (retried by the next check)  */
        const state = async (): Promise<string | null | undefined> => {
            const response = await fetch(new URL(`api/${ref.shelf}/${ref.book}/index.json`, base),
                { headers, signal: AbortSignal.timeout(30 * 1000) }).catch(() => undefined)
            if (response === undefined)
                return undefined
            if (!response.ok) {
                const data = await response.json().catch(() => null) as { error?: string } | null
                if (typeof data?.error !== "string" && [ 404, 502, 503, 504 ].includes(response.status))
                    return undefined
                if (response.status === 404)
                    return null
                throw new Error(`failed to read index of book "${ref.book}": ${data?.error ?? `HTTP ${response.status}`}`)
            }
            const data = await response.arrayBuffer().then((body) => Buffer.from(body)).catch(() => undefined)
            if (data === undefined)
                return undefined
            if (page === undefined)
                return crypto.createHash("sha1").update(data).digest("hex")
            const index = (JSON.parse(data.toString("utf8")) as
                { index: { page: number, alias: string | null, hash: string | null }[] }).index
            const entry = index.find((e) => ref.alias !== undefined ? e.alias === ref.alias : e.page === ref.page)
            return entry === undefined ? null : entry.hash ?? "none"
        }

        return new Promise<AwaitResult>((resolve, reject) => {
            let known: string | null                        = opts.hash ?? null
            let last:  string | null                        = null
            let ws:    WebSocket | null                     = null
            let quiet: ReturnType<typeof setTimeout> | null = null
            let retry: ReturnType<typeof setTimeout> | null = null
            let done     = false
            let checking = false
            let again    = false

            /*  end awaiting with an outcome or an error, releasing all resources  */
            const finish = (err: unknown, result?: AwaitResult): void => {
                if (done)
                    return
                done = true
                clearInterval(poll)
                if (quiet !== null)
                    clearTimeout(quiet)
                if (retry !== null)
                    clearTimeout(retry)
                ws?.terminate()
                if (result !== undefined)
                    resolve(result)
                else
                    reject(err)
            }

            /*  check the state, one at a time, where all requests during a running check are
                coalesced into a single subsequent one, and (re-)start the delay on every change  */
            const check = (): void => {
                if (checking) {
                    again = true
                    return
                }
                checking = true
                const run = async (): Promise<void> => {
                    do {
                        again = false
                        const current = await state()
                        if (done)
                            return
                        if (current === undefined)
                            continue
                        if (current === null) {
                            finish(null, { canonical, removed: true, hash: "none" })
                            return
                        }
                        known ??= current
                        if (current !== (last ?? known)) {
                            last = current
                            if (quiet !== null)
                                clearTimeout(quiet)
                            quiet = current === known ? null : setTimeout(() => {
                                finish(null, { canonical, removed: false, hash: current })
                            }, opts.delay * 1000)
                        }
                    } while (again)
                }
                run().catch((err: unknown) => { finish(err) }).finally(() => { checking = false })
            }

            /*  subscribe to the change events of the book, checking the state on every change
                and after every (re-)connection (to catch up with missed changes)  */
            const connect = (): void => {
                if (done)
                    return
                const url = new URL("api/events", base)
                url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
                const socket = new WebSocket(url, { headers })
                socket.on("open", () => {
                    socket.send(JSON.stringify({ shelf: ref.shelf, book: ref.book }))
                    check()
                })
                socket.on("message", (data) => {
                    try {
                        const change = JSON.parse(data.toString()) as { op?: unknown }
                        if (typeof change.op === "string")
                            check()
                    }
                    catch (_err: unknown) {
                        /*  ignore non-change messages  */
                    }
                })
                socket.on("error", () => {
                    /*  ignore connection errors, as a re-connection follows on the close  */
                })
                socket.on("close", () => {
                    ws = null
                    if (!done)
                        retry = setTimeout(() => {
                            retry = null
                            connect()
                        }, 1000)
                })
                ws = socket
            }

            /*  check the state at once, on every change event, and periodically as a safety net  */
            const poll = setInterval(check, 2 * 1000)
            connect()
            check()
        })
    }
}

