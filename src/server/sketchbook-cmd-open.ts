/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import open                                             from "open"
import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import { SketchbookCmdService, serviceUrl,
    SERVICE_ADDR, SERVICE_PORT }                        from "./sketchbook-cmd-service.js"
import { projectDirOf }                                 from "./sketchbook-api-store.js"
import { parseSketchbookUrl, formatSketchbookUri }      from "./sketchbook-api-url.js"
import { clientUrl, sessionId }                         from "./sketchbook-service-session.js"
import { parseInteger, parseService, tokenOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"
import { TUNNEL_SERVER }                                from "./sketchbook-util-pipenet.js"

/*  the options of opening a book: the service ("local" or the base URL of a remote one),
    the optional token of the service, the IP address and TCP port of the local service,
    and whether to open the rich client in the default browser  */
export interface OpenOptions {
    service: string
    token?:  string
    addr:    string
    port:    number
    open:    boolean
}

/*  the open command of SketchBook  */
export class SketchbookCmdOpen {
    /*  register the CLI command "open" (within a fresh session,
        bound to the project directory of the working directory)  */
    static register (command: Command): void {
        command
            .argument("[uri]", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where <shelf> is \"temp\", \"project\", \"user\", or an explicit id \"T-<id>\" or \"P-<id>\"")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
            .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
            .option("--no-open", "do not open the rich client in the default browser")
            .action(async (uri: string | undefined, opts: OpenOptions) => {
                await SketchbookCmdOpen.open(uri, opts, (canonical, link) =>
                    writeStdout(`SketchBook: URI ▶ ${chalk.blue(canonical)}\nSketchBook: URL ▶ ${chalk.blue(link)}\n`))
            })
    }

    /*  open a book in the rich client (within a fresh session, bound to the project directory
        of the working directory), where the service resolves a shelf keyword into the explicit
        shelf id of the link, reporting its canonical URI and its link before opening it in the
        default browser  */
    static async open (uri: string | undefined, opts: OpenOptions,
        report: (uri: string, link: string) => Promise<void>): Promise<void> {
        const local   = opts.service === "local"
        const project = local ? projectDirOf(process.cwd()) : null
        const ref     = parseSketchbookUrl(uri ?? "", project !== null ? "project" : "user")
        if (local)
            await SketchbookCmdService.start({ ...opts, tunnel: false, tunnelServer: TUNNEL_SERVER })
        const base    = local ? serviceUrl(opts, "/").href : opts.service.replace(/\/*$/, "/")
        const headers: Record<string, string> = { "Sketchbook-Session": sessionId() }
        if (project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const response = await fetch(new URL(`api/${ref.shelf}/${ref.book}`, base), { method: "POST", headers })
        if (!response.ok) {
            const data = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to open book "${ref.book}": ${data?.error ?? `HTTP ${response.status}`}`)
        }
        const shelf = response.headers.get("Sketchbook-Shelf") ?? ref.shelf
        const link  = clientUrl(base, { ...ref, shelf }, opts.token)
        await report(formatSketchbookUri(ref), link)
        if (opts.open)
            await open(link)
    }
}

