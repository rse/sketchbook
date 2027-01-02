/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs                  from "node:fs"
import * as os                  from "node:os"
import * as path                from "node:path"
import { fileURLToPath }        from "node:url"

import type { Element }         from "@xmldom/xmldom"

import { STYLES, themeRamps,
    AGENT_EFFORTS, DEFAULT_EFFORT,
    AGENT_MODEL_SYNTAX,
    ATTACHMENT_TAG }            from "../common/sketchbook-common.js"
import type { AgentEffort,
    PieceTag }                  from "../common/sketchbook-common.js"
import { SketchBookError }      from "./sketchbook-api-store.js"
import { runAgent }             from "./sketchbook-util-agent.js"
import type { AgentTool,
    AgentImage }                from "./sketchbook-util-agent.js"
import { svgRoot, svgTree,
    attachmentSize, viewBox }   from "./sketchbook-util-import.js"
import type { ImportFormat,
    SvgNode }                   from "./sketchbook-util-import.js"
import { errorMessage }         from "./sketchbook-util-log.js"

/*  the maximum duration of a generation by the agent (in milliseconds)  */
const TIMEOUT = 15 * 60 * 1000

/*  the prompt of a generation, explaining the processing to the agent (for a generation with
    a source image as an attached file, with an inlined SVG source image, or without a source
    image, and with a style example as an attached file or an inlined SVG), where the page itself
    is attached as a compact PNG image (its SVG rendering is far larger), all textual inputs are
    inlined, and the result is the reply (sparing the agent all round-trips of reading and
    writing files)  */
const PROMPT = (source: { file: string } | { svg: string } | null,
    style: { label: string } & ({ file: string } | { svg: string }), theme: string, prompt: string, layout: string | null): string => [
    "You generate the new content of a page of a sketchbook as one standalone SVG image,",
    "step by step refining it from the hand-drawn input of the user.",
    "",
    "The inputs are:",
    ...(source !== null ? [
        "- " + ("file" in source ? `"${source.file}" (attached image)` : "<source-image> (below)") +
        ": the SOURCE image, the result of the previous generation step, to be refined.",
        "- \"delta.png\" (attached image): the current page, the DELTA specification:",
        "  the SOURCE image as previewed on the page, plus everything the user changed or drew",
        "  onto or around it. The preview may consist of individual pieces of the SOURCE image",
        "  (its drawn elements, grouped like in the SOURCE image), which the user may have moved,",
        "  resized, duplicated, or removed, individually or by their groups.",
        ...(layout !== null ? [
            "- <layout-changes> (below): the exact changes of these pieces and groups, numbered by their",
            "  path (like \"2.4.1\") of positions in document order among the drawn elements of the",
            "  SOURCE image, descending into its groups (skipping a sole group), with their boxes in",
            "  the user coordinates of its root element."
        ] : [])
    ] : [
        "- \"delta.png\" (attached image): the current page, a hand-drawn sketch of the",
        "  user, which is the specification of the image to generate (there is no SOURCE image yet)."
    ]),
    ("file" in style ? `- "${style.file}" (attached image)` : "- <style-example> (below)") +
    `: an example of the visual style "${style.label}" the result has`,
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
        "  of the content, including moved, resized, duplicated, or removed parts: take it over into",
        "  the result, and adjust everything depending on it (like connectors, alignment, and spacing)."
    ] : []),
    ...(layout !== null ? [
        "- Apply all <layout-changes> exactly: place each moved piece or group at its new box",
        "  (keeping its content), repeat a duplicated piece at each of its boxes, and leave out a",
        "  removed piece or group."
    ] : []),
    "- Wrap every logical unit (like a box together with its label, an icon with its caption, a",
    "  legend entry, a connector with its label, or a whole panel) into its own group \"<g>\",",
    "  nested along the composition, so the user can move each unit as a whole.",
    "- Produce a clean, high-fidelity SVG with \"viewBox\", \"width\", and \"height\", without any",
    "  scripts and without any external references (embed everything).",
    "- Read and write no files at all, and reply with the SVG document alone, from \"<svg\" to",
    "  \"</svg>\", without any other text before or after it and without any Markdown code fence.",
    "",
    ...("svg" in style ? [ `<style-example>\n${style.svg.trim()}\n</style-example>`, "" ] : []),
    `<theme>\n${theme}</theme>`,
    "",
    ...(source !== null && "svg" in source ? [ `<source-image>\n${source.svg.trim()}\n</source-image>`, "" ] : []),
    ...(layout !== null ? [ `<layout-changes>\n${layout}\n</layout-changes>`, "" ] : []),
    `<instruction>\n${prompt !== "" ? prompt : "(none: follow \"delta.png\" alone)"}\n</instruction>`,
    ""
].join("\n")

