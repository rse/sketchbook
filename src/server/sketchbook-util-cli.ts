/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { InvalidArgumentError, Option } from "commander"

/*  create a parser of an integer option value within a range  */
export const parseInteger = (min: number, max: number) => (value: string): number => {
    const n = Number(value)
    if (!/^\d+$/.test(value) || n < min || n > max)
        throw new InvalidArgumentError(`expected an integer in range ${min}..${max}`)
    return n
}

/*  parse a service option value: "local" or an HTTP(S) base URL  */
export const parseService = (value: string): string => {
    if (value !== "local" && !(URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)))
        throw new InvalidArgumentError("expected \"local\" or \"http[s]://<server>[:<port>][/<path>]\"")
    return value
}

/*  collect the values of a repeatable option  */
export const collect = (value: string, previous: string[] = []): string[] => [ ...previous, value ]

/*  create a token option, falling back to the environment variable "SKETCHBOOK_TOKEN",
    which keeps the token out of the process list  */
export const tokenOption = (description: string): Option =>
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

/*  write to stdout or stderr, awaiting the flush  */
export const writeStdout = (data: Buffer | string): Promise<void> => writeStream(process.stdout, data)
export const writeStderr = (data: Buffer | string): Promise<void> => writeStream(process.stderr, data)

