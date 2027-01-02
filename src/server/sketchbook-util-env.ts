/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as os                       from "node:os"
import * as path                     from "node:path"

import { config as dotenvxConfig }   from "@dotenvx/dotenvx"
import { parse as shellParse }       from "shell-quote"
import type { Command }              from "commander"

/*  the environment file of SketchBook  */
export const ENV_FILE = path.join(os.homedir(), ".sketchbook", ".env")

/*  the environment variable with the default options of a command
    "sketchbook <xxx> [<yyy>]": "SKETCHBOOK_<XXX>[_<YYY>]_FLAGS"  */
export const flagsVar = (names: string[]): string =>
    `SKETCHBOOK_${names.join("_").toUpperCase().replaceAll("-", "_")}_FLAGS`

/*  load the "SKETCHBOOK_*" variables of the (optionally dotenvx-encrypted) environment
    file, without overriding already set ones, and without any of the dotenvx extras  */
export const loadEnvFile = (): void => {
    const vars: Record<string, string> = {}
    dotenvxConfig({ path: ENV_FILE, processEnv: vars, ignore: [ "MISSING_ENV_FILE" ], strict: true, quiet: true,
        noArmor: true, noNative: true, no1Password: true, noBitwarden: true, noSpinner: true })
    for (const [ name, value ] of Object.entries(vars))
        if (name.startsWith("SKETCHBOOK_") && process.env[name] === undefined)
            process.env[name] = value
}

/*  inject the default options of the invoked command, taken from its environment
    variable, in front of its command line options (so the latter still override them)  */
export const injectEnvFlags = (program: Command, argv: string[]): string[] => {
    /*  determine the invoked command and the position of its first option  */
    let command           = program
    let pos               = 2
    const names: string[] = []
    for (; pos < argv.length; pos++) {
        const sub = command.commands.find((cmd) => cmd.name() === argv[pos])
        if (sub === undefined)
            break
        command = sub
        names.push(argv[pos])
    }
    const name  = flagsVar(names)
    const value = process.env[name]
    if (names.length === 0 || value === undefined)
        return argv

    /*  split the options like a shell, expanding environment variables  */
    const flags = shellParse(value, (key) => process.env[key] ?? "").map((token) => {
        if (typeof token !== "string")
            throw new Error(`${name}: unsupported shell construct ${JSON.stringify(token)}`)
        return token
    })

    /*  accept only (separately given) options of the command, as positional
        arguments or unknown options would be silently misinterpreted  */
    for (let i = 0; i < flags.length; i++) {
        const flag   = flags[i].startsWith("--") ? flags[i].replace(/=.*$/s, "") : flags[i]
        const option = command.options.find((opt) => opt.long === flag || opt.short === flag)
        if (option === undefined)
            throw new Error(`${name}: unknown option or positional argument "${flags[i]}"`)
        if (option.required && flag === flags[i] && i + 1 >= flags.length)
            throw new Error(`${name}: missing value of option "${flags[i]}"`)
        if ((option.required || (option.optional && !flags[i + 1]?.startsWith("-"))) && flag === flags[i])
            i++
    }
    return [ ...argv.slice(0, pos), ...flags, ...argv.slice(pos) ]
}

