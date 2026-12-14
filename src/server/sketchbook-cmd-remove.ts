/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import { SketchbookCmdService, serviceUrl,
    addrOption, portOption }                            from "./sketchbook-cmd-service.js"
import { projectDirOf }                                 from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { sessionId }                                    from "./sketchbook-service-session.js"
import { parseService, tokenOption, writeStdout }       from "./sketchbook-util-cli.js"
import { TUNNEL_SERVER }                                from "./sketchbook-util-pipenet.js"

/*  the options of removing a page or book: the service ("local" or the base URL of a remote
    one), the optional token of the service, and the IP address and TCP port of the local service  */
export interface RemoveOptions {
    service: string
    token?:  string
    addr:    string
    port:    number
}

/*  the remove command of SketchBook  */
export class SketchbookCmdRemove {
    /*  register the CLI command "remove"  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where a page removes just this page, and its absence removes the entire book")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .action(async (uri: string, opts: RemoveOptions) => {
                const canonical = await SketchbookCmdRemove.remove(uri, opts)
                await writeStdout(`SketchBook: URI ▶ ${chalk.blue(canonical)}${chalk.dim(" (removed)")}\n`)
            })
    }

    /*  remove a page (except the only one of a book) or, without a page, the entire book,
        through the API of the service (resolving the shelf keywords like the open command),
        returning the canonical URI  */
    static async remove (uri: string, opts: RemoveOptions): Promise<string> {
        const local   = opts.service === "local"
        const project = local ? projectDirOf(process.cwd()) : null
        const ref     = noAttachment(parseSketchbookUri(uri, project !== null ? "project" : "user"), "remove")
        const page    = ref.page !== undefined ? String(ref.page) : ref.alias
        if (local)
            await SketchbookCmdService.start({ ...opts, tunnel: false, tunnelServer: TUNNEL_SERVER })
        const base    = local ? serviceUrl(opts, "/").href : opts.service.replace(/\/*$/, "/")
        const headers: Record<string, string> = { "Sketchbook-Session": sessionId() }
        if (project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const path     = page !== undefined ?
            `api/${ref.shelf}/${ref.book}/${page}` :
            `api/${ref.shelf}/${ref.book}`
        const response = await fetch(new URL(path, base),
            { method: "DELETE", headers, signal: AbortSignal.timeout(30 * 1000) })
        if (!response.ok) {
            const data = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to remove ${page !== undefined ? `page "${page}" of ` : ""}book "${ref.book}": ` +
                `${data?.error ?? `HTTP ${response.status}`}`)
        }
        return formatSketchbookUri(ref)
    }
}

