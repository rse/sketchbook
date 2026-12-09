#!/usr/bin/env node
/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { Command, CommanderError, InvalidArgumentError,
    Option }                                             from "commander"
import chalk                                             from "chalk"
import open                                              from "open"

import { SketchBook, version }                           from "./sketchbook-api.js"
import { serveMcp, ensureService, serviceUrl }           from "./sketchbook-mcp.js"
import type { McpOptions }                               from "./sketchbook-mcp.js"
import { serveService, SERVICE_ADDR, SERVICE_PORT,
    TUNNEL_SERVER }                                      from "./sketchbook-service.js"
import type { ServiceOptions }                           from "./sketchbook-service.js"
import { projectDirOf }                                  from "./sketchbook-store.js"
import { parseSketchbookUrl, clientUrl, sessionId }      from "./sketchbook-url.js"

/*  the options of the default command: the service ("local" or the base URL of a remote one),
    the optional token of the service, the IP address and TCP port of the local service,
    and whether to open the rich client in the default browser  */
interface OpenOptions {
    service: string
    token?:  string
    addr:    string
    port:    number
    open:    boolean
}

/*  create a parser of an integer option value within a range  */
const parseInteger = (min: number, max: number) => (value: string): number => {
    const n = Number(value)
    if (!/^\d+$/.test(value) || n < min || n > max)
        throw new InvalidArgumentError(`expected an integer in range ${min}..${max}`)
    return n
}

/*  parse a service option value: "local" or an HTTP(S) base URL  */
const parseService = (value: string): string => {
    if (value !== "local" && !(URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)))
        throw new InvalidArgumentError("expected \"local\" or \"http[s]://<server>[:<port>][/<path>]\"")
    return value
}

/*  collect the values of a repeatable option  */
const collect = (value: string, previous: string[] = []): string[] => [ ...previous, value ]

/*  create a token option, falling back to the environment variable "SKETCHBOOK_TOKEN",
    which keeps the token out of the process list  */
const tokenOption = (description: string): Option =>
    new Option("-k, --token <token>", description).env("SKETCHBOOK_TOKEN")

/*  write a buffer to a standard stream, awaiting the write callback
    which only fires once the data has been flushed to the underlying
    pipe, so a subsequent "process.exit" cannot truncate the output  */
const writeStream = (stream: NodeJS.WriteStream, data: Buffer | string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
        stream.write(data, (err) => {
            if (err)
                reject(err)
            else
                resolve()
        })
    })
const writeStdout = (data: Buffer | string): Promise<void> => writeStream(process.stdout, data)
const writeStderr = (data: Buffer | string): Promise<void> => writeStream(process.stderr, data)

/*  the help, version, and usage-error output Commander produces, which
    is collected instead of written directly, as Commander writes it
    synchronously and then terminates the process, truncating a piped
    stream; the settings are established before the sub-commands are
    created, so they are inherited by all of them  */
let commanderOut = ""
let commanderErr = ""

/*  set up the command line program, whose default command opens a book in the rich client
    (within a fresh session, bound to the project directory of the working directory),
    where its options precede any sub-command, as the sub-commands share their names  */
const program = new Command()
program.name("sketchbook")
    .description("Easy Sketching Your Concepts")
    .version(version)
    .configureOutput({
        writeOut: (str: string) => { commanderOut += str },
        writeErr: (str: string) => { commanderErr += str }
    })
    .exitOverride()
    .enablePositionalOptions()
    .argument("[url]", "sketchbook URL \"sketchbook:[//{temp,user,project}][/<book>][#<page>|#<alias>]\"")
    .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
    .addOption(tokenOption("authentication token of the service"))
    .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
    .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
    .option("--no-open", "do not open the rich client in the default browser")
    .action(async (url: string | undefined, opts: OpenOptions) => {
        const local   = opts.service === "local"
        const session = sessionId()
        const project = projectDirOf(process.cwd())
        const ref     = { ...parseSketchbookUrl(url ?? "sketchbook:", project !== null ? "project" : "user"), session }
        if (local)
            await ensureService({ ...opts, tunnel: false, tunnelServer: TUNNEL_SERVER })
        const base    = local ? serviceUrl(opts, "/").href : `${opts.service.replace(/\/+$/, "")}/`
        const headers: Record<string, string> = { "Sketchbook-Session": session }
        if (local && project !== null)
            headers["Sketchbook-Project"] = project
        if (opts.token)
            headers.Authorization = `Bearer ${opts.token}`
        const response = await fetch(new URL(`api/${ref.scope}/${ref.book}`, base), { method: "POST", headers })
        if (!response.ok) {
            const data = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(`failed to open book "${ref.book}": ${data?.error ?? `HTTP ${response.status}`}`)
        }
        const link = clientUrl(base, ref, opts.token)
        await writeStdout(`${link}\n`)
        if (opts.open)
            await open(link)
    })