/*  render a theme as text: one line per color ramp, with its name and its colors
    (throwing on an invalid theme)  */
const themeText = (theme: string): string =>
    themeRamps(theme).map((ramp) => `- ${ramp.name}: ${ramp.colors.join(", ")}\n`).join("")

/*  the union of boxes  */
const union = (boxes: number[][]): number[] => {
    const x0 = Math.min(...boxes.map((b) => b[0]))
    const y0 = Math.min(...boxes.map((b) => b[1]))
    const x1 = Math.max(...boxes.map((b) => b[0] + b[2]))
    const y1 = Math.max(...boxes.map((b) => b[1] + b[3]))
    return [ x0, y0, x1 - x0, y1 - y0 ]
}

/*  index pieces by the nodes of the tree of an SVG, by descending along the path of each piece
    once: its own node (at its path) and the inner ones (the groups above its path)  */
const indexPieces = <P extends { index: number[] }>(tree: SvgNode[],
    pieces: P[]): { owns: Map<SvgNode, P[]>, inners: Map<SvgNode, P[]> } => {
    const owns   = new Map<SvgNode, P[]>()
    const inners = new Map<SvgNode, P[]>()
    for (const p of pieces) {
        let nodes: SvgNode[] | null = tree
        for (let k = 0; nodes !== null && k < p.index.length; k++) {
            const i = p.index[k]
            if (!Number.isInteger(i) || i < 0 || i >= nodes.length)
                break
            const node: SvgNode = nodes[i]
            const map           = k < p.index.length - 1 ? inners : owns
            const list          = map.get(node)
            if (list !== undefined)
                list.push(p)
            else
                map.set(node, [ p ])
            nodes = node.children
        }
    }
    return { owns, inners }
}

/*  describe the layout changes of the pieces of the cut preview of an SVG source image on a page
    (moved or resized, duplicated, or removed, also by groups), relative to their original boxes
    and to the background piece or else the frame (as the preview as a whole may have been moved),
    in the user coordinates of the root of the SVG, one change per line (or null without any pieces
    or changes)  */
