/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import chalk                                            from "chalk"
import { InvalidArgumentError, Option }                 from "commander"
import type { Command }                                 from "commander"

import { SHARE_TTL_MAX, SHARE_MODES, SHARE_GRANTS,
    SHARE_LABEL, SHARE_LABELS }                         from "../common/sketchbook-common.js"
import type { Info, Share, ShareMode,
    ShareGrant }                                        from "../common/sketchbook-common.js"
import { serviceAccess, addrOption, portOption }        from "./sketchbook-cmd-service.js"
import { projectDirFor }                                from "./sketchbook-api-store.js"
import { parseSketchbookUri, formatSketchbookUri,
    noAttachment }                                      from "./sketchbook-api-url.js"
import { clientUrl }                                    from "./sketchbook-service-session.js"
import { parseService, tokenOption, projectDirOption,
    writeStdout }                                       from "./sketchbook-util-cli.js"

/*  the options of sharing a book: the service ("local" or the base URL of a remote one), the
    optional token of the service, the IP address and TCP port of the local service, the
    directory of its shelf "project", the mode, the grants, the label, and the optional validity
    (in seconds) of a created share, and which share to revoke instead  */
export interface ShareOptions {
    service:     string
    token?:      string
    addr:        string
    port:        number
    projectDir?: string
    mode:        ShareMode
    grant?:      ShareGrant[]
    label:       string
    ttl?:        number
    revoke?:     string
}

/*  parse a label of a share  */
const parseLabel = (value: string): string => {
    if (!SHARE_LABELS.test(value))
        throw new InvalidArgumentError("expected 1 to 64 printable characters")
    return value
}

/*  parse a grant of a share, collecting the repeated ones
    (as "argParser" replaces the validation of "choices")  */
const parseGrant = (value: string, previous: ShareGrant[] = []): ShareGrant[] => {
    const grant = SHARE_GRANTS.find((candidate) => candidate === value)
    if (grant === undefined)
        throw new InvalidArgumentError(`expected one of ${SHARE_GRANTS.join(", ")}`)
    return [ ...previous, grant ]
}

/*  parse a duration "<n>[smhd]" (seconds, minutes, hours, or days) into seconds  */
const parseDuration = (value: string): number => {
    const m = /^(\d+)([smhd]?)$/.exec(value)
    if (m === null)
        throw new InvalidArgumentError("expected \"<n>[smhd]\"")
    const seconds = Number(m[1]) * { "": 1, s: 1, m: 60, h: 60 * 60, d: 24 * 60 * 60 }[m[2] as "" | "s" | "m" | "h" | "d"]
    if (seconds < 60 || seconds > SHARE_TTL_MAX)
        throw new InvalidArgumentError(`expected between 1 minute and ${SHARE_TTL_MAX / (24 * 60 * 60)} days`)
    return seconds
}

/*  format a time (in milliseconds since the epoch) in local time as "YYYY-MM-DD HH:MM"  */
const timestamp = (time: number): string => {
    const d   = new Date(time)
    const pad = (n: number): string => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/*  describe a share by its mode, grants, label, and expiration  */
export const describeShare = (share: Share): string =>
    `${share.mode}${share.grants.map((grant) => `+${grant}`).join("")}, ` +
    `"${share.label}", until ${timestamp(share.expires)}`

/*  render the links of a share below the base URLs of the service per scope  */
export const shareLinks = (share: Share, bases: { scope: string, url: string }[]): string =>
    bases.map(({ scope, url }) =>
        `SketchBook: URL ▶ ${chalk.blue(clientUrl(url, { shelf: share.shelf, book: share.book }, share.id))}` +
        `${chalk.dim(` (${share.mode}, ${scope})`)}\n`).join("")

/*  the share command of SketchBook  */
export class SketchbookCmdShare {
    /*  register the CLI command "share"  */
    static register (command: Command): void {
        command
            .argument("[uri]", "sketchbook URI \"sk:[//<shelf>][/<book>]\", " +
                "or a short form \"<book>\" or \"<shelf>/<book>\" (not needed for \"--revoke\")")
            .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
            .addOption(tokenOption("authentication token of the service"))
            .addOption(addrOption("IP address of the service"))
            .addOption(portOption("TCP port of the service"))
            .addOption(projectDirOption())
            .addOption(new Option("-m, --mode <mode>", "mode of the share (only viewing, or also editing the pages)")
                .choices(SHARE_MODES).default("read-only"))
            .addOption(new Option("-g, --grant <grant>", "grant of a read-write share (repeatable)")
                .choices(SHARE_GRANTS).argParser(parseGrant))
            .option("-L, --label <label>", "label of the share, naming the guest", parseLabel, SHARE_LABEL)
            .option("-t, --ttl <duration>", "validity of the share \"<n>[smhd]\" (default: 7d)", parseDuration)
            .option("-r, --revoke <id>", "revoke the share \"S-<id>\" instead")
            .action(async (uri: string | undefined, opts: ShareOptions) => {
                await writeStdout(await SketchbookCmdShare.share(uri, opts))
            })
    }

    /*  create a share of a book (reporting its links below the base URLs of the service for
        other devices), or revoke a share, through the API of the service, returning the report
        (where "sketchbook access" lists the shares of a book)  */
    static async share (uri: string | undefined, opts: ShareOptions): Promise<string> {
        const local   = opts.service === "local"
        const project = local ? projectDirFor(opts.projectDir) : null
        const { base, headers } = await serviceAccess(opts, project)
        const request = async (method: string, path: string, body?: unknown): Promise<Response> => {
            const response = await fetch(new URL(path, base), { method,
                headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
                body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30 * 1000) })
            if (!response.ok) {
                const data = await response.json().catch(() => null) as { error?: string } | null
                throw new Error(`failed to ${opts.revoke !== undefined ? "revoke" : "create"} share: ` +
                    `${data?.error ?? `HTTP ${response.status}`}`)
            }
            return response
        }

        /*  revoke a share  */
        if (opts.revoke !== undefined) {
            await request("DELETE", `api/shares/${encodeURIComponent(opts.revoke)}`)
            return `SketchBook: Share ▶ ${chalk.blue(opts.revoke)}${chalk.dim(" (revoked)")}\n`
        }

        /*  create a share of a book, linked below the base URLs of the service for other devices
            (or else below its base URL)  */
        const ref = noAttachment(parseSketchbookUri(uri ?? "", project !== null ? "project" : "user"), "share")
        if ((opts.grant ?? []).length > 0 && opts.mode !== "read-write")
            throw new Error("grants require mode \"read-write\"")
        const share = await (await request("POST", "api/shares", { shelf: ref.shelf, book: ref.book,
            mode: opts.mode, grants: opts.grant ?? [], label: opts.label,
            ...(opts.ttl !== undefined ? { ttl: opts.ttl } : {}) })).json() as Share
        const info  = await (await request("GET", "api/info")).json() as Info
        const bases = [ { scope: "direct", url: info.directUrl }, { scope: "tunnel", url: info.tunnelUrl } ]
            .flatMap(({ scope, url }) => url !== null ? [ { scope, url } ] : [])
        return `SketchBook: URI ▶ ${chalk.blue(formatSketchbookUri({ shelf: share.shelf, book: share.book }))}` +
            `${chalk.dim(` (shared as ${share.id}: ${describeShare(share)})`)}\n` +
            shareLinks(share, bases.length > 0 ? bases : [ { scope: local ? "local" : "service", url: base } ])
    }
}