/*  the mcp command bridges the MCP tools of the service to stdio,
    starting a local service detached on the fly  */
program.command("mcp")
    .description("serve the SketchBook commands as MCP tools over stdio (via the service)")
    .option("-s, --service <service>", "service: \"local\" or \"http[s]://<server>[:<port>][/<path>]\"", parseService, "local")
    .addOption(tokenOption("authentication token of the service"))
    .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
    .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
    .option("-T, --tunnel", "expose a started service through a pipenet tunnel", false)
    .option("-S, --tunnel-server <server>", "pipenet tunnel server of a started service", TUNNEL_SERVER)
    .option("-N, --tunnel-name <name>", "requested pipenet tunnel name of a started service")
    .action(async (opts: McpOptions) => {
        await serveMcp(opts)
        process.exit(0)
    })

/*  the service command runs the backing service, serving HTTP
    endpoints for the web and the MCP tools over HTTP  */
program.command("service")
    .description("run the SketchBook backing service over HTTP")
    .option("-a, --addr <addr>", "IP address to listen on", SERVICE_ADDR)
    .option("-p, --port <port>", "TCP port to listen on", parseInteger(1, 65535), SERVICE_PORT)
    .option("-t, --timeout <seconds>", "stop after <seconds> of inactivity (0: never)", parseInteger(0, 2 ** 31), 0)
    .option("-T, --tunnel", "expose the service through a pipenet tunnel", false)
    .option("-S, --tunnel-server <server>", "pipenet tunnel server", TUNNEL_SERVER)
    .option("-N, --tunnel-name <name>", "requested pipenet tunnel name")
    .addOption(tokenOption("authentication token required on the MCP and API endpoints"))
    .option("-C, --tls-cert <file>", "TLS certificate file (PEM) for serving HTTPS")
    .option("-K, --tls-key <file>", "TLS private key file (PEM) for serving HTTPS")
    .option("-L, --letsencrypt", "serve HTTPS with a Let's Encrypt certificate for the (public) IP address", false)
    .option("-D, --letsencrypt-domain <domain>", "additional DNS name of the Let's Encrypt certificate (repeatable)", collect)
    .option("--temp-dir <dir>", "directory of scope \"temp\", removed on stop (default: unique temporary directory)")
    .option("--user-dir <dir>", "directory of scope \"user\" (default: \"$HOME/.sketchbook/\")")
    .option("--project-dir <dir>", "directory of scope \"project\" for all sessions (default: \"<git-root>/.sketchbook/\" per session)")
    .action(async (opts: ServiceOptions) => {
        await serveService(opts)
    })

/*  the version command prints the version of SketchBook  */
program.command("version")
    .description("print the version of SketchBook")
    .action(async () => {
        const sketchbook = new SketchBook()
        await writeStdout(`${sketchbook.version()}\n`)
    })

/*  run the command line program  */
try {
    await program.parseAsync()
}
catch (err) {
    /*  Commander requested the termination (help, version, or a usage
        error), so flush its own already rendered output and adopt its
        exit code instead of reporting the control-flow error  */
    if (err instanceof CommanderError) {
        await writeStdout(commanderOut)
        await writeStderr(commanderErr)
        process.exit(err.exitCode)
    }

    /*  include the cause chain, as e.g. I/O failures
        carry the underlying error only in the cause  */
    let msg = err instanceof Error ? err.message : String(err)
    for (let cause = err instanceof Error ? err.cause : undefined;
        cause instanceof Error;
        cause = cause.cause)
        msg += `: ${cause.message}`
    await writeStderr(`sketchbook: ${chalk.red("ERROR:")} ${msg}\n`)
    process.exit(1)
}

