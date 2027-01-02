/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                                          from "node:fs"
import { setTimeout as sleep }                          from "node:timers/promises"

import chalk                                            from "chalk"
import QRCode                                           from "qrcode"
import type { Command }                                 from "commander"

import { clientHash }                                   from "../common/sketchbook-common.js"
import type { Info, Share }                             from "../common/sketchbook-common.js"
import { SketchbookCmdService, SERVICE_STATE_TEXT,
    serviceUrl, serviceFile, localHeaders,
    clientOptions }                                     from "./sketchbook-cmd-service.js"
import { describeShare, shareLinks }                    from "./sketchbook-cmd-share.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { clientUrl, sessionId }                         from "./sketchbook-service-session.js"
import { writeStdout }                                  from "./sketchbook-util-cli.js"

/*  the options of reporting the access information: the service ("local" or the base URL of a
    remote one), the optional token of the service, the IP address and TCP port of the local
    service, and the directory of its shelf "project"  */
export interface AccessOptions {
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
}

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

/*  the time in milliseconds an enabled, but not established tunnel of the service is awaited,
    and the notice on it still not being established  */
const TUNNEL_WAIT    = 5 * 1000
const TUNNEL_PENDING = "sketchbook: service tunnel: not established yet (still trying in the background)\n"

/*  the access command of SketchBook  */
export class SketchbookCmdAccess {
    /*  register the CLI command "access"  */
    static register (command: Command): void {
        command
            .argument("[uri]", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\" or \"<shelf>/<book>\" (default: no book)")
        clientOptions(command)
            .action(async (uri: string | undefined, opts: AccessOptions) => {
                await writeStdout(await SketchbookCmdAccess.access(uri, opts))
            })
    }

    /*  report the access information of a running service (local, never started on demand, or
        remote): its dashboard URLs and MCP endpoints, but never its token (only the file of a
        generated one of the local service), and of a book also its canonical URI, its editor URLs,
        and its shares with their links (each per scope: local or as given, direct, and tunnel),
        optionally followed by the QR-Codes of the dashboard (or editor) URLs for other devices,
        if the terminal can show them  */
    static async access (uri: string | undefined, opts: AccessOptions, qr = true): Promise<string> {
        const local = opts.service === "local"
        if (local) {
            const state = await SketchbookCmdService.status(opts)
            if (state !== "running")
                throw new Error(`service on ${opts.addr}:${opts.port}: ${SERVICE_STATE_TEXT[state]}`)
        }
        const project = local ? projectDirFor(opts.projectDir) : null
        const base    = local ? serviceUrl(opts, "/").href : opts.service.replace(/\/*$/, "/")
        const headers: Record<string, string> = { "Sketchbook-Session": sessionId(),
            ...(local ? localHeaders(opts.port, project) : {}),
            ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }
        const request = async (method: string, path: string, what: string, accept: number[] = []): Promise<Response> => {
            const response = await fetch(new URL(path, base), { method, headers, signal: AbortSignal.timeout(10 * 1000) })
                .catch((err: unknown) => { throw new Error(`failed to reach service at ${base}`, { cause: err }) })
            if (!response.ok && !accept.includes(response.status)) {
                const data = await response.json().catch(() => null) as { error?: string } | null
                throw new Error(response.status === 401 ? "service requires a token (option \"--token\")" :
                    `failed to determine ${what}: ${data?.error ?? `HTTP ${response.status}`}`)
            }
            return response
        }

        /*  determine the base URLs of the service per scope (where missing URLs of an older
            service count as absent), and a fresh ticket of its links (null without a token)  */
        const inform = async (): Promise<Partial<Info>> =>
            await (await request("GET", "api/info", "service information")).json() as Partial<Info>
        let info = await inform()

        /*  await an enabled, but currently not established tunnel (e.g. right after a restart)  */
        const until   = Date.now() + TUNNEL_WAIT
        const pending = (): boolean => info.tunnel === true && typeof info.tunnelUrl !== "string"
        while (pending() && Date.now() < until) {
            await sleep(250)
            info = await inform()
        }
        const minted = await (await request("POST", "api/ticket", "ticket")).json() as { ticket: string | null }
        const ticket = minted.ticket ?? undefined
        const direct = typeof info.directUrl === "string" ? info.directUrl.replace(/\/*$/, "/") : null
        const tunnel = typeof info.tunnelUrl === "string" ? info.tunnelUrl.replace(/\/*$/, "/") : null
        const bases  = [
            { scope: base === direct ? "direct" : base === tunnel ? "tunnel" : local ? "local" : "service", url: base },
            ...(direct !== null && direct !== base ? [ { scope: "direct", url: direct } ] : []),
            ...(tunnel !== null && tunnel !== base ? [ { scope: "tunnel", url: tunnel } ] : [])
        ]
        const others = bases.filter(({ scope }) => scope !== "local")
        const line   = (key: string, value: string, hint: string): string =>
            `SketchBook: ${key} ▶ ${chalk.blue(value)}${chalk.dim(` (${hint})`)}\n`

        /*  report the dashboard URLs and the MCP endpoints, plus the file of a generated token  */
        const dashboard = (url: string): string => url + clientHash("", "", "", ticket)
        const tokenFile = serviceFile(opts.port, "token")
        let report = bases.map(({ scope, url }) =>
            line("URL", dashboard(url), `dashboard, ${scope}`) +
            line("URL", new URL("mcp", url).href, `MCP, ${scope}`)).join("") +
            (local && !opts.token && others.length > 0 && fs.existsSync(tokenFile) ?
                line("Token", tokenFile, "MCP, generated, for remote clients") : "")
        let codes = others.map(({ scope, url }) => ({ label: `dashboard, ${scope}:`, url: dashboard(url) }))

        /*  report the editor URLs of a book (on the explicit id of its shelf, as resolved by the
            service), and its shares with their links (where a service without a token has none)  */
        if (uri !== undefined) {
            const ref  = noAttachment(parseSketchbookUri(uri, project !== null ? "project" : "user"), "access")
            const book = await request("GET", `api/${encodeURIComponent(ref.shelf)}/${encodeURIComponent(ref.book)}/info`,
                `book "${ref.book}"`)
            const resolved = { ...ref, shelf: book.headers.get("Sketchbook-Shelf") ?? ref.shelf }
            report += line("URI", formatSketchbookUri(resolved), "reference") +
                bases.map(({ scope, url }) => line("URL", clientUrl(url, resolved, ticket), `editor, ${scope}`)).join("")
            codes = others.map(({ scope, url }) => ({ label: `editor, ${scope}:`, url: clientUrl(url, resolved, ticket) }))
            const listed = await request("GET", `api/shares?shelf=${encodeURIComponent(resolved.shelf)}` +
                `&book=${encodeURIComponent(resolved.book)}`, "shares", [ 409 ])
            const shares = listed.ok ? await listed.json() as Share[] : []
            for (const share of shares)
                report += line("Share", share.id, describeShare(share)) +
                    shareLinks(share, others.length > 0 ? others : bases)
        }
        return report + (pending() ? TUNNEL_PENDING : "") + (qr && terminalQr() ? terminalQrCodes(codes) : "")
    }
}

