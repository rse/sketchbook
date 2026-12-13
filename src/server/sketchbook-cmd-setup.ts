/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                        from "node:fs"
import * as os                        from "node:os"
import * as path                      from "node:path"
import { setTimeout as sleep }        from "node:timers/promises"
import { fileURLToPath }              from "node:url"
import { stripVTControlCharacters }   from "node:util"

import { execa }                      from "execa"
import which                          from "which"
import chalk                          from "chalk"
import { Option }                     from "commander"
import type { Command }               from "commander"

import { SketchbookCmdService, serviceAddress,
    SERVICE_STATE_TEXT }              from "./sketchbook-cmd-service.js"
import { writeStdout, writeStderr }   from "./sketchbook-util-cli.js"
import { log, errorMessage }          from "./sketchbook-util-log.js"
import { Version }                    from "./sketchbook-util-version.js"

/*  the supported agent tools and their plugin installation scopes (Claude Code only)  */
export const SETUP_TOOLS  = [ "claude", "copilot", "codex" ] as const
export const SETUP_SCOPES = [ "user", "project", "local"   ] as const
export type SetupTool  = typeof SETUP_TOOLS[number]
export type SetupScope = typeof SETUP_SCOPES[number]

/*  the per-tool CLI, label, and plugin sub-commands to install and remove
    a plugin and to refresh the snapshot of a plugin marketplace  */
const toolSpecs: Record<SetupTool, { cli: string, label: string, pInstall: string, pRemove: string, pUpdate: string }> = {
    claude:  { cli: "claude",  label: "Claude Code CLI", pInstall: "install", pRemove: "uninstall", pUpdate: "update"  },
    copilot: { cli: "copilot", label: "Copilot CLI",     pInstall: "install", pRemove: "uninstall", pUpdate: "update"  },
    codex:   { cli: "codex",   label: "Codex CLI",       pInstall: "add",     pRemove: "remove",    pUpdate: "upgrade" }
}

/*  the plugin, its marketplace, and the NPM package of SketchBook  */
const PLUGIN      = "sketchbook@sketchbook"
const MARKETPLACE = "sketchbook"
const PACKAGE     = "@rse/sketchbook"

/*  the error outputs of all tools on removing an absent plugin or marketplace
    (only these failures are skippable, while e.g. a broken marketplace still has to fail)  */
