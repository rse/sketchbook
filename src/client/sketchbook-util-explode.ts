/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { SVG_UNDRAWN } from "../common/sketchbook-common"

/*  a piece of an exploded SVG: the path of its element (see "svgLeaves"), the paths of the
    groups it is nested in (outermost first), its box (relative to the rendering of the whole
    SVG), and its own SVG (as a Base64 data URL)  */
export interface Piece {
    path:    number[]
    groups:  string[]
    x:       number
    y:       number
    width:   number
    height:  number
    dataURL: string
}

/*  the SVG namespace, the attribute marking the pieces, and the padding of the box of a piece
    (covering its strokes and markers, which the measured geometry excludes)  */
const SVG_NS  = "http://www.w3.org/2000/svg"
const MARK    = "data-sketchbook-piece"
const PADDING = 8

/*  round a coordinate to two decimals  */
const round = (n: number): number => Math.round(n * 100) / 100

/*  encode an SVG as a Base64 data URL (of its UTF-8 encoding, in chunks)  */
const dataUrl = (svg: string): string => {
    const bytes = new TextEncoder().encode(svg)
    let binary  = ""
    for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:image/svg+xml;base64,${btoa(binary)}`
}

/*  the elements defining referenced content, and the references to them by id (in attributes,
    as "url(#id)" or as "href" of "#id", and in style sheets, as "url(#id)")  */
const DEFS = [ "symbol", "clipPath", "mask", "marker", "linearGradient", "radialGradient", "pattern", "filter" ]
const REF  = /url\(\s*['"]?#([^'")\s]+)/g
const refsOf = (el: Element): string[] => {
    const ids: string[] = []
    for (const attr of Array.from(el.attributes)) {
        for (const m of attr.value.matchAll(REF))
            ids.push(m[1])
        if (attr.localName === "href" && attr.value.startsWith("#"))
            ids.push(attr.value.slice(1))
    }
    if (el.localName === "style")
        for (const m of (el.textContent ?? "").matchAll(REF))
            ids.push(m[1])
    return ids
}

/*  drop the definitions of an SVG no longer referenced (also indirectly) by its drawn content,
    so a piece does not carry the definitions of all other pieces  */
const pruneDefs = (svg: Element): void => {
    const all   = [ svg, ...Array.from(svg.querySelectorAll("*")) ]
    const isDef = (el: Element): boolean => DEFS.includes(el.localName)
    const inDef = (el: Element): boolean => {
        let node: Element | null = el
        while (node !== null && !isDef(node))
            node = node.parentElement
        return node !== null
    }
    const defs  = new Map(all.filter((el) => isDef(el) && el.id !== "").map((el) => [ el.id, el ]))
    const queue = all.filter((el) => !inDef(el)).flatMap((el) => refsOf(el))
    const used  = new Set<string>()
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        const def = defs.get(id)
        if (used.has(id) || def === undefined)
            continue
        used.add(id)
        queue.push(...[ def, ...Array.from(def.querySelectorAll("*")) ].flatMap((el) => refsOf(el)))
    }
    for (const [ id, def ] of defs)
        if (!used.has(id))
            def.remove()
}

/*  determine the leaves of an SVG: its drawn elements other than groups ("g" and "a"), found by
    descending into all groups, each with its path (the positions of its element and of the groups
    it is nested in among their drawn siblings, where a sole drawn group is skipped) and with the
    paths of these groups (outermost first)  */
const svgLeaves = (root: Element): { el: Element, path: number[], groups: string[] }[] => {
    const drawn  = (el: Element): Element[] =>
        Array.from(el.children).filter((child) => child.namespaceURI === SVG_NS && !SVG_UNDRAWN.includes(child.localName))
    const group  = (el: Element): boolean => el.localName === "g" || el.localName === "a"
    const leaves: { el: Element, path: number[], groups: string[] }[] = []
    const walk   = (el: Element, path: number[], groups: string[]): void => {
        let children = drawn(el)
        while (children.length === 1 && group(children[0]))
            children = drawn(children[0])
        children.forEach((child, i) => {
            const at = [ ...path, i ]
            if (group(child))
                walk(child, at, [ ...groups, at.join(".") ])
            else
                leaves.push({ el: child, path: at, groups })
        })
    }
    walk(root, [], [])
    return leaves
}

/*  explode an SVG, rendered at a size, into its pieces: its leaves (see "svgLeaves"), each as the
    whole SVG without the other pieces (keeping its referenced definitions, all styles, and the
    transformations, also of its groups) cropped to its box, as measured in a hidden rendering
    of the SVG in a sandboxed frame (isolating its styles, and never running its scripts)  */
export const explodeSvg = async (text: string, width: number, height: number): Promise<Piece[]> => {
    const doc  = new DOMParser().parseFromString(text, "image/svg+xml")
    const root = doc.documentElement
    if (root.namespaceURI !== SVG_NS || root.localName !== "svg" || doc.getElementsByTagName("parsererror").length > 0)
        throw new Error("invalid SVG attachment")
    root.setAttribute("width",  String(width))
    root.setAttribute("height", String(height))

    /*  determine and mark the pieces  */
    const leaves = svgLeaves(root)
    const pieces = leaves.map((leaf) => leaf.el)
    pieces.forEach((el, i) => { el.setAttribute(MARK, String(i)) })

    /*  measure the boxes of the pieces, relative to the rendering of the whole SVG  */
    const frame = document.createElement("iframe")
    frame.setAttribute("sandbox", "allow-same-origin")
    frame.style.cssText = "position: fixed; left: -10000px; top: 0; width: 1px; height: 1px; border: 0; visibility: hidden"
    document.body.appendChild(frame)
    let boxes: DOMRect[]
    try {
        const inner = frame.contentDocument
        if (inner === null)
            throw new Error("failed to measure SVG attachment")
        inner.body.appendChild(root)
        await inner.fonts.ready
        const all = root.getBoundingClientRect()
        const sx  = all.width  > 0 ? width  / all.width  : 1
        const sy  = all.height > 0 ? height / all.height : 1
        boxes = pieces.map((el) => {
            const r = el.getBoundingClientRect()
            return new DOMRect((r.x - all.x) * sx, (r.y - all.y) * sy, r.width * sx, r.height * sy)
        })
    }
    finally {
        frame.remove()
    }

    /*  take all pieces out of the SVG, remembering their places (before the next sibling
        which is no piece), so each piece is cut out by putting it alone back into the
        remaining SVG, instead of removing all other pieces from a copy of the whole SVG  */
    const marked = (node: Node): boolean =>
        node.nodeType === Node.ELEMENT_NODE && (node as Element).hasAttribute(MARK)
    const places = pieces.map((el) => {
        let next = el.nextSibling
        while (next !== null && marked(next))
            next = next.nextSibling
        return { parent: el.parentNode as Node, next }
    })
    for (const el of pieces) {
        el.remove()
        el.removeAttribute(MARK)
    }

    /*  cut out the pieces, skipping those without any extent  */
    const serializer = new XMLSerializer()
    return leaves.flatMap((leaf, i) => {
        const b = boxes[i]
        if (b.width <= 0 && b.height <= 0)
            return []
        const x0 = round(Math.max(0, b.left - PADDING))
        const y0 = round(Math.max(0, b.top  - PADDING))
        const x1 = round(Math.min(width,  b.right  + PADDING))
        const y1 = round(Math.min(height, b.bottom + PADDING))
        if (x1 <= x0 || y1 <= y0)
            return []
        places[i].parent.insertBefore(leaf.el, places[i].next)
        const clone = root.cloneNode(true) as Element
        leaf.el.remove()
        pruneDefs(clone)
        const [ w, h ] = [ round(x1 - x0), round(y1 - y0) ]
        const svg = `<svg xmlns="${SVG_NS}" width="${w}" height="${h}" viewBox="${x0} ${y0} ${w} ${h}">` +
            `${serializer.serializeToString(clone)}</svg>`
        return [ { path: leaf.path, groups: leaf.groups, x: x0, y: y0, width: w, height: h, dataURL: dataUrl(svg) } ]
    })
}

