/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                                          from "node:fs"
import chalk                                            from "chalk"
import { InvalidArgumentError }                         from "commander"
import type { Command }                                 from "commander"

import type { PageFormat, IndexEntry }                  from "../common/sketchbook-common.js"
import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri }      from "./sketchbook-api-url.js"
import { parseService, tokenOption, projectDirOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"

/*  the formats of an export  */
export type ExportFormat = Exclude<PageFormat, "excalidraw">

/*  the options of exporting a book or page: the format, the output file ("-" for stdout),
    whether to export the SVG renderings as JSON, the service ("local" or the base URL of a
    remote one), the optional token of the service, the IP address and TCP port of the local
    service, and the directory of its shelf "project"  */
export interface ExportOptions {
    format:      ExportFormat
    output?:     string
    json?:       boolean
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
}

/*  parse an export format option value  */
const parseFormat = (value: string): ExportFormat => {
    if (![ "png", "svg", "pdf" ].includes(value))
        throw new InvalidArgumentError("expected \"png\", \"svg\", or \"pdf\"")
    return value as ExportFormat
}

/*  the export command of SketchBook  */
export class SketchbookCmdExport {
    /*  register the CLI command "export"  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>][#<page>[@]|#<alias>[@]]\", " +
                "or a short form \"<book>\", \"<shelf>/<book>\", \"//<shelf>\", or \"#<page>[@]\", " +
                "where a page is required for PNG and SVG, its absence exports all pages into one PDF, " +
                "and \"@\" exports the attachment of the page (in its own format)")
            .option("-f, --format <format>", "export format: \"png\", \"svg\", or \"pdf\"", parseFormat, "pdf")
            .option("-o, --output <file>", "output file, or \"-\" for stdout " +
                "(default: \"<book>[-<page>[@]].<format>\" in the working directory, with \"--json\" stdout)")
            .option("--json", "export the SVG rendering of the page (without a page, of all pages) as JSON " +
                "[ { page, alias, hash, blank, svg }, ... ] (requires format \"svg\")", false)
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .action(async (uri: string, opts: ExportOptions) => {
                const { canonical, output, format } = await SketchbookCmdExport.export(uri, opts)
                if (output !== "-")
                    await writeStdout(`SketchBook: URI ▶ ${chalk.blue(canonical)}${chalk.dim(" (reference)")}\n` +
                        `SketchBook: ${format.toUpperCase()} ▶ ${chalk.blue(output)}${chalk.dim(" (export)")}\n`)
            })
    }

    /*  export a page as PNG, SVG, or PDF, or (without a page) all pages of a book as one PDF,
        or the attachment of a page (in its own format, as PNG or SVG), or the SVG renderings of
        a page or all pages of a book together with their index entries as JSON, through the API
        of the service (resolving the shelf keywords like the open command), into a file or onto
        stdout, returning the canonical URI, the output file, and the format  */
    static async export (uri: string, opts: ExportOptions): Promise<{ canonical: string, output: string, format: ExportFormat }> {
        const local   = opts.service === "local"
        const project = local ? projectDirFor(opts.projectDir) : null
        const ref     = parseSketchbookUri(uri, project !== null ? "project" : "user")
        const page    = ref.page !== undefined ? String(ref.page) : ref.alias
        if (opts.json && (opts.format !== "svg" || ref.attachment))
            throw new Error("JSON export requires format \"svg\" and no attachment URI")
        if (page === undefined && opts.format !== "pdf" && !opts.json)
            throw new Error(`export format "${opts.format}" requires a page in the URI`)
        const { base, headers } = await serviceAccess(opts, project)
        const fetchData = async (path: string): Promise<Response> => {
            const response = await fetch(new URL(path, base), { headers, signal: AbortSignal.timeout(120 * 1000) })
            if (!response.ok) {
                const result = await response.json().catch(() => null) as { error?: string } | null
                throw new Error(`failed to export book "${ref.book}": ${result?.error ?? `HTTP ${response.status}`}`)
            }
            return response
        }

        /*  export the SVG renderings of the selected pages with their index entries as JSON  */
        if (opts.json) {
            const index   = (await (await fetchData(`api/${ref.shelf}/${ref.book}/index.json`)).json() as { index: IndexEntry[] }).index
            const entries = index.filter((p) => ref.page !== undefined ? p.page === ref.page :
                ref.alias !== undefined ? p.alias === ref.alias : true)
            if (page !== undefined && entries.length === 0)
                throw new Error(`failed to export book "${ref.book}": no page "${page}"`)
            const pages: (Omit<IndexEntry, "attachment"> & { svg: string })[] = []
            for (const entry of entries) {
                const svg = await (await fetchData(`api/${ref.shelf}/${ref.book}/${entry.page}.svg`)).text()
                pages.push({ page: entry.page, alias: entry.alias, hash: entry.hash, blank: entry.blank, svg })
            }
            const output = opts.output ?? "-"
            const data   = `${JSON.stringify(pages, null, 4)}\n`
            if (output === "-")
                await writeStdout(data)
            else
                await fs.promises.writeFile(output, data)
            return { canonical: formatSketchbookUri(ref), output, format: "svg" }
        }

        /*  export the page, the attachment of the page, or the book  */
        const path     = page === undefined ? `api/${ref.shelf}/${ref.book}.pdf` :
            ref.attachment ? `api/${ref.shelf}/${ref.book}/${page}@` :
                `api/${ref.shelf}/${ref.book}/${page}.${opts.format}`
        const response = await fetchData(path)
        const data   = Buffer.from(await response.arrayBuffer())
        const format = ref.attachment ? (response.headers.get("Content-Type")?.startsWith("image/svg") ? "svg" : "png") : opts.format
        const output = opts.output ?? `${ref.book}${page !== undefined ? `-${page}` : ""}${ref.attachment ? "@" : ""}.${format}`
        if (output === "-")
            await writeStdout(data)
        else
            await fs.promises.writeFile(output, data)
        return { canonical: formatSketchbookUri(ref), output, format }
    }
}

