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
import { serveMcp, ensureService, stopService, probe,
    serviceUrl, SERVE_ENV }                              from "./sketchbook-mcp.js"
import type { McpOptions, ServiceRef }                   from "./sketchbook-mcp.js"
import { serveService, SERVICE_ADDR, SERVICE_PORT,
    TUNNEL_SERVER }                                      from "./sketchbook-service.js"
import type { ServiceOptions }                           from "./sketchbook-service.js"
import { SETUP_TOOLS, SETUP_SCOPES, detectPluginScope,
    setupInstall, setupUpdate, setupUninstall,
    setupToggle, setupStatus }                           from "./sketchbook-setup.js"
import type { SetupTool, SetupScope }                    from "./sketchbook-setup.js"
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

/*  the service command manages the backing service through its sub-commands  */
const service = program.command("service")
    .description("manage the SketchBook backing service")

/*  the service start command starts the backing service detached (or runs it in the
    foreground), serving HTTP endpoints for the web and the MCP tools over HTTP, where
    the detached service is this command again, marked through the environment  */
service.command("start")
    .description("start the SketchBook backing service over HTTP (or run it in the foreground)")
    .option("-f, --foreground", "run the service in the foreground, logging to the terminal", false)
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
    .action(async (opts: ServiceOptions & { foreground: boolean }) => {
        if (opts.foreground || process.env[SERVE_ENV] === "1") {
            Reflect.deleteProperty(process.env, SERVE_ENV)
            await serveService(opts)
        }
        else {
            const started = await ensureService(opts)
            await writeStdout(`service on ${opts.addr}:${opts.port}: ${started ? "started" : "already running"}\n`)
        }
    })

/*  the service stop command stops a running backing service  */
service.command("stop")
    .description("stop the running SketchBook backing service")
    .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
    .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
    .action(async (opts: Pick<ServiceRef, "addr" | "port">) => {
        const stopped = await stopService(opts)
        await writeStdout(`service on ${opts.addr}:${opts.port}: ${stopped ? "stopped" : "not running"}\n`)
    })

/*  the service status command reports whether the backing service is running
    (with exit code 0 if it is running, else 1)  */
service.command("status")
    .description("report the status of the SketchBook backing service")
    .option("-a, --addr <addr>", "IP address of the service", SERVICE_ADDR)
    .option("-p, --port <port>", "TCP port of the service", parseInteger(1, 65535), SERVICE_PORT)
    .action(async (opts: Pick<ServiceRef, "addr" | "port">) => {
        const state  = await probe(opts)
        const status = state === true ? "running" : state === false ? "occupied by foreign service" : "not running"
        await writeStdout(`service on ${opts.addr}:${opts.port}: ${status}\n`)
        if (state !== true)
            process.exit(1)
    })

/*  the setup command manages the installation of SketchBook into an agent tool
    through its sub-commands, where the default tool is taken from "SKETCHBOOK_TOOL"
    and the default development mode from "SKETCHBOOK_SETUP_DEV"  */
const setup = program.command("setup")
    .description("install, update, or uninstall the SketchBook CLI and plugin")
const envDev    = process.env.SKETCHBOOK_SETUP_DEV ?? ""
const devDflt   = envDev !== "" && envDev !== "0" && envDev.toLowerCase() !== "false"
const toolOpt   = (): Option =>
    new Option("-t, --tool <tool>", "target agent tool").choices(SETUP_TOOLS).default("claude").env("SKETCHBOOK_TOOL")
const scopeOpt  = (auto: boolean): Option =>
    new Option("-s, --scope <scope>", `target scope (Claude only${auto ? ", default: auto-detected" : ""})`)
        .choices(SETUP_SCOPES)
const devOpt    = (description: string): Option =>
    new Option("-d, --dev", description).default(devDflt)
const scopeOf   = async (opts: { tool: SetupTool, scope?: SetupScope }): Promise<SetupScope> =>
    opts.scope ?? await detectPluginScope(opts.tool)

/*  the setup install command installs the plugin into an agent tool  */
setup.command("install")
    .description("install the SketchBook plugin into an agent tool")
    .addOption(toolOpt())
    .addOption(scopeOpt(false).default("user"))
    .action(async (opts: { tool: SetupTool, scope: SetupScope }) => {
        await setupInstall(opts.tool, opts.scope)
    })

/*  the setup update command updates the CLI and the plugin  */
setup.command("update")
    .description("update the SketchBook CLI and the SketchBook plugin of an agent tool")
    .addOption(toolOpt())
    .addOption(scopeOpt(true))
    .option("-f, --force", "always perform the update, even if already at the latest version", false)
    .addOption(devOpt("re-build the working copy of the package instead of updating from the NPM registry"))
    .action(async (opts: { tool: SetupTool, scope?: SetupScope, force: boolean, dev: boolean }) => {
        await setupUpdate(opts.tool, await scopeOf(opts), opts.force, opts.dev)
    })

/*  the setup uninstall command uninstalls the plugin and the CLI  */
setup.command("uninstall")
    .description("uninstall the SketchBook plugin of an agent tool and the SketchBook CLI")
    .addOption(toolOpt())
    .addOption(scopeOpt(true))
    .addOption(devOpt("keep the SketchBook CLI, as it is a working copy"))
    .action(async (opts: { tool: SetupTool, scope?: SetupScope, dev: boolean }) => {
        await setupUninstall(opts.tool, await scopeOf(opts), opts.dev)
    })

/*  the setup enable and disable commands toggle the plugin  */
for (const action of [ "enable", "disable" ] as const) {
    setup.command(action)
        .description(`${action} the SketchBook plugin of an agent tool`)
        .addOption(toolOpt())
        .addOption(scopeOpt(true))
        .action(async (opts: { tool: SetupTool, scope?: SetupScope }) => {
            await setupToggle(opts.tool, await scopeOf(opts), action)
        })
}

/*  the setup status command reports the plugin registrations and the service state  */
setup.command("status")
    .description("report the SketchBook plugin registrations of an agent tool and the service state")
    .addOption(toolOpt())
    .action(async (opts: { tool: SetupTool }) => {
        await writeStdout(await setupStatus(opts.tool))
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

