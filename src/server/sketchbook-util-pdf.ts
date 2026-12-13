/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import PDFDocument                    from "pdfkit"
import SVGtoPDF                       from "svg-to-pdfkit"
import decompress                     from "woff2-encoder/decompress"

import { BLANK_SVG }                  from "../common/sketchbook-common.js"
import { log }                        from "./sketchbook-util-log.js"

/*  the size of an SVG pixel in PDF points  */
const PX = 72 / 96

/*  the fonts inlined by Excalidraw into its SVG renderings (as data URLs in "@font-face" rules)  */
const FONT_FACE = /@font-face\s*\{\s*font-family:\s*([^;]+?)\s*;\s*src:\s*url\(\s*["']?data:([^;,]*);base64,([^)"']+)["']?\s*\)/g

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

/*  the PDF page of an SVG rendering, embedding the fonts inlined by Excalidraw (registered per
    page, as each rendering carries its own font subsets, and as WOFF2 fonts decompressed first,
    as the font subsetting of PDFKit corrupts their glyphs), falling back to "Helvetica"  */
const svgPage = async (svg: string, n: number): Promise<PdfPage> => {
    const fonts = new Map<string, Buffer>()
    for (const [ , name, type, data ] of svg.matchAll(FONT_FACE)) {
        const family = name.replace(/^["']|["']$/g, "")
        if (fonts.has(family))
            continue
        const font = Buffer.from(data, "base64")
        fonts.set(family, /woff2/.test(type) ? Buffer.from(await decompress(font)) : font)
    }
    const { width, height } = svgSize(svg)
    return { width, height, draw: (doc) => {
        for (const [ family, font ] of fonts)
            doc.registerFont(`${n}:${family}`, font)
        SVGtoPDF(doc, svg, 0, 0, {
            width:           width  * PX,
            height:          height * PX,
            fontCallback:    (family) => {
                const found = family.split(",")
                    .map((name) => name.trim().replace(/^["']|["']$/g, ""))
                    .find((name) => fonts.has(name))
                return found !== undefined ? `${n}:${found}` : "Helvetica"
            },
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
    as raster graphics from its PNG rendering (or else as a blank page)  */
export const pagesToPdf = async (renderings: { svg: Buffer | null, png: Buffer | null }[]): Promise<Buffer> => {
    const pages = await Promise.all(renderings.map(({ svg, png }, n) =>
        svg !== null ? svgPage(svg.toString("utf8"), n) : png !== null ? pngPage(png) : svgPage(BLANK_SVG, n)))
    return new Promise((resolve, reject) => {
        const doc    = new PDFDocument({ autoFirstPage: false,
            info: { Creator: "SketchBook", Producer: "SketchBook" } })
        const chunks = [] as Buffer[]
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
