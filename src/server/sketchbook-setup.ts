/*
**  Sketch Book (SketchBook)
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                        from "node:fs"
import * as os                        from "node:os"
import * as path                      from "node:path"
import { fileURLToPath }              from "node:url"
import { stripVTControlCharacters }   from "node:util"

import { execa }                      from "execa"
import which                          from "which"
import chalk                          from "chalk"

import { version }                    from "./sketchbook-api.js"
import { probe, stopService }         from "./sketchbook-mcp.js"
import { SERVICE_ADDR, SERVICE_PORT } from "./sketchbook-service.js"

/*  the supported agent tools and their plugin installation scopes (Claude Code only)  */
export const SETUP_TOOLS  = [ "claude", "copilot", "codex" ] as const
export const SETUP_SCOPES = [ "user", "project", "local" ] as const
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

/*  log a message of the setup (on stderr, as stdout carries the results)  */
const log = (msg: string): void => {
    process.stderr.write(`sketchbook: setup: ${msg}\n`)
}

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
    opts: { cwd?: string, retries?: number, ignoreError?: string, ignoreMatch?: RegExp } = {}): Promise<void> => {
    const { cwd, retries = 1, ignoreError, ignoreMatch } = opts
    const cmdline = `${cmd} ${args.join(" ")}`
    log(`$ ${cmdline}${cwd !== undefined ? ` (cwd: ${cwd})` : ""}`)
    for (let i = 0; i < retries; i++) {
        try {
            await execa(cmd, args, { stdio: "pipe", cwd })
            return
        }
        catch (err: unknown) {
            if (i < retries - 1) {
                log(`attempt ${i + 1}/${retries} failed for "${cmdline}": retrying...`)
                await new Promise((resolve) => setTimeout(resolve, 1000))
                continue
            }
            const e = err as { exitCode?: number, stdout?: string, stderr?: string }
            if (ignoreError !== undefined
                && (ignoreMatch === undefined || ignoreMatch.test(`${e.stdout ?? ""}\n${e.stderr ?? ""}`))) {
                log(`${ignoreError} (skipped)`)
                return
            }
            if (e.stdout)
                process.stdout.write(e.stdout.replace(/\n?$/, "\n"))
            if (e.stderr)
                process.stderr.write(e.stderr.replace(/\n?$/, "\n"))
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
            log("npm global install root not writable: using \"sudo\"")
            return run("sudo", [ "npm", ...args ])
        }
        log("WARNING: npm global install root not writable and \"sudo\" not found: attempting without elevation")
    }
    return run("npm", args)
}

/*  best-effort stop of the backing service, as it would otherwise keep running the old code  */
const stopServiceQuietly = async (operation: string): Promise<void> => {
    log(`${operation}: stopping potentially running service`)
    await stopService({ addr: SERVICE_ADDR, port: SERVICE_PORT })
        .catch((err: unknown) => { log(`${operation}: service not stopped: ${err instanceof Error ? err.message : String(err)}`) })
}

/*  the arguments selecting a non-default scope (Claude Code only)  */
const scopeArgs = (tool: SetupTool, scope: SetupScope): string[] =>
    tool === "claude" && scope !== "user" ? [ "--scope", scope ] : []

/*  detect the scope of an existing plugin installation (Claude Code only), by probing
    the settings files from the strongest scope on for the plugin under "enabledPlugins"
    (enabled or disabled), falling back to scope "user"  */
export const detectPluginScope = async (tool: SetupTool): Promise<SetupScope> => {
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
                log(`detected plugin installation in scope "${scope}"`)
            return scope
        }
    }
    return "user"
}

/*  install the plugin into an agent tool, by registering the plugin marketplace
    bundled in the package directory and installing the plugin from it  */
export const setupInstall = async (tool: SetupTool, scope: SetupScope): Promise<void> => {
    requireClaudeScope(tool, scope)
    const spec = toolSpecs[tool]
    await ensureTool(spec.cli)
    log(`install: installing SketchBook ${version} plugin into ${spec.label}`)
    await run(spec.cli, [ "plugin", "marketplace", "add", pkgdir, ...scopeArgs(tool, scope) ])
    await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN, ...scopeArgs(tool, scope) ], { retries: 3 })
}

/*  update the CLI and the plugin to their latest versions, or, in development mode,
    re-build the package directory (a working copy) and re-install the plugin from it  */
