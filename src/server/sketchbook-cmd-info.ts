/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import type { BookInfo, IndexEntry }                    from "../common/sketchbook-common.js"
import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { parseService, tokenOption, projectDirOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"
import { log, errorMessage }                            from "./sketchbook-util-log.js"

/*  the options of determining the information about a book or page: the service ("local" or the
    base URL of a remote one), the optional token of the service, the IP address and TCP port of
    the local service, the directory of its shelf "project", and whether to report as JSON  */
export interface InfoOptions {
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
    json:        boolean
}

/*  the information about a book or page: its canonical URI, whether it exists, and of an existing
    book the id of its shelf, its book information, and the entries of its index, plus of an
    existing page its number, alias, and the format of its attachment  */
export interface Info extends Partial<BookInfo> {
    uri:     string
    exists:  boolean
    shelf?:  string
    index?:  IndexEntry[]
    page?:   { page: number, alias: string | null, attachment: string | null }
}

/*  the info command of SketchBook  */
export class SketchbookCmdInfo {
    /*  register the CLI command "info", exiting with 0 for an existing book or page,
        1 for a missing one, and 2 on an error (like grep)  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>|#<alias>]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>\", " +
                "where a page checks this page, and its absence the book")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .option("--json", "report the URI, its existence, and its information (with the index of the book) as JSON", false)
            .action(async (uri: string, opts: InfoOptions) => {
                let info: Info
                try {
                    info = await SketchbookCmdInfo.info(uri, opts)
                }
                catch (err: unknown) {
                    log.write("error", errorMessage(err))
                    process.exitCode = 2
                    return
                }
                if (opts.json)
                    await writeStdout(`${JSON.stringify(info, null, 4)}\n`)
                else {
                    const details = info.exists ?
                        ` (existing, shelf ${info.shelf}, ${info.pages} pages, ${info.attachments} attachments, ` +
                        `modified ${new Date(info.modified ?? 0).toISOString()})` : " (missing)"
                    await writeStdout(`SketchBook: URI ▶ ${chalk.blue(info.uri)}${chalk.dim(details)}\n`)
                }
                process.exitCode = info.exists ? 0 : 1
            })
    }

    /*  determine the information about a book or, with a page, a page, through the API of the
        service (resolving the shelf keywords like the open command), where only a "missing" error
        reported by the service itself (and not by a tunnel or proxy) means a missing book or page  */
    static async info (uri: string, opts: InfoOptions): Promise<Info> {
        const local   = opts.service === "local"
        const project = local ? projectDirFor(opts.projectDir) : null
        const ref     = noAttachment(parseSketchbookUri(uri, project !== null ? "project" : "user"), "info")
        const result: Info = { uri: formatSketchbookUri(ref), exists: false }
        const { base, headers } = await serviceAccess(opts, project)
        const fetchJson = async (what: string, url: string): Promise<{ response: Response, data: unknown } | null> => {
            const response = await fetch(new URL(url, base), { headers, signal: AbortSignal.timeout(30 * 1000) })
            const data = await response.json().catch(() => null) as { error?: unknown } | null
            if (response.ok)
                return { response, data }
            if (response.status === 404 && typeof data?.error === "string")
                return null
            throw new Error(`failed to read ${what} of book "${ref.book}": ` +
                `${typeof data?.error === "string" ? data.error : `HTTP ${response.status}`}`)
        }

        /*  determine the book information and the id of its shelf  */
        const book = await fetchJson("information", `api/${ref.shelf}/${ref.book}/info`)
        if (book === null)
            return result
        const { created, modified, pages, attachments } = book.data as BookInfo
        Object.assign(result, { exists: true, shelf: book.response.headers.get("Sketchbook-Shelf") ?? ref.shelf,
            created, modified, pages, attachments })

        /*  determine the index of the book, and the page among its pages  */
        const index = await fetchJson("index", `api/${ref.shelf}/${ref.book}/index.json`)
        if (index !== null)
            result.index = (index.data as { index: IndexEntry[] }).index
        if (ref.page !== undefined || ref.alias !== undefined) {
            const entry = result.index?.find((p) => ref.page !== undefined ? p.page === ref.page : p.alias === ref.alias)
            result.exists = entry !== undefined
            if (entry !== undefined)
                result.page = { page: entry.page, alias: entry.alias, attachment: entry.attachment }
        }
        return result
    }
}