const layoutChanges = (svg: string, scene: string): string | null => {
    type Elem = { type?: string, isDeleted?: boolean, x: number, y: number, width: number, height: number, customData?: Partial<PieceTag> }
    let elements: Elem[]
    let root: Element
    let tree: SvgNode[]
    try {
        elements = (JSON.parse(scene) as { elements?: Elem[] }).elements ?? []
        root     = svgRoot(svg)
        tree     = svgTree(root)
    }
    catch (_err: unknown) {
        return null
    }
    const pieces = elements.flatMap((el) => {
        const tag   = el.customData
        const index = typeof tag?.index === "number" ? [ tag.index ] : tag?.index
        return !el.isDeleted && tag?.sketchbook === ATTACHMENT_TAG.sketchbook && Array.isArray(index)
            && Array.isArray(tag.box) && Array.isArray(tag.origin) ? [ { el, tag: tag as PieceTag, index, key: index.join(".") } ] : []
    })
    if (pieces.length === 0)
        return null

    /*  the box of a piece on the page, relative to the original position of the preview,
        shifted back by the movement of the background piece (if any), or else of the frame of
        the preview (originally at the position of the preview)  */
    type Piece = typeof pieces[number]
    const at         = (p: Piece): number[] => [ p.el.x - p.tag.origin[0], p.el.y - p.tag.origin[1], p.el.width, p.el.height ]
    const background = pieces.find((p) => p.tag.piece === "background")
    const frame      = elements.find((el) => !el.isDeleted && el.type === "frame"
        && el.customData?.sketchbook === ATTACHMENT_TAG.sketchbook)
    const shift      = background !== undefined ? at(background).slice(0, 2).map((v, k) => v - background.tag.box[k]) :
        frame !== undefined ? [ frame.x - pieces[0].tag.origin[0], frame.y - pieces[0].tag.origin[1] ] : [ 0, 0 ]
    const box        = (p: Piece): number[] => at(p).map((v, k) => k < 2 ? v - shift[k] : v)

    /*  map a box from the rendering at the size of the preview into the user coordinates of
        the root (by its view box, uniformly scaled and centered)  */
    const [ w, h ]    = attachmentSize(Buffer.from(svg), "svg")
    const vb          = viewBox(root)
    let [ s, tx, ty ] = [ 1, 0, 0 ]
    if (vb !== null) {
        s  = Math.min(w / vb[2], h / vb[3])
        tx = (w - vb[2] * s) / 2 - vb[0] * s
        ty = (h - vb[3] * s) / 2 - vb[1] * s
    }
    const r   = (n: number): number => Math.round(n * 10) / 10
    const fmt = (b: number[]): string =>
        `(x ${r((b[0] - tx) / s)}, y ${r((b[1] - ty) / s)}, width ${r(b[2] / s)}, height ${r(b[3] / s)})`

    /*  index the pieces by the nodes of the tree  */
    const { owns, inners } = indexPieces(tree, pieces)

    /*  compare the pieces with their original boxes, identifying each by its element in the
        tree of the pieces: a node without any pieces is removed, an own piece of a node (one not
        cut further, also by an earlier version) is moved, resized, or duplicated, and a group
        whose pieces all moved by the same offset (at their sizes) is moved as a whole, where
        inside of it only removals remain to describe  */
    const lines: string[] = []
    const describe = (node: SvgNode, moved: boolean): void => {
        const el    = node.el
        const id    = el.getAttribute("id")
        const name  = (): string => {
            const text = (el.textContent ?? "").replace(/\s+/g, " ").trim()
            return `piece ${node.path.map((n) => n + 1).join(".")}, <${el.localName ?? ""}${id ? ` id="${id}"` : ""}>` +
                (text !== "" ? ` with text "${text.length > 40 ? `${text.slice(0, 40)}...` : text}"` : "")
        }
        const own   = owns.get(node)   ?? []
        const inner = inners.get(node) ?? []
        if (own.length === 0 && inner.length === 0)
            lines.push(`- ${name()}: removed`)
        else if (own.length > 0) {
            const from  = own[0].tag.box
            const boxes = own.map(box)
            if (!moved && (boxes.length > 1 || boxes[0].some((v, k) => Math.abs(v - from[k]) > 1)))
                lines.push(`- ${name()}: ${boxes.length > 1 ? "duplicated and " : ""}moved from ${fmt(from)} ` +
                    `to ${boxes.map(fmt).join(" and ")}`)
        }
        else if (node.children !== null) {
            if (!moved) {
                const deltas  = inner.map((p) => box(p).map((v, k) => v - p.tag.box[k]))
                const uniform = new Set(inner.map((p) => p.key)).size === inner.length
                    && deltas.every((d) => Math.abs(d[2]) <= 1 && Math.abs(d[3]) <= 1
                        && Math.abs(d[0] - deltas[0][0]) <= 1 && Math.abs(d[1] - deltas[0][1]) <= 1)
                if (uniform && (Math.abs(deltas[0][0]) > 1 || Math.abs(deltas[0][1]) > 1)) {
                    lines.push(`- ${name()}: moved as a whole from ${fmt(union(inner.map((p) => p.tag.box)))} ` +
                        `to ${fmt(union(inner.map(box)))}`)
                    moved = true
                }
            }
            for (const child of node.children)
                describe(child, moved)
        }
    }
    for (const node of tree)
        describe(node, false)
    return lines.length > 0 ? lines.join("\n") : null
}