export const setupUpdate = async (tool: SetupTool, scope: SetupScope, force: boolean, dev: boolean): Promise<void> => {
    requireClaudeScope(tool, scope)
    const spec = toolSpecs[tool]
    const op   = `update${dev ? "[dev]" : ""}`
    await ensureTool("npm")
    await ensureTool(spec.cli)
    await stopServiceQuietly(op)
    if (dev) {
        /*  the local plugin files are already current, but carry no version change
            in the plugin manifest, so re-install the plugin to refresh its copy  */
        log(`${op}: re-building SketchBook in ${pkgdir}`)
        await run("npm", [ "install" ], { cwd: pkgdir })
        await run("npm", [ "start", "build" ], { cwd: pkgdir })
        log(`${op}: re-installing SketchBook plugin into ${spec.label}`)
        await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN, ...scopeArgs(tool, scope) ],
            { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
        await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN, ...scopeArgs(tool, scope) ], { retries: 3 })
    }
    else {
        /*  check the latest version in the NPM registry (unknown on failure)  */
        const latest = (await execa("npm", [ "view", PACKAGE, "version" ], { stdio: "pipe", reject: false })).stdout.trim()
        if (!force && latest === version) {
            log(`${op}: SketchBook already at latest version ${version}`)
            return
        }

        /*  update the CLI (via an explicit version, as "npm update -g" never crosses a major version)  */
        log(`${op}: updating SketchBook CLI: ${version} -> ${latest !== "" ? latest : "latest"}`)
        await runNpmGlobal([ "install", "-g", `${PACKAGE}@${latest !== "" ? latest : "latest"}` ])

        /*  update the plugin by refreshing the marketplace snapshot and then the plugin
            (where Codex has no "plugin update", so re-install it there instead, and
            "plugin marketplace update" has no "--scope" option at all)  */
        log(`${op}: updating SketchBook plugin in ${spec.label}`)
        await run(spec.cli, [ "plugin", "marketplace", spec.pUpdate, MARKETPLACE ])
        if (tool !== "codex")
            await run(spec.cli, [ "plugin", "update", PLUGIN, ...scopeArgs(tool, scope) ])
        else {
            await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN ],
                { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
            await run(spec.cli, [ "plugin", spec.pInstall, PLUGIN ], { retries: 3 })
        }
    }

    /*  stop a service re-spawned by a live MCP bridge during the update,
        so it gets re-spawned with the updated code  */
    await stopServiceQuietly(op)
}

/*  uninstall the plugin and its marketplace from an agent tool and,
    unless in development mode, the CLI itself  */
export const setupUninstall = async (tool: SetupTool, scope: SetupScope, dev: boolean): Promise<void> => {
    requireClaudeScope(tool, scope)
    const spec = toolSpecs[tool]
    const op   = `uninstall${dev ? "[dev]" : ""}`
    await ensureTool("npm")
    await ensureTool(spec.cli)
    await stopServiceQuietly(op)
    log(`${op}: uninstalling SketchBook plugin from ${spec.label}`)
    await run(spec.cli, [ "plugin", spec.pRemove, PLUGIN, ...scopeArgs(tool, scope) ],
        { ignoreError: "plugin not installed", ignoreMatch: absentPlugin })
    await run(spec.cli, [ "plugin", "marketplace", "remove", MARKETPLACE, ...scopeArgs(tool, scope) ],
        { ignoreError: "plugin marketplace not registered", ignoreMatch: absentMarketplace })
    if (!dev) {
        log(`${op}: uninstalling SketchBook CLI`)
        await runNpmGlobal([ "uninstall", "-g", PACKAGE ])
    }
}

/*  enable or disable the plugin in an agent tool (where Copilot and Codex have no
    "plugin enable"/"plugin disable", so (re-)install or uninstall the plugin there)  */
export const setupToggle = async (tool: SetupTool, scope: SetupScope, action: "enable" | "disable"): Promise<void> => {
    requireClaudeScope(tool, scope)
    const spec = toolSpecs[tool]
    await ensureTool(spec.cli)
    log(`${action}: ${action === "enable" ? "enabling" : "disabling"} SketchBook plugin in ${spec.label}`)
    const args = tool === "claude" ?
        [ "plugin", action, PLUGIN, ...scopeArgs(tool, scope) ] :
        [ "plugin", action === "enable" ? spec.pInstall : spec.pRemove, PLUGIN ]
    await run(spec.cli, args, { retries: tool === "claude" ? 1 : 3 })
}

/*  probe the plugin registrations by scraping the human-readable
    output of "<cli> plugin list", whose format differs per tool  */
const pluginStatus = async (tool: SetupTool): Promise<{ scope: string, status: string }[]> => {
    const result  = await execa(toolSpecs[tool].cli, [ "plugin", "list" ], { stdio: "pipe", reject: false })
    const lines   = (result.stdout ?? "").split(/\r?\n/)
    const entries = [] as { scope: string, status: string }[]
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

/*  report the plugin registrations in an agent tool and the state of the backing service  */
export const setupStatus = async (tool: SetupTool): Promise<string> => {
    await ensureTool(toolSpecs[tool].cli)
    const rows    = [] as string[][]
    const plugins = await pluginStatus(tool)
    if (plugins.length === 0)
        rows.push([ "PLUGIN", chalk.bold(PLUGIN), "(n/a)", "not installed" ])
    for (const plugin of plugins)
        rows.push([ "PLUGIN", chalk.bold(PLUGIN), plugin.scope, plugin.status ])
    const state = await probe({ addr: SERVICE_ADDR, port: SERVICE_PORT })
    rows.push([ "SERVICE", chalk.bold(`${SERVICE_ADDR}:${SERVICE_PORT}`), "(n/a)",
        state === true ? "running" : state === false ? "occupied by foreign service" : "not running" ])
    return renderTable([ "KIND", "ID", "SCOPE", "STATUS" ], rows)
}

