/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as zlib                      from "node:zlib"
import PDFDocument                    from "pdfkit"
import SVGtoPDF                       from "svg-to-pdfkit"
import decompress                     from "woff2-encoder/decompress"
import * as fontkit                   from "fontkit"
import { XMLSerializer }              from "@xmldom/xmldom"
import type { Element, Node, Text }   from "@xmldom/xmldom"

import { BLANK_SVG }                  from "../common/sketchbook-common.js"
import { log, errorMessage }          from "./sketchbook-util-log.js"
import { svgRoot }                    from "./sketchbook-util-import.js"
import { PNG_SIGNATURE }              from "./sketchbook-api-store.js"

/*  the size of an SVG pixel in PDF points  */
const PX = 72 / 96

/*  the maximum size of a PNG image (8192 x 8192 pixels of RGBA, like the maximum PNG rendering),
    guarding against the excessive memory and blocking of the synchronous decoding of PDFKit,
    which allocates per pixel, even for images of less than a byte per pixel  */
const MAX_PNG = 8192 * 8192

/*  check a PNG image before its decoding by PDFKit: its (last, like for PDFKit) "IHDR" chunk is
    within the maximum size, and its "IDAT" chunks inflate to at most its decoded size plus a
    filter and a padding byte per row of up to 7 interlace passes (no decompression bomb)  */
const pngSafe = (png: Buffer): boolean => {
    try {
        if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
            throw new Error("invalid PNG signature")
        const idat: Buffer[] = []
        let width  = 0
        let height = 0
        let bits   = 0
        let pos    = PNG_SIGNATURE.length
        let type   = ""
        while (type !== "IEND") {
            const size = png.readUInt32BE(pos)
            type = png.toString("latin1", pos + 4, pos + 8)
            if (pos + 12 + size > png.length)
                throw new Error("truncated PNG chunk")
            if (type === "IHDR") {
                width  = png.readUInt32BE(pos + 8)
                height = png.readUInt32BE(pos + 12)
                bits   = png[pos + 16] * ([ 1, 0, 3, 1, 2, 0, 4 ][png[pos + 17]] ?? 0)
            }
            else if (type === "IDAT")
                idat.push(png.subarray(pos + 8, pos + 8 + size))
            pos += 12 + size
        }
        const bytes = height * Math.ceil(width * bits / 8)
        if (!(bytes > 0 && bytes <= MAX_PNG * 4 && width * height <= MAX_PNG))
            throw new Error(`invalid or excessive PNG size ${width}x${height}`)
        zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: bytes + 4 * height + 14 })
        return true
    }
    catch (err: unknown) {
        log.write("warning", `pdf: skipping PNG image: ${errorMessage(err)}`)
        return false
    }
}

/*  the fonts inlined by Excalidraw into its SVG renderings (as data URLs in "@font-face" rules),
    with disjoint quantifiers stopping at the next rule, to match in linear time (no ReDoS)  */