/*  generate a new page content as an SVG by an agent tool (with a model, else its default, and
    an effort, else the default effort, where "auto" is the default of the tool), from the
    source image (null for the first generation), the example image of a style (a built-in one by
    its id, or an own one), a theme, the current page (as the delta specification, in its PNG
    rendering, plus the layout changes of the pieces of an SVG source image from its scene), and
    the prompt of the user, inside a temporary directory  */
export const generateSvg = async (agent: { tool: AgentTool, model?: string, effort?: string }, inputs: {
    source: { data: Buffer, format: ImportFormat } | null
    style:  string | { label: string, data: Buffer, format: ImportFormat }
    theme:  string
    delta:  Buffer
    scene:  string
    prompt: string
}, signal?: AbortSignal): Promise<string> => {
    /*  determine the inputs, rejecting an invalid model or effort, an unknown style, an invalid
        own style image, or an invalid theme  */
    if (agent.model !== undefined && !AGENT_MODEL_SYNTAX.test(agent.model))
        throw new SketchBookError("invalid", `invalid model "${agent.model}"`)
    const effort = agent.effort ?? DEFAULT_EFFORT
    if (effort !== "auto" && !(AGENT_EFFORTS as readonly string[]).includes(effort))
        throw new SketchBookError("invalid", `invalid effort "${effort}"`)
    const style = typeof inputs.style !== "string" ? inputs.style : STYLES.find((s) => s.id === inputs.style)
    if (style === undefined)
        throw new SketchBookError("invalid", `unknown style "${inputs.style as string}"`)
    if ("data" in style)
        attachmentSize(style.data, style.format)
    let theme: string
    try {
        theme = themeText(inputs.theme)
    }
    catch (err: unknown) {
        throw new SketchBookError("invalid", `invalid theme: ${errorMessage(err)}`)
    }
    const example = "data" in style ? style : { label: style.label, format: "svg" as const,
        data: await fs.promises.readFile(fileURLToPath(new URL(`../client/sketchbook-style-${style.id}.svg`, import.meta.url))) }

    /*  run the agent on the attached images (the PNG images only, also stored as files),
        and take the SVG document out of its reply  */
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "sketchbook-generate-"))
    try {
        const images: AgentImage[] = [ { file: "delta.png", data: inputs.delta } ]
        if (example.format === "png")
            images.unshift({ file: "style.png", data: example.data })
        let source: { file: string } | { svg: string } | null = null
        if (inputs.source?.format === "png") {
            images.unshift({ file: "source.png", data: inputs.source.data })
            source = { file: "source.png" }
        }
        else if (inputs.source?.format === "svg")
            source = { svg: inputs.source.data.toString("utf8") }
        for (const image of images)
            await fs.promises.writeFile(path.join(dir, image.file), image.data)
        const layout = source !== null && "svg" in source ? layoutChanges(source.svg, inputs.scene) : null
        const prompt = PROMPT(source, example.format === "png" ? { label: example.label, file: "style.png" } :
            { label: example.label, svg: example.data.toString("utf8") }, theme, inputs.prompt.trim(), layout)
        const reply  = await runAgent({ ...agent, effort: effort !== "auto" ? effort as AgentEffort : undefined },
            prompt, dir, images, TIMEOUT, signal).catch((err: unknown) => {
            throw new SketchBookError("failed", errorMessage(err))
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

