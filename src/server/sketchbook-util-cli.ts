/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { InvalidArgumentError, Option } from "commander"

import { TUNNEL_SERVER }                from "./sketchbook-util-pipenet.js"

/*  create a parser of an integer option value within a range  */
export const parseInteger = (min: number, max: number) => (value: string): number => {
    const n = Number(value)
    if (!/^\d+$/.test(value) || n < min || n > max)
        throw new InvalidArgumentError(`expected an integer in range ${min}..${max}`)
    return n
}

/*  parse a service option value: "local" or an HTTP(S) base URL  */
export const parseService = (value: string): string => {
    if (value !== "local" && !/^https?:$/.test(URL.parse(value)?.protocol ?? ""))
        throw new InvalidArgumentError("expected \"local\" or \"http[s]://<server>[:<port>][/<path>]\"")
    return value
}

/*  collect the values of a repeatable option  */
export const collect = (value: string, previous: string[] = []): string[] => [ ...previous, value ]

/*  collect the HTTP headers "<name>: <value>" of a repeatable option, where a value may carry
    several ones on separate lines (as the environment variable of the option does)  */
export const collectHeaders = (value: string, previous: string[] = []): string[] => {
    const headers = value.split(/\r?\n/).filter((line) => line.trim() !== "")
    for (const header of headers)
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+:/.test(header))
            throw new InvalidArgumentError("expected \"<name>: <value>\"")
    return [ ...previous, ...headers ]
}

/*  collect the origins "http[s]://<host>[:<port>]" (with the CSP wildcards "*" resp. "*.<domain>" as
    host and "*" as port), "http[s]:", or "*" of a repeatable option, where a value may carry several
    ones separated by whitespace or commas (as the environment variable of the option does)  */
export const collectOrigins = (value: string, previous: string[] = []): string[] => {
    const origins = value.split(/[\s,]+/).filter((origin) => origin !== "")
    for (const origin of origins)
        if (!/^(?:\*|https?:|https?:\/\/(?:\*|(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::(?:\d{1,5}|\*))?)$/.test(origin))
            throw new InvalidArgumentError("expected \"http[s]://<host>[:<port>]\", \"http[s]:\", or \"*\"")
    return [ ...previous, ...origins ]
}

/*  create a token option, falling back to the environment variable "SKETCHBOOK_TOKEN",
    which keeps the token out of the process list  */
export const tokenOption = (description: string): Option =>
    new Option("-k, --token <token>", description).env("SKETCHBOOK_TOKEN")

/*  create the option of the directory of the shelf "project" of a command (for a local service only),
    which pins it instead of deriving it from the working directory  */
export const projectDirOption = (): Option =>
    new Option("--project-dir <dir>", "directory of the shelf \"project\" " +
        "(default: \"<git-root>/.sketchbook/\" of the working directory)")

/*  the environment variable of the tunnel, and the options enabling and disabling the tunnel, falling
    back to this variable, where just an explicitly enabling value enables it (as Commander itself
    would enable a switch on any value, even on "false")  */
export const TUNNEL_ENV = "SKETCHBOOK_TUNNEL"
export const tunnelOption = (description: string): Option =>
    new Option("-T, --tunnel", `${description} (env: ${TUNNEL_ENV}=true)`)
        .default(/^(?:1|true|yes|on)$/i.test(process.env[TUNNEL_ENV]?.trim() ?? ""))
export const noTunnelOption = (description: string): Option =>
    new Option("--no-tunnel", `${description} (env: ${TUNNEL_ENV}=false)`)

/*  create a tunnel server option, falling back to the environment variable "SKETCHBOOK_TUNNEL_SERVER"  */
export const tunnelServerOption = (description: string): Option =>
    new Option("-S, --tunnel-server <server>", description).env("SKETCHBOOK_TUNNEL_SERVER")
        .default(TUNNEL_SERVER)

/*  create a tunnel name option, falling back to the environment variable "SKETCHBOOK_TUNNEL_NAME"  */
export const tunnelNameOption = (description: string): Option =>
    new Option("-N, --tunnel-name <name>", description).env("SKETCHBOOK_TUNNEL_NAME")

/*  create a tunnel header option, falling back to the environment variable
    "SKETCHBOOK_TUNNEL_HEADER" (with one header per line), which keeps secrets
    like the credentials of a tunnel server out of the process list  */
export const tunnelHeaderOption = (description: string): Option =>
    new Option("-H, --tunnel-header <header>", description).env("SKETCHBOOK_TUNNEL_HEADER")
        .argParser(collectHeaders)

/*  create a frame ancestor option, falling back to the environment variable
    "SKETCHBOOK_FRAME_ANCESTORS" (with the origins separated by whitespace or commas)  */
export const frameAncestorOption = (description: string): Option =>
    new Option("--frame-ancestor <origin>", description).env("SKETCHBOOK_FRAME_ANCESTORS")
        .argParser(collectOrigins)

/*  create a tunnel token option, falling back to the environment variable
    "SKETCHBOOK_TUNNEL_TOKEN" (as the one of "sketchbook tunnel" requiring it)  */
export const tunnelTokenOption = (description: string): Option =>
    new Option("--tunnel-token <token>", description).env("SKETCHBOOK_TUNNEL_TOKEN")

/*  the HTTP headers of the tunnel registration: the given ones, plus the
    tunnel token as bearer token (replacing a given "Authorization" header, in any case)  */
export const tunnelHeaders = (opts: { tunnelHeader?: string[], tunnelToken?: string }): string[] =>
    [ ...(opts.tunnelHeader ?? []).filter((header) => !opts.tunnelToken || !/^\s*authorization\s*:/i.test(header)),
        ...(opts.tunnelToken ? [ `Authorization: Bearer ${opts.tunnelToken}` ] : []) ]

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

/*  write to stdout or stderr, awaiting the flush  */
export const writeStdout = (data: Buffer | string): Promise<void> => writeStream(process.stdout, data)
export const writeStderr = (data: Buffer | string): Promise<void> => writeStream(process.stderr, data)

