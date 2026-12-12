/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs from "node:fs"

import chalk   from "chalk"

/*  the supported log levels (in ascending verbosity order) and their terminal styles  */
const levels = [
    { name: "error",   style: chalk.red.bold    },
    { name: "warning", style: chalk.yellow.bold },
    { name: "info",    style: chalk.blue        },
    { name: "debug",   style: chalk.grey        }
] as const

/*  name of a supported log level  */
export type LogLevel = typeof levels[number]["name"]

/*  check whether an arbitrary string is a valid log level  */
export const isLogLevel = (level: string): level is LogLevel =>
    levels.some((l) => l.name === level)

/*  render an error with its cause chain into a message
    (as e.g. I/O failures carry the underlying error only in the cause)  */
export const errorMessage = (err: unknown): string => {
    let msg = err instanceof Error ? err.message : String(err)
    for (let cause = err instanceof Error ? err.cause : undefined;
        cause instanceof Error;
        cause = cause.cause)
        msg += `: ${cause.message}`
    return msg
}

/*  render the current local time as "YYYY-MM-DD hh:mm:ss.mmm"  */
const timestamp = (): string => {
    const now = new Date()
    const pad = (n: number, width = 2): string => String(n).padStart(width, "0")
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
        `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`
}

/*  logger with level-based filtering, writing to stderr ("-") or a log file  */
export class Log {
    private stream: fs.WriteStream | null = null
    private logLevelIdx = 0

    /*  create the logger, with the initial level and file  */
    constructor (
        private _program:  string,
        private _logLevel: LogLevel,
        private _logFile:  string
    ) {
        this.logLevel(_logLevel)
        if (_logFile !== "-")
            this.stream = this.openStream(_logFile)
    }

    /*  open a log file stream for appending, reporting write errors on stderr  */
    private openStream (file: string): fs.WriteStream {
        const stream = fs.createWriteStream(file, { flags: "a", encoding: "utf8" })
        stream.on("error", (err) => {
            process.stderr.write(`${this._program}: ERROR: cannot write log file "${file}": ${err.message}\n`)
        })
        return stream
    }

    /*  get the current log level or set a new one  */
    logLevel (level?: LogLevel): LogLevel {
        if (level === undefined)
            return this._logLevel
        const idx = levels.findIndex((l) => l.name === level)
        if (idx === -1)
            throw new RangeError(`invalid log level "${level}" (expected one of: ${levels.map((l) => l.name).join(", ")})`)
        this._logLevel   = level
        this.logLevelIdx = idx
        return this._logLevel
    }

    /*  switch the log file ("-" for stderr), closing any previous log file stream  */
    logFile (file: string): void {
        if (file === this._logFile)
            return
        this._logFile = file
        if (this.stream !== null) {
            this.stream.end()
            this.stream = null
        }
        if (file !== "-")
            this.stream = this.openStream(file)
    }

    /*  render the tag of a log level, styled for a terminal if <styled>  */
    private tag (level: LogLevel, styled: boolean): string {
        const tag = `[${level.toUpperCase()}]`
        const def = levels.find((l) => l.name === level)
        return styled && def !== undefined ? def.style(tag) : tag
    }

    /*  write a message on a log level, if enabled by the current log level  */
    write (level: LogLevel, msg: string): void {
        const idx = levels.findIndex((l) => l.name === level)
        if (idx === -1 || idx > this.logLevelIdx)
            return
        const line = `${this._program}: [${timestamp()}]: ` +
            `${this.tag(level, this._logFile === "-" && process.stderr.isTTY)}: ${msg}\n`
        if (this._logFile === "-")
            process.stderr.write(line)
        else if (this.stream !== null)
            this.stream.write(line)
    }

    /*  close the log file stream, flushing all pending writes  */
    async close (): Promise<void> {
        if (this.stream === null)
            return
        const stream = this.stream
        this.stream  = null
        await new Promise<void>((resolve) => {
            stream.end(() => { resolve() })
        })
    }
}

/*  the shared logger of SketchBook (on stderr, which is the log file of a detached service)  */
export const log = new Log("sketchbook", "info", "-")