const absentPlugin      = /\bis not installed\b|\bnot found in installed plugins\b/i
const absentMarketplace = /\bmarketplace\s+['"`]?[\w-]+['"`]?\s+(?:is\s+)?not\s+(?:found|registered|configured)\b/i

/*  the package directory, which bundles the plugin marketplace  */
const pkgdir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

/*  ensure a mandatory tool is found in $PATH  */
const ensureTool = async (tool: string): Promise<void> => {
    await which(tool).catch(() => {
        throw new Error(`mandatory tool "${tool}" not found in $PATH`)
    })
}

/*  reject a non-default scope for tools without any scope concept  */
const requireClaudeScope = (tool: SetupTool, scope: SetupScope): void => {
    if (tool !== "claude" && scope !== "user")
        throw new Error("--scope is only supported for --tool claude")
}

/*  run a sub-process, suppressing its output on success and emitting it on failure
    (a failure is skipped with "ignoreError", but only if its output matches "ignoreMatch")  */
const run = async (cmd: string, args: string[],
    opts: { cwd?: string, attempts?: number, ignoreError?: string, ignoreMatch?: RegExp } = {}): Promise<void> => {
    const { cwd, attempts = 1, ignoreError, ignoreMatch } = opts
    const cmdline = `${cmd} ${args.join(" ")}`
    log.write("info", `setup: $ ${cmdline}${cwd !== undefined ? ` (cwd: ${cwd})` : ""}`)
    for (let i = 0; i < attempts; i++) {
        try {
            await execa(cmd, args, { stdio: "pipe", cwd })
            return
        }
        catch (err: unknown) {
            if (i < attempts - 1) {
                log.write("warning", `setup: attempt ${i + 1}/${attempts} failed for "${cmdline}": retrying...`)
                await sleep(1000)
                continue
            }
            const e = err as { exitCode?: number, stdout?: string, stderr?: string }
            if (ignoreError !== undefined
                && (ignoreMatch === undefined || ignoreMatch.test(`${e.stdout ?? ""}\n${e.stderr ?? ""}`))) {
                log.write("info", `setup: ${ignoreError} (skipped)`)
                return
            }
            if (e.stdout)
                await writeStdout(e.stdout.replace(/\n?$/, "\n"))
            if (e.stderr)
                await writeStderr(e.stderr.replace(/\n?$/, "\n"))
            throw new Error(`command "${cmdline}" failed (exit code ${e.exitCode ?? -1})`, { cause: err })
        }
    }
}

/*  determine whether a global "npm" operation requires "sudo", as the directories
    it mutates are not writable (where Windows and root never require it)  */
const npmGlobalNeedsSudo = async (): Promise<boolean> => {
    if (process.platform === "win32" || process.getuid?.() === 0)
        return false
    const prefix = (await execa("npm", [ "prefix", "-g" ], { stdio: "pipe", reject: false })).stdout.trim()
    if (prefix === "")
        return false
    const accessible = (dir: string, mode: number): Promise<boolean> =>
        fs.promises.access(dir, mode).then(() => true, () => false)
    for (const dir of [ prefix, path.join(prefix, "bin"), path.join(prefix, "lib", "node_modules") ]) {
        /*  a writable directory needs no elevation, an existing but non-writable one does,
            and a missing one does unless it can be created inside a writable parent  */
        if (await accessible(dir, fs.constants.W_OK))
            continue
        if (await accessible(dir, fs.constants.F_OK) || !(await accessible(path.dirname(dir), fs.constants.W_OK)))
            return true
    }
    return false
}

/*  run a global "npm" operation, prefixed with "sudo" if necessary and available  */
const runNpmGlobal = async (args: string[]): Promise<void> => {
    if (await npmGlobalNeedsSudo()) {
        if (await which("sudo").then(() => true, () => false)) {
            log.write("info", "setup: npm global install root not writable: using \"sudo\"")
            return run("sudo", [ "npm", ...args ])
        }
        log.write("warning", "setup: npm global install root not writable and \"sudo\" not found: attempting without elevation")
    }
    return run("npm", args)
}

/*  best-effort stop of the backing service, as it would otherwise keep running the old code  */
const stopServiceQuietly = async (operation: string): Promise<void> => {
    log.write("info", `setup: ${operation}: stopping potentially running service`)
    await Promise.resolve().then(() => SketchbookCmdService.stop(serviceAddress()))
        .catch((err: unknown) => { log.write("warning", `setup: ${operation}: service not stopped: ${errorMessage(err)}`) })
}

/*  the arguments selecting a non-default scope (Claude Code only)  */
const scopeArgs = (tool: SetupTool, scope: SetupScope): string[] =>
    tool === "claude" && scope !== "user" ? [ "--scope", scope ] : []

/*  detect the scope of an existing plugin installation (Claude Code only), by probing
    the settings files from the strongest scope on for the plugin under "enabledPlugins"
    (enabled or disabled), falling back to scope "user"  */
const detectPluginScope = async (tool: SetupTool): Promise<SetupScope> => {
    if (tool !== "claude")
        return "user"
    const files: Record<SetupScope, string> = {
        local:   path.join(process.cwd(), ".claude", "settings.local.json"),
        project: path.join(process.cwd(), ".claude", "settings.json"),
        user:    path.join(os.homedir(), ".claude", "settings.json")
    }
    for (const scope of [ "local", "project", "user" ] as const) {
        /*  a missing or malformed settings file cannot register the plugin  */
        const settings = await fs.promises.readFile(files[scope], "utf8")
            .then((text) => JSON.parse(text) as { enabledPlugins?: Record<string, unknown> } | null)
            .catch(() => null)
        const plugins = settings?.enabledPlugins
        if (typeof plugins === "object" && plugins !== null && Object.hasOwn(plugins, PLUGIN)) {
            if (scope !== "user")
                log.write("info", `setup: detected plugin installation in scope "${scope}"`)
            return scope
        }
    }
    return "user"
}

/*  enable or disable the plugin in an agent tool (where Copilot and Codex have no
    "plugin enable"/"plugin disable", so (re-)install or uninstall the plugin there)  */
const togglePlugin = async (tool: SetupTool, scope: SetupScope, action: "enable" | "disable"): Promise<void> => {
    requireClaudeScope(tool, scope)
    const spec = toolSpecs[tool]
    await ensureTool(spec.cli)
    log.write("info", `setup: ${action}: ${action === "enable" ? "enabling" : "disabling"} SketchBook plugin in ${spec.label}`)
    const args = tool === "claude" ?
        [ "plugin", action, PLUGIN, ...scopeArgs(tool, scope) ] :
        [ "plugin", action === "enable" ? spec.pInstall : spec.pRemove, PLUGIN ]
    await run(spec.cli, args, { attempts: tool === "claude" ? 1 : 3 })
}

/*  probe the plugin registrations by scraping the human-readable
    output of "<cli> plugin list", whose format differs per tool  */
const pluginStatus = async (tool: SetupTool): Promise<{ scope: string, status: string }[]> => {
    const result  = await execa(toolSpecs[tool].cli, [ "plugin", "list" ], { stdio: "pipe", reject: false })
    if (result.failed)
        throw new Error(`command "${toolSpecs[tool].cli} plugin list" failed (exit code ${result.exitCode ?? -1})`)
    const lines   = result.stdout.split(/\r?\n/)
    const entries: { scope: string, status: string }[] = []
    if (tool === "claude") {
        /*  Claude Code renders one indented block per plugin, with "Scope:" and "Status:"
            fields (where field labels can consist of multiple words, like "Read from:")  */
        for (let i = 0; i < lines.length; i++) {
            if (!/(^|\s)sketchbook@sketchbook\s*$/.test(lines[i]))
                continue
            let scope  = "(unknown)"
            let status = "(unknown)"
            for (let j = i + 1; j < lines.length; j++) {
                const m = lines[j].match(/^\s+(\w[\w ]*):\s*(.+?)\s*$/)
                if (m === null)
                    break

                /*  strip the leading "✔"/"✘" glyph of the value  */
                const value = m[2].replace(/^[^\p{L}\p{N}]+/u, "")
                if (m[1] === "Scope")
                    scope = value
                else if (m[1] === "Status")
                    status = value
            }
            entries.push({ scope, status })
        }
    }
    else if (tool === "copilot") {
        /*  Copilot renders a flat bullet list without any scope or enabled/disabled state  */
        for (const line of lines)
            if (/(^|\s)sketchbook@sketchbook(\s|\(|$)/.test(line))
                entries.push({ scope: "(n/a)", status: "installed" })
    }
    else {
        /*  Codex renders a per-marketplace table whose second column is the installation status  */
        for (const line of lines) {
            const m = line.match(/^sketchbook@sketchbook\s+(not installed|installed(?:,\s*\w+)?)/)
            if (m !== null && m[1] !== "not installed")
                entries.push({ scope: "(n/a)", status: m[1] })
        }
    }
    return entries
}

/*  render a table with aligned columns  */
const renderTable = (header: string[], rows: string[][]): string => {
    const width  = (text: string): number => stripVTControlCharacters(text).length
    const widths = header.map((cell, i) => Math.max(width(cell), ...rows.map((row) => width(row[i]))))
    const line   = (cells: string[]): string =>
        `${cells.map((cell, i) => cell + " ".repeat(widths[i] - width(cell))).join("  ").trimEnd()}\n`
    return line(header.map((cell) => chalk.bold(cell))) + rows.map(line).join("")
}

/*  the CLI options of the setup commands, where the default tool is taken from
    "SKETCHBOOK_TOOL" and the default development mode from "SKETCHBOOK_SETUP_DEV"
    (read on registration, as the environment file is loaded only before it)  */
const toolOpt  = (): Option =>
    new Option("-t, --tool <tool>", "target agent tool").choices(SETUP_TOOLS).default("claude").env("SKETCHBOOK_TOOL")
const scopeOpt = (auto: boolean): Option =>
    new Option("-s, --scope <scope>", `target scope (Claude only${auto ? ", default: auto-detected" : ""})`)
        .choices(SETUP_SCOPES)
const devOpt   = (description: string): Option => {
    const env = process.env.SKETCHBOOK_SETUP_DEV ?? ""
    return new Option("-d, --dev", description).default(env !== "" && env !== "0" && env.toLowerCase() !== "false")
}

/*  the target scope: the given one, or else the auto-detected one of the plugin installation  */
const scopeOf = async (opts: { tool: SetupTool, scope?: SetupScope }): Promise<SetupScope> =>
    opts.scope ?? await detectPluginScope(opts.tool)

/*  the setup commands of SketchBook  */
export class SketchbookCmdSetup {
    /*  register the CLI sub-commands "install", "update", "uninstall",
        "enable", "disable", and "status" of command "setup"  */
    static register (command: Command): void {
        /*  the install command installs the plugin into an agent tool  */
        command.command("install")
            .description("install the SketchBook plugin into an agent tool")
            .addOption(toolOpt())
            .addOption(scopeOpt(false).default("user"))
            .action(async (opts: { tool: SetupTool, scope: SetupScope }) => {
                await SketchbookCmdSetup.install(opts.tool, opts.scope)
            })

        /*  the update command updates the CLI and the plugin  */
        command.command("update")
            .description("update the SketchBook CLI and the SketchBook plugin of an agent tool")
            .addOption(toolOpt())
            .addOption(scopeOpt(true))
            .option("-f, --force", "always perform the update, even if already at the latest version", false)
            .option("--no-force", "perform the update only if not already at the latest version")
            .addOption(devOpt("re-build the working copy of the package instead of updating from the NPM registry"))
            .option("--no-dev", "update from the NPM registry")
            .action(async (opts: { tool: SetupTool, scope?: SetupScope, force: boolean, dev: boolean }) => {
                await SketchbookCmdSetup.update(opts.tool, await scopeOf(opts), opts.force, opts.dev)
            })

        /*  the uninstall command uninstalls the plugin and the CLI  */
        command.command("uninstall")
            .description("uninstall the SketchBook plugin of an agent tool and the SketchBook CLI")
            .addOption(toolOpt())
            .addOption(scopeOpt(true))
            .addOption(devOpt("keep the SketchBook CLI, as it is a working copy"))
            .option("--no-dev", "also uninstall the SketchBook CLI")
            .action(async (opts: { tool: SetupTool, scope?: SetupScope, dev: boolean }) => {
                await SketchbookCmdSetup.uninstall(opts.tool, await scopeOf(opts), opts.dev)
            })

        /*  the enable and disable commands toggle the plugin  */
        for (const action of [ "enable", "disable" ] as const) {
            command.command(action)
                .description(`${action} the SketchBook plugin of an agent tool`)
                .addOption(toolOpt())
                .addOption(scopeOpt(true))
                .action(async (opts: { tool: SetupTool, scope?: SetupScope }) => {
                    await SketchbookCmdSetup[action](opts.tool, await scopeOf(opts))
                })
        }

        /*  the status command reports the plugin registrations and the service state  */
        command.command("status")
            .description("report the SketchBook plugin registrations of an agent tool and the service state")
            .addOption(toolOpt())
            .action(async (opts: { tool: SetupTool }) => {
                await writeStdout(await SketchbookCmdSetup.status(opts.tool))
            })
    }

    /*  install the plugin into an agent tool, by registering the plugin marketplace
        bundled in the package directory and installing the plugin from it  */
    static async install (tool: SetupTool, scope: SetupScope): Promise<void> {
        requireClaudeScope(tool, scope)
        const spec = toolSpecs[tool]
        await ensureTool(spec.cli)
        log.write("info", `setup: install: installing SketchBook ${Version.current()} plugin into ${spec.label}`)
        await run(spec.cli, [ "plugin", "marketplace", "add", pkgdir, ...scopeArgs(tool, scope) ])
        await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN, ...scopeArgs(tool, scope) ], { attempts: 3 })
    }

    /*  update the CLI and the plugin to their latest versions, or, in development mode,
        re-build the package directory (a working copy) and re-install the plugin from it  */
    static async update (tool: SetupTool, scope: SetupScope, force: boolean, dev: boolean): Promise<void> {
        requireClaudeScope(tool, scope)
        const spec = toolSpecs[tool]
        const op   = `update${dev ? "[dev]" : ""}`
        await ensureTool("npm")
        await ensureTool(spec.cli)
        if (dev) {
            /*  the local plugin files are already current, but carry no version change
                in the plugin manifest, so re-install the plugin to refresh its copy  */
            await stopServiceQuietly(op)
            log.write("info", `setup: ${op}: re-building SketchBook in ${pkgdir}`)
            await run("npm", [ "install" ], { cwd: pkgdir })
            await run("npm", [ "start", "build" ], { cwd: pkgdir })
            log.write("info", `setup: ${op}: re-installing SketchBook plugin into ${spec.label}`)
            await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN, ...scopeArgs(tool, scope) ],
                { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
            await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN, ...scopeArgs(tool, scope) ], { attempts: 3 })
        }
        else {
            /*  check the latest version directly in the NPM registry (current one on failure)  */
            const current = Version.current()
            const latest  = await Version.latest(true)
            if (!force && latest === current) {
                log.write("info", `setup: ${op}: SketchBook already at latest version ${current}`)
                return
            }
            await stopServiceQuietly(op)

            /*  update the CLI (via an explicit version, as "npm update -g" never crosses a major version)  */
            log.write("info", `setup: ${op}: updating SketchBook CLI: ${current} -> ${latest}`)
            await runNpmGlobal([ "install", "-g", `${PACKAGE}@${latest}` ])

            /*  update the plugin by refreshing the marketplace snapshot and then the plugin
                (where Codex has no "plugin update", so re-install it there instead, and
                "plugin marketplace update" has no "--scope" option at all)  */
            log.write("info", `setup: ${op}: updating SketchBook plugin in ${spec.label}`)
            await run(spec.cli, [ "plugin", "marketplace", spec.pUpdate, MARKETPLACE ])
            if (tool !== "codex")
                await run(spec.cli, [ "plugin", "update", PLUGIN, ...scopeArgs(tool, scope) ])
            else {
                await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN ],
                    { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
                await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN ], { attempts: 3 })
            }
        }

        /*  stop a service re-spawned by a live MCP bridge during the update,
            so it gets re-spawned with the updated code  */
        await stopServiceQuietly(op)
    }

    /*  uninstall the plugin and its marketplace from an agent tool and,
        unless in development mode, the CLI itself  */
    static async uninstall (tool: SetupTool, scope: SetupScope, dev: boolean): Promise<void> {
        requireClaudeScope(tool, scope)
        const spec = toolSpecs[tool]
        const op   = `uninstall${dev ? "[dev]" : ""}`
        if (!dev)
            await ensureTool("npm")
        await ensureTool(spec.cli)
        await stopServiceQuietly(op)
        log.write("info", `setup: ${op}: uninstalling SketchBook plugin from ${spec.label}`)
        await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN, ...scopeArgs(tool, scope) ],
            { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
        await run(spec.cli, [ "plugin", "marketplace", "remove", MARKETPLACE, ...scopeArgs(tool, scope) ],
            { ignoreError: "plugin marketplace not registered", ignoreMatch: absentMarketplace })
        if (!dev) {
            log.write("info", `setup: ${op}: uninstalling SketchBook CLI`)
            await runNpmGlobal([ "uninstall", "-g", PACKAGE ])
        }
    }

    /*  enable the plugin in an agent tool  */
    static async enable (tool: SetupTool, scope: SetupScope): Promise<void> {
        await togglePlugin(tool, scope, "enable")
    }

    /*  disable the plugin in an agent tool  */
    static async disable (tool: SetupTool, scope: SetupScope): Promise<void> {
        await togglePlugin(tool, scope, "disable")
    }

    /*  report the plugin registrations in an agent tool and the state of the backing service  */
    static async status (tool: SetupTool): Promise<string> {
        await ensureTool(toolSpecs[tool].cli)
        const plugins = await pluginStatus(tool)
        const rows    = (plugins.length > 0 ? plugins : [ { scope: "(n/a)", status: "not installed" } ])
            .map((plugin) => [ "PLUGIN", chalk.bold(PLUGIN), plugin.scope, plugin.status ])
        const service = serviceAddress()
        const state   = await SketchbookCmdService.status(service)
        rows.push([ "SERVICE", chalk.bold(`${service.addr}:${service.port}`), "(n/a)", SERVICE_STATE_TEXT[state] ])
        return renderTable([ "KIND", "ID", "SCOPE", "STATUS" ], rows)
    }
}

