/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                                          from "node:fs"
import chalk                                            from "chalk"
import type { Command }                                 from "commander"

import { SketchbookCmdService, serviceUrl,
    addrOption, portOption }                            from "./sketchbook-cmd-service.js"
import { projectDirOf }                                 from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri }      from "./sketchbook-api-url.js"
import { sessionId }                                    from "./sketchbook-service-session.js"
import { parseService, tokenOption, writeStdout }       from "./sketchbook-util-cli.js"
import type { ImportFormat }                            from "./sketchbook-util-import.js"
import { TUNNEL_SERVER }                                from "./sketchbook-util-pipenet.js"

/*  the options of importing a file into a page: the service ("local" or the base URL of a
    remote one), the optional token of the service, and the IP address and TCP port of the
    local service  */
export interface ImportOptions {
    service: string
    token?:  string
    addr:    string
    port:    number
}

/*  the media types of the import formats  */
const MEDIA_TYPE: Record<ImportFormat, string> = {
    png: "image/png",
    svg: "image/svg+xml"
}

/*  the import command of SketchBook  */
export class SketchbookCmdImport {
    /*  register the CLI command "import"  */
    static register (command: Command): void {
        command
            .argument("<uri>", "sketchbook URI \"sk:[//<shelf>][/<book>]#<page>[@]|#<alias>[@]\", " +
                "or a short form \"<book>#<page>[@]\", \"<shelf>/<book>#<page>[@]\", or \"#<page>[@]\", " +
                "where the page is required and its content is replaced, " +
                "and \"@\" imports the attachment of the page (whose preview then becomes its content)")
            .argument("<file>", "SVG or PNG file to import (\"*.svg\" or \"*.png\")")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .action(async (uri: string, file: string, opts: ImportOptions) => {
                const { canonical, format } = await SketchbookCmdImport.import(uri, file, opts)
                await writeStdout(`SketchBook: URI ▶ ${chalk.blue(canonical)}${chalk.dim(" (reference)")}\n` +
                    `SketchBook: ${format.toUpperCase()} ◀ ${chalk.blue(file)}${chalk.dim(" (import)")}\n`)
            })
    }

    /*  import an SVG or PNG file into a page, replacing its content, or into the attachment
        of a page, through the API of the service (resolving the shelf keywords like the open
        command), returning the canonical URI of the page and the format of the file  */
    static async import (uri: string, file: string, opts: ImportOptions): Promise<{ canonical: string, format: ImportFormat }> {
        const local   = opts.service === "local"
        const project = local ? projectDirOf(process.cwd()) : null
        const ref     = parseSketchbookUri(uri, project !== null ? "project" : "user")
        const page    = ref.page !== undefined ? String(ref.page) : ref.alias
        if (page === undefined)
            throw new Error("import requires a page in the URI")
        const m = file.match(/\.(svg|png)$/i)
        if (m === null)
            throw new Error(`unsupported file "${file}": expected "*.svg" or "*.png"`)
        const format = m[1].toLowerCase() as ImportFormat
        const data   = await fs.promises.readFile(file)
        if (local)
            await SketchbookCmdService.start({ ...opts, tunnel: false, tunnelServer: TUNNEL_SERVER })
        const base    = local ? serviceUrl(opts, "/").href : opts.service.replace(/\/*$/, "/")
        const headers: Record<string, string> = { "Sketchbook-Session": sessionId(), "Content-Type": MEDIA_TYPE[format] }
        if (project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const response = await fetch(new URL(`api/${ref.shelf}/${ref.book}/${page}${ref.attachment ? "@" : ""}`, base),
            { method: "POST", headers, body: data, signal: AbortSignal.timeout(120 * 1000) })
        if (!response.ok) {
            const result = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to import into book "${ref.book}": ${result?.error ?? `HTTP ${response.status}`}`)
        }
        return { canonical: formatSketchbookUri(ref), format }
    }
}
