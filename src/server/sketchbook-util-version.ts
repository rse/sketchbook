/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs        from "node:fs"

import updateNotifier from "update-notifier"
import semver         from "semver"

/*  our own package manifest, which resides two directories above
    the compiled sources (in both "src/server/" and "dst/server/")  */
const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as
    { name: string, version: string }

/*  determination of the current and the available SketchBook versions  */
export class Version {
    /*  return the current SketchBook version  */
    static current (): string {
        return pkg.version
    }

    /*  return the latest SketchBook version known from the NPM registry
        (cached background check or, if requested, immediate direct check,
        both falling back to the current version)  */
    static async latest (direct = false): Promise<string> {
        const notifier = updateNotifier({
            pkg,
            updateCheckInterval: 1000 * 60 * 60
        })

        /*  optionally query the NPM registry directly, where only
            a successful query supersedes the cached update information  */
        let update = notifier.update
        if (direct) {
            const info = await Promise.resolve(notifier.fetchInfo()).catch(() => undefined)
            if (info !== undefined)
                update = info
        }

        /*  re-persist the update information, as update-notifier consumes it on read,
            but only while it still denotes a newer version (it is never cleared otherwise)  */
        const latest = update?.latest
        if (latest === undefined || !semver.valid(latest) || !semver.gt(latest, Version.current()))
            return Version.current()
        notifier.config?.set("update", update)
        return latest
    }
}

