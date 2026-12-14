/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                  from "node:fs"
import * as os                  from "node:os"
import * as path                from "node:path"
import { fileURLToPath }        from "node:url"

import { STYLES, themeRamps,
    AGENT_EFFORTS, DEFAULT_EFFORT,
    AGENT_MODEL_SYNTAX }        from "../common/sketchbook-common.js"
import type { AgentEffort }     from "../common/sketchbook-common.js"
import { SketchBookError }      from "./sketchbook-api-store.js"
import { runAgent }             from "./sketchbook-util-agent.js"
import type { AgentTool,
    AgentImage }                from "./sketchbook-util-agent.js"
import type { ImportFormat }    from "./sketchbook-util-import.js"

/*  the maximum duration of a generation by the agent (in milliseconds)  */
const TIMEOUT = 15 * 60 * 1000

/*  the prompt of a generation, explaining the processing to the agent (for a generation with
    a source image as an attached file, with an inlined SVG source image, or without a source
    image), where the page itself is attached as a compact PNG image (its SVG rendering is far
    larger), all textual inputs are inlined, and the result is the reply (sparing the agent all
    round-trips of reading and writing files)  */
const PROMPT = (source: { file: string } | { svg: string } | null,
    style: { label: string, svg: string }, theme: string, prompt: string): string => [
    "You generate the new content of a page of a sketchbook as one standalone SVG image,",
    "step by step refining it from the hand-drawn input of the user.",
    "",
    "The inputs are:",
    ...(source !== null ? [
        "- " + ("file" in source ? `"${source.file}" (attached image)` : "<source-image> (below)") +
        ": the SOURCE image, the result of the previous generation step, to be refined.",
        "- \"delta.png\" (attached image): the current page, the DELTA specification:",
        "  the SOURCE image as previewed on the page, plus everything the user changed or drew",
        "  onto or around it."
    ] : [
        "- \"delta.png\" (attached image): the current page, a hand-drawn sketch of the",
        "  user, which is the specification of the image to generate (there is no SOURCE image yet)."
    ]),
    `- <style-example> (below): an example of the visual style "${style.label}" the result has`,
    "  to follow (take over its visual style only, never its content).",
    "- <theme> (below): the color theme, as named color ramps (from dark to light), whose colors",
    "  (plus white and black) are the only colors the result may use.",
    "",
    "Rules:",
    "- Everything drawn in pure red (#ff0000) in \"delta.png\" is an overlay of refinement",
    "  instructions (marks, arrows, cross-outs, annotations) and never part of the result:",
    "  apply these instructions, and leave the overlay itself out of the result.",
    ...(source !== null ? [
        "- Everything else in \"delta.png\" which differs from the SOURCE image is an intended change",
        "  of the content: take it over into the result."
    ] : []),
    "- Produce a clean, high-fidelity SVG with \"viewBox\", \"width\", and \"height\", without any",
    "  scripts and without any external references (embed everything).",
    "- Read and write no files at all, and reply with the SVG document alone, from \"<svg\" to",
    "  \"</svg>\", without any other text before or after it and without any Markdown code fence.",
    "",
    `<style-example>\n${style.svg.trim()}\n</style-example>`,
    "",
    `<theme>\n${theme}</theme>`,
    "",
    ...(source !== null && "svg" in source ? [ `<source-image>\n${source.svg.trim()}\n</source-image>`, "" ] : []),
    `<instruction>\n${prompt !== "" ? prompt : "(none: follow \"delta.png\" alone)"}\n</instruction>`,
    ""
].join("\n")

/*  render a theme as text: one line per color ramp, with its name and its colors
    (throwing on an invalid theme)  */
const themeText = (theme: string): string =>
    themeRamps(theme).map((ramp) => `- ${ramp.name}: ${ramp.colors.join(", ")}\n`).join("")

/*  generate a new page content as an SVG by an agent tool (with a model, else its default, and
    an effort, else the default effort, where "auto" is the default of the tool), from the
    source image (null for the first generation), the example image of a style, a theme, the
    current page (as the delta specification, in its PNG rendering), and the prompt of the
    user, inside a temporary directory  */
export const generateSvg = async (agent: { tool: AgentTool, model?: string, effort?: string }, inputs: {
    source: { data: Buffer, format: ImportFormat } | null
    style:  string
    theme:  string
    delta:  Buffer
    prompt: string
}, signal?: AbortSignal): Promise<string> => {
    /*  determine the inputs, rejecting an invalid model or effort, an unknown style, or an invalid theme  */
    if (agent.model !== undefined && !AGENT_MODEL_SYNTAX.test(agent.model))
        throw new SketchBookError("invalid", `invalid model "${agent.model}"`)
    const effort = agent.effort ?? DEFAULT_EFFORT
    if (effort !== "auto" && !(AGENT_EFFORTS as readonly string[]).includes(effort))
        throw new SketchBookError("invalid", `invalid effort "${effort}"`)
    const style = STYLES.find((s) => s.id === inputs.style)
    if (style === undefined)
        throw new SketchBookError("invalid", `unknown style "${inputs.style}"`)
    let theme: string
    try {
        theme = themeText(inputs.theme)
    }
    catch (err: unknown) {
        throw new SketchBookError("invalid", `invalid theme: ${err instanceof Error ? err.message : String(err)}`)
    }
    const example = await fs.promises.readFile(fileURLToPath(new URL(`../client/sketchbook-style-${style.id}.svg`, import.meta.url)), "utf8")

    /*  run the agent on the attached images (the PNG images only, also stored as files),
        and take the SVG document out of its reply  */
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "sketchbook-generate-"))
    try {
        const images: AgentImage[] = [ { file: "delta.png", data: inputs.delta } ]
        let source: { file: string } | { svg: string } | null = null
        if (inputs.source?.format === "png") {
            images.unshift({ file: "source.png", data: inputs.source.data })
            source = { file: "source.png" }
        }
        else if (inputs.source?.format === "svg")
            source = { svg: inputs.source.data.toString("utf8") }
        for (const image of images)
            await fs.promises.writeFile(path.join(dir, image.file), image.data)
        const prompt = PROMPT(source, { label: style.label, svg: example }, theme, inputs.prompt.trim())
        const reply = await runAgent({ ...agent, effort: effort !== "auto" ? effort as AgentEffort : undefined },
            prompt, dir, images, TIMEOUT, signal).catch((err: unknown) => {
            throw new SketchBookError("failed", err instanceof Error ? err.message : String(err))
        })
        const result = /<svg[\s>][\s\S]*<\/svg>/.exec(reply)
        if (result === null)
            throw new SketchBookError("failed", "agent produced no valid SVG")
        return result[0]
    }
    finally {
        await fs.promises.rm(dir, { recursive: true, force: true })
    }
}

