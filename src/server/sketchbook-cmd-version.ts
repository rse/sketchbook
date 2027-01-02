/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import type { Command } from "commander"

import { writeStdout }  from "./sketchbook-util-cli.js"
import { log }          from "./sketchbook-util-log.js"
import { Version }      from "./sketchbook-util-version.js"

/*  the version command of SketchBook  */
export class SketchbookCmdVersion {
    /*  register the CLI command "version", printing the version of SketchBook (warning about a newer one)  */
    static register (command: Command): void {
        command
            .option("-c, --check", "check the NPM registry directly for a newer version", false)
            .option("--no-check", "use the cached result of the background check for a newer version")
            .action(async (opts: { check: boolean }) => {
                await writeStdout(`${await SketchbookCmdVersion.version(opts.check)}\n`)
            })
    }

    /*  determine the current version of SketchBook, warning about a newer one in the NPM
        registry (from the cached background check or, if requested, a direct check)  */
    static async version (direct = false): Promise<string> {
        const current = Version.current()
        const latest  = await Version.latest(direct)
        if (latest !== current)
            log.write("warning", `version: newer SketchBook version ${latest} available ` +
                "(update with \"sketchbook setup update\")")
        return current
    }
}

