/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import openUrl                                          from "open"
import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { SketchbookCmdVersion }                         from "./sketchbook-cmd-version.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { clientUrl }                                    from "./sketchbook-service-session.js"
import { parseService, tokenOption, projectDirOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"

/*  the options of opening a book: the service ("local" or the base URL of a remote one),
    the optional token of the service, the IP address and TCP port of the local service, the
    directory of its shelf "project", whether to open the rich client in the default browser,
    and whether to report as JSON  */
export interface OpenOptions {
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
    open:        boolean
    json:        boolean
}

/*  the open command of SketchBook  */
export class SketchbookCmdOpen {
    /*  register the CLI command "open" (within a fresh session, bound to the project
        directory of the working directory, warning about a newer version)  */
    static register (command: Command): void {
        command
            .argument("[uri]", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where <shelf> is \"temp\", \"project\", \"user\", or an explicit id \"T-<id>\" or \"P-<id>\"")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .option("--open", "open the rich client in the default browser (default)", true)
            .option("--no-open", "do not open the rich client in the default browser")
            .option("--json", "report the URI and URLs as JSON", false)
            .action(async (uri: string | undefined, opts: OpenOptions) => {
                await SketchbookCmdOpen.open(uri, opts, (canonical, link, tunnel) => opts.json ?
                    writeStdout(`${JSON.stringify({ uri: canonical, url: { direct: link, tunnel } }, null, 4)}\n`) :
                    writeStdout(`SketchBook: URI ▶ ${chalk.blue(canonical)}${chalk.dim(" (reference)")}\n` +
                        `SketchBook: URL ▶ ${chalk.blue(link)}${chalk.dim(" (editor, direct)")}\n` +
                        (tunnel !== null ? `SketchBook: URL ▶ ${chalk.blue(tunnel)}${chalk.dim(" (editor, tunnel)")}\n` : "")))

                /*  warn about a newer version (from the cached background check), as this is the regular command  */
                await SketchbookCmdVersion.version()
            })
    }

    /*  open a book in the rich client (within a fresh session, bound to the project directory
        of the working directory), where the service resolves a shelf keyword into the explicit
        shelf id of the link, reporting its canonical URI, its link, and its link through the
        tunnel of the service (if any and different) before opening it in the default browser  */
    static async open (uri: string | undefined, opts: OpenOptions,
        report: (uri: string, link: string, tunnel: string | null) => Promise<void>): Promise<void> {
        const local   = opts.service === "local"
        const project = local ? projectDirFor(opts.projectDir) : null
        const ref     = noAttachment(parseSketchbookUri(uri ?? "", project !== null ? "project" : "user"), "open")
        const { base, headers } = await serviceAccess(opts, project)
        const response = await fetch(new URL(`api/${ref.shelf}/${ref.book}`, base),
            { method: "POST", headers, signal: AbortSignal.timeout(30 * 1000) })
        if (!response.ok) {
            const data = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to open book "${ref.book}": ${data?.error ?? `HTTP ${response.status}`}`)
        }
        const shelf  = response.headers.get("Sketchbook-Shelf") ?? ref.shelf
        const tunnel = response.headers.get("Sketchbook-Tunnel")

        /*  link the book through a ticket of the service instead of its token, as the link is shown
            (where a service without a token, given or generated, mints none)  */
        const minted = await fetch(new URL("api/ticket", base),
            { method: "POST", headers, signal: AbortSignal.timeout(30 * 1000) })
        if (!minted.ok) {
            const data = await minted.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to mint ticket: ${data?.error ?? `HTTP ${minted.status}`}`)
        }
        const ticket = ((await minted.json()) as { ticket: string | null }).ticket ?? undefined
        const link   = clientUrl(base, { ...ref, shelf }, ticket)
        await report(formatSketchbookUri(ref), link,
            tunnel !== null && tunnel !== base ? clientUrl(tunnel, { ...ref, shelf }, ticket) : null)
        if (opts.open)
            await openUrl(link)
    }
}