const FONT_FACE = /@font-face\s*\{\s*font-family:([^;{}]+);\s*src:\s*url\(\s*["']?data:([\w/+.-]*);base64,([\w+/=\s-]+)["']?\)/g

/*  the dimensions of an SVG document, from its "width" and "height" (or else its "viewBox")  */
const svgSize = (svg: string): { width: number, height: number } => {
    const tag     = svg.match(/<svg\b[^>]*>/)?.[0] ?? ""
    const attr    = (name: string): number => Number(tag.match(new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`))?.[1] ?? NaN)
    const viewBox = tag.match(/\sviewBox="[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)"/)
    const width   = attr("width")  || Number(viewBox?.[1] ?? 1)
    const height  = attr("height") || Number(viewBox?.[2] ?? 1)
    return { width, height }
}

/*  a page of a PDF document: its size (in SVG pixels) and the drawing of its content  */
interface PdfPage {
    width:  number
    height: number
    draw:   (doc: PDFKit.PDFDocument) => void
}

/*  the image reference of an SVG image passed to PDFKit: only a data URL, as PDFKit reads any
    other one as a local file (where an empty data URL fails as an unknown image format), and
    without a PNG image (by content, like for PDFKit) failing its check, re-encoded from the
    decoded content, so PDFKit decodes exactly the checked content  */
const imageLink = (href: string): string => {
    const data  = /^data:.+?;base64,(.*)$/.exec(href.replace(/\s+/g, ""))?.[1]
    const image = Buffer.from(data ?? "", "base64")
    const png   = image.subarray(0, 4).equals(PNG_SIGNATURE.subarray(0, 4))
    return data !== undefined && (!png || pngSafe(image)) ?
        `data:image;base64,${image.toString("base64")}` : "data:image/none;base64,"
}

/*  the names of a list of font families  */
const familyNames = (list: string): string[] =>
    list.split(",").map((name) => name.trim().replace(/^["']|["']$/g, ""))

/*  the PDF page of an SVG rendering, embedding the fonts inlined by Excalidraw (registered per
    page, as each rendering carries its own font subsets, and as WOFF2 fonts decompressed first,
    as the font subsetting of PDFKit corrupts their glyphs), falling back to "Helvetica"  */
const svgPage = async (svg: string, n: number): Promise<PdfPage> => {
    const faces    = new Map<string, Buffer>()
    const families = new Map<string, { face: string, font: fontkit.Font | fontkit.FontCollection }[]>()
    for (const [ , name, type, data ] of svg.matchAll(FONT_FACE)) {
        const family = familyNames(name)[0]
        let font = Buffer.from(data, "base64")
        let parsed: fontkit.Font | fontkit.FontCollection
        try {
            if (type.includes("woff2"))
                font = Buffer.from(await decompress(font))
            parsed = fontkit.create(font)
        }
        catch (err: unknown) {
            log.write("warning", `pdf: skipping font "${family}": ${errorMessage(err)}`)
            continue
        }
        const face = `face-${n}-${faces.size}`
        faces.set(face, font)
        families.set(family, [ ...(families.get(family) ?? []), { face, font: parsed } ])
    }

    /*  split each text into runs of the first face of its families having the glyph of a
        character, as Excalidraw inlines a family as several faces (one subset per unicode range
        used), but a text is drawn with a single face only  */
    if (faces.size > 0) {
        const root          = svgRoot(svg)
        const texts: Text[] = []
        const all           = root.getElementsByTagName("*")
        for (let i = 0; i < all.length; i++) {
            const el = all.item(i)
            if (el !== null && [ "text", "tspan", "textPath" ].includes(el.localName ?? ""))
                for (let j = 0; j < el.childNodes.length; j++) {
                    const child = el.childNodes.item(j)
                    if (child !== null && child.nodeType === child.TEXT_NODE)
                        texts.push(child as Text)
                }
        }
        for (const text of texts) {
            let family = ""
            for (let node: Node | null = text.parentNode; node !== null && family === ""; node = node.parentNode)
                if (node.nodeType === node.ELEMENT_NODE)
                    family = (node as Element).getAttribute("font-family") ?? ""
            const candidates = familyNames(family).flatMap((name) => families.get(name) ?? [])
            if (candidates.length === 0)
                continue
            const covers     = (c: typeof candidates[number] | undefined, cp: number): boolean =>
                c !== undefined && "hasGlyphForCodePoint" in c.font && c.font.hasGlyphForCodePoint(cp)
            const runs: { candidate: typeof candidates[number] | undefined, text: string }[] = []
            for (const ch of text.data) {
                const cp   = ch.codePointAt(0) ?? 0
                const last = runs.at(-1)
                const pick = last !== undefined && covers(last.candidate, cp) ? last.candidate :
                    candidates.find((c) => covers(c, cp))
                if (last !== undefined && last.candidate === pick)
                    last.text += ch
                else
                    runs.push({ candidate: pick, text: ch })
            }
            if (runs.length === 1 && runs[0].candidate === candidates[0])
                continue
            for (const run of runs) {
                const tspan = text.ownerDocument.createElementNS(root.namespaceURI, "tspan")
                if (run.candidate !== undefined)
                    tspan.setAttribute("font-family", run.candidate.face)
                tspan.appendChild(text.ownerDocument.createTextNode(run.text))
                text.parentNode?.insertBefore(tspan, text)
            }
            text.parentNode?.removeChild(text)
        }
        svg = new XMLSerializer().serializeToString(root)
    }

    const { width, height } = svgSize(svg)
    return { width, height, draw: (doc) => {
        for (const [ face, font ] of faces)
            doc.registerFont(face, font)
        SVGtoPDF(doc, svg, 0, 0, {
            width:           width  * PX,
            height:          height * PX,
            fontCallback:    (family) => {
                const names = familyNames(family)
                return names.find((name) => faces.has(name)) ??
                    names.map((name) => families.get(name)?.[0].face).find((face) => face !== undefined) ??
                    "Helvetica"
            },
            imageCallback:   imageLink,
            warningCallback: (warning) => { log.write("debug", `pdf: ${warning}`) }
        })
    } }
}

/*  the PDF page of a PNG rendering (for a page without its SVG rendering),
    taking its dimensions from its "IHDR" chunk  */
const pngPage = (png: Buffer): PdfPage => {
    const width  = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    return { width, height, draw: (doc) => {
        doc.image(png, 0, 0, { width: width * PX, height: height * PX })
    } }
}

/*  convert the renderings of one or more pages into a PDF document of one PDF page per page,
    each with the size of its rendering, as vector graphics from its SVG rendering or else
    as raster graphics from its PNG rendering passing its check (or else as a blank page)  */
export const pagesToPdf = async (renderings: { svg: Buffer | null, png: Buffer | null }[]): Promise<Buffer> => {
    const pages = await Promise.all(renderings.map(({ svg, png }, n) =>
        svg !== null ? svgPage(svg.toString("utf8"), n) : png !== null && pngSafe(png) ? pngPage(png) : svgPage(BLANK_SVG, n)))
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ autoFirstPage: false,
            info: { Creator: "SketchBook", Producer: "SketchBook" } })
        const chunks: Buffer[] = []
        doc.on("data",  (chunk: Buffer) => { chunks.push(chunk) })
        doc.on("end",   () => { resolve(Buffer.concat(chunks)) })
        doc.on("error", reject)
        try {
            for (const page of pages) {
                doc.addPage({ size: [ page.width * PX, page.height * PX ], margin: 0 })
                page.draw(doc)
            }
            doc.end()
        }
        catch (err: unknown) {
            reject(err instanceof Error ? err : new Error(String(err)))
        }
    })
}

