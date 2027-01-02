#!/usr/bin/env node
/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { Command, CommanderError }     from "commander"

import { SketchbookCmdMcp }            from "./sketchbook-cmd-mcp.js"
import { SketchbookCmdOpen }           from "./sketchbook-cmd-open.js"
import { SketchbookCmdCreate }         from "./sketchbook-cmd-create.js"
import { SketchbookCmdInfo }           from "./sketchbook-cmd-info.js"
import { SketchbookCmdExport }         from "./sketchbook-cmd-export.js"
import { SketchbookCmdImport }         from "./sketchbook-cmd-import.js"
import { SketchbookCmdRemove }         from "./sketchbook-cmd-remove.js"
import { SketchbookCmdAwait }          from "./sketchbook-cmd-await.js"
import { SketchbookCmdShare }          from "./sketchbook-cmd-share.js"
import { SketchbookCmdAccess }         from "./sketchbook-cmd-access.js"
import { SketchbookCmdService }        from "./sketchbook-cmd-service.js"
import { SketchbookCmdSetup }          from "./sketchbook-cmd-setup.js"
import { SketchbookCmdTunnel }         from "./sketchbook-cmd-tunnel.js"
import { SketchbookCmdVersion }        from "./sketchbook-cmd-version.js"
import { writeStdout, writeStderr }    from "./sketchbook-util-cli.js"
import { loadEnvFile, injectEnvFlags,
    flagsVar, ENV_FILE }               from "./sketchbook-util-env.js"
import { log, errorMessage }           from "./sketchbook-util-log.js"
import { Version }                     from "./sketchbook-util-version.js"

/*  the help, version, and usage-error output Commander produces, which
    is collected instead of written directly, as Commander writes it
    synchronously and then terminates the process, truncating a piped
    stream; the settings are established before the sub-commands are
    created, so they are inherited by all of them  */
let commanderOut = ""
let commanderErr = ""

/*  set up the command line program, whose options precede any sub-command  */
const program = new Command()
program.name("sketchbook")
    .description("Easy Sketching Your Concepts")
    .version(Version.current())
    .configureOutput({
        writeOut: (str: string) => { commanderOut += str },
        writeErr: (str: string) => { commanderErr += str }
    })
    .exitOverride()
    .enablePositionalOptions()

/*  run the command line program  */
try {
    /*  load the environment file before the registration of the commands,
        as they take their option defaults from the environment  */
    loadEnvFile()

    /*  register the top-level commands, where each command module
        registers the arguments, options, actions, and sub-commands of its command  */
    SketchbookCmdOpen.register(program.command("open")
        .description("open a book in the rich client"))
    SketchbookCmdCreate.register(program.command("create")
        .description("create a book with its first empty page, or an empty page"))
    SketchbookCmdInfo.register(program.command("info")
        .description("determine whether a book or page exists, and its information"))
    SketchbookCmdExport.register(program.command("export")
        .description("export a page as PNG, SVG, or PDF, or all pages of a book as one PDF"))
    SketchbookCmdImport.register(program.command("import")
        .description("import an SVG or PNG file into a page, replacing its content"))
    SketchbookCmdRemove.register(program.command("remove")
        .description("remove a page, or an entire book with all its pages"))
    SketchbookCmdShare.register(program.command("share")
        .description("share a book (read-only or read-write), list its shares, or revoke a share"))
    SketchbookCmdAccess.register(program.command("access")
        .description("report the access URLs of the service (dashboard, MCP, and of a book its editor and shares)"))
    SketchbookCmdAwait.register(program.command("await")
        .description("await a change of a page or book, followed by a delay without further changes"))
    SketchbookCmdMcp.register(program.command("mcp")
        .description("serve the SketchBook commands as MCP tools over stdio (via the service)"))
    SketchbookCmdService.register(program.command("service")
        .description("manage the SketchBook backing service"))
    SketchbookCmdTunnel.register(program.command("tunnel")
        .description("serve a pipenet tunnel server, which requires a token on the tunnel registration"))
    SketchbookCmdSetup.register(program.command("setup")
        .description("install, update, or uninstall the SketchBook CLI and plugin"))
    SketchbookCmdVersion.register(program.command("version")
        .description("print the version of SketchBook"))

    /*  document the environment file and the environment variables with
        the default options of the commands (the ones without sub-commands)  */
    program.addHelpText("after", `\nEnvironment file: ${ENV_FILE} (variables "SKETCHBOOK_*" only)\n`)
    const document = (command: Command, names: string[]): void => {
        if (command.commands.length === 0)
            command.addHelpText("after", `\nDefault options: environment variable "${flagsVar(names)}"\n`)
        for (const sub of command.commands)
            document(sub, [ ...names, sub.name() ])
    }
    for (const sub of program.commands)
        document(sub, [ sub.name() ])

    /*  parse the command line, with the default options of the invoked command  */
    await program.parseAsync(injectEnvFlags(program, process.argv))
}
catch (err: unknown) {
    /*  Commander requested the termination (help, version, or a usage
        error), so flush its own already rendered output and adopt its
        exit code instead of reporting the control-flow error  */
    if (err instanceof CommanderError) {
        await writeStdout(commanderOut)
        await writeStderr(commanderErr)
        process.exit(err.exitCode)
    }

    /*  report the error, including its cause chain  */
    log.write("error", errorMessage(err))
    await log.close()
    process.exit(1)
}

