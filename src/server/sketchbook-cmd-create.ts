/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { parseService, tokenOption, projectDirOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"

/*  the options of creating a book or page: the service ("local" or the base URL of a remote
    one), the optional token of the service, the IP address and TCP port of the local service,
    the directory of its shelf "project", and whether to report as JSON  */
export interface CreateOptions {
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
    json:        boolean
}

/*  the create command of SketchBook  */
export class SketchbookCmdCreate {
    /*  register the CLI command "create"  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where a page creates just this empty page, and its absence the book with its first empty page")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .option("--json", "report the URI and whether it was created as JSON", false)
            .action(async (uri: string, opts: CreateOptions) => {
                const { uri: canonical, created } = await SketchbookCmdCreate.create(uri, opts)
                await writeStdout(opts.json ?
                    `${JSON.stringify({ uri: canonical, created }, null, 4)}\n` :
                    `SketchBook: URI ▶ ${chalk.blue(canonical)}${chalk.dim(created ? " (created)" : " (existing)")}\n`)
            })
    }

    /*  create a book with its first empty page or, with a page, an empty page (the next one, or one
        with an unknown alias), keeping an existing book or page untouched, through the API of the
        service (resolving the shelf keywords like the open command), returning the canonical URI
        and whether it was created  */
    static async create (uri: string, opts: CreateOptions): Promise<{ uri: string, created: boolean }> {
        const local   = opts.service === "local"
        const project = local ? projectDirFor(opts.projectDir) : null
        const ref     = noAttachment(parseSketchbookUri(uri, project !== null ? "project" : "user"), "create")
        const page    = ref.page ?? ref.alias
        const { base, headers } = await serviceAccess(opts, project)
        const response = await fetch(new URL("api/create", base), {
            method:  "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body:    JSON.stringify({ shelf: ref.shelf, book: ref.book, page }),
            signal:  AbortSignal.timeout(30 * 1000)
        })
        const data = await response.json().catch(() => null) as { created?: boolean, error?: string } | null
        if (!response.ok)
            throw new Error(`failed to create ${page !== undefined ? `page "${page}" of ` : ""}book "${ref.book}": ` +
                `${data?.error ?? `HTTP ${response.status}`}`)
        return { uri: formatSketchbookUri(ref), created: data?.created === true }
    }
}

