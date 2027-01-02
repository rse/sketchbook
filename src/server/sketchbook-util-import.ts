/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as crypto                   from "node:crypto"
import { DOMParser, XMLSerializer }  from "@xmldom/xmldom"
import type { Element, Node }        from "@xmldom/xmldom"
import svgpath                       from "svgpath"
import * as cssSelect                from "css-select"
import * as cssWhat                  from "css-what"
import { Resvg }                     from "@resvg/resvg-js"

import { ATTACHMENT_TAG,
    SVG_UNDRAWN }                    from "../common/sketchbook-common.js"
import { SketchBookError,
    PNG_SIGNATURE }                  from "./sketchbook-api-store.js"
import { errorMessage }              from "./sketchbook-util-log.js"

/*  the formats of an import  */
export type ImportFormat = "png" | "svg"

/*  a point, and an affine transformation matrix "[ a, b, c, d, e, f ]" (as in SVG)  */
type Point  = [ number, number ]
type Matrix = [ number, number, number, number, number, number ]

/*  a color (as "#rrggbb") with its alpha  */
interface Color {
    hex:   string
    alpha: number
}

/*  the inherited presentation attributes of an SVG element  */
interface Style {
    fill:          string
    stroke:        string
    strokeWidth:   number
    fillOpacity:   number
    strokeOpacity: number
    opacity:       number
    visible:       boolean
}

/*  a declaration of a "style" attribute or style sheet rule, and a rule of a style sheet
    (per single selector, with its matcher and its specificity)  */
interface Declaration {
    name:      string
    value:     string
    important: boolean
}
interface Rule {
    match:       (el: Element) => boolean
    specificity: number
    weight:      number
    decls:       Declaration[]
}

/*  an element and a file of an Excalidraw scene (as far as created here)  */
type Elem = Record<string, unknown> & { type: string, x: number, y: number, width: number, height: number }
interface FileData {
    mimeType:      string
    id:            string
    dataURL:       string
    created:       number
    lastRetrieved: number
}

/*  the maximum number of elements of an import (guarding against excessive, e.g. recursively
    referenced, content), the maximum effort of determining the holes of all shapes (guarding
    against its quadratic effort), the maximum number of points of a contour (guarding against
    the argument limit of its spreads into "Math.min/max"), the maximum number of points of all
    shapes (guarding against their amplification by references), the maximum number of selector
    tokens matched over all elements (guarding against the effort of excessive style sheets), the
    maximum nesting depth of the walk of an SVG (guarding against its recursion) and of the tree
    of the pieces (guarding against the effort of its paths),
    the maximum side of the PNG rendering (guarding against excessive memory), the padding of the
    renderings, and the background color of the page  */
const MAX_ELEMENTS  = 50000
const MAX_NESTING   = 10000000
const MAX_POINTS    = 50000
const MAX_TOTAL     = 1000000
const MAX_MATCHES   = 10000000
const MAX_DEPTH     = 32
const MAX_RENDERING = 8192
const PADDING       = 10
const BACKGROUND    = "#ffffff"

/*  the SVG and XLink namespaces, and the named colors (the most common ones)  */
const SVG_NS = "http://www.w3.org/2000/svg"
const XLINK  = "http://www.w3.org/1999/xlink"
const NAMED: Record<string, string> = {
    black:  "#000000", white:  "#ffffff", red:    "#ff0000", green:  "#008000",
    blue:   "#0000ff", yellow: "#ffff00", orange: "#ffa500", purple: "#800080",
    gray:   "#808080", grey:   "#808080", currentcolor: "#000000"
}

/*  the presentation properties of an SVG element taken into account  */
const PROPS = [ "fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "opacity", "display", "visibility" ]

/*  the identity matrix, and the product of two matrices (with "m2" applied first)  */
const IDENTITY: Matrix = [ 1, 0, 0, 1, 0, 0 ]
const multiply = (m1: Matrix, m2: Matrix): Matrix => [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
]

/*  parse a number (ignoring any unit), with a default  */
const num = (text: string | null | undefined, def: number): number => {
    const n = parseFloat(text ?? "")
    return Number.isFinite(n) ? n : def
}

/*  parse a length, where a percentage is relative to a reference length  */
const length = (text: string | null, ref: number, def: number): number =>
    /%\s*$/.test(text ?? "") ? num(text, 0) * ref / 100 : num(text, def)

/*  parse the "viewBox" attribute of an element (null if missing or invalid)  */
export const viewBox = (el: Element): number[] | null => {
    const vb = (el.getAttribute("viewBox") ?? "").split(/[\s,]+/).filter((s) => s !== "").map(Number)
    return vb.length === 4 && vb.every((n) => Number.isFinite(n)) && vb[2] > 0 && vb[3] > 0 ? vb : null
}

/*  parse an absolute length (a plain or "px" number), with a default for any other one  */
const pixels = (text: string | null, def: number): number =>
    /^\s*(?:\d+(?:\.\d*)?|\.\d+)(?:px)?\s*$/.test(text ?? "") ? num(text, def) : def

/*  round a coordinate to two decimals (keeping the scene and the renderings compact)  */
const round = (n: number): number => Math.round(n * 100) / 100

/*  parse an SVG "transform" attribute into a matrix
    (a match starts only at a letter run and never spans a "(", keeping the scan linear)  */
const parseTransform = (text: string): Matrix => {
    let m = IDENTITY
    for (const [ , fn, args ] of text.matchAll(/(?<![a-zA-Z])([a-zA-Z]+)\s*\(([^()]*)\)/g)) {
        const v = args.split(/[\s,]+/).filter((s) => s !== "").map(Number)
        if (v.some((n) => !Number.isFinite(n)))
            return IDENTITY
        const a = (v[0] ?? 0) * Math.PI / 180
        let t   = IDENTITY
        if (fn === "matrix" && v.length === 6)
            t = v as Matrix
        else if (fn === "translate")
            t = [ 1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0 ]
        else if (fn === "scale")
            t = [ v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0 ]
        else if (fn === "rotate") {
            const [ cx, cy ] = [ v[1] ?? 0, v[2] ?? 0 ]
            t = multiply(multiply([ 1, 0, 0, 1, cx, cy ], [ Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0 ]),
                [ 1, 0, 0, 1, -cx, -cy ])
        }
        else if (fn === "skewX")
            t = [ 1, 0, Math.tan(a), 1, 0, 0 ]
        else if (fn === "skewY")
            t = [ 1, Math.tan(a), 0, 1, 0, 0 ]
        m = multiply(m, t)
    }
    return m
}

/*  parse an SVG paint into a color (null for none), where an unsupported paint
    (like a gradient or pattern) falls back to grey  */
const parseColor = (text: string): Color | null => {
    const s = text.trim().toLowerCase()
    if (s === "none" || s === "transparent")
        return null
    if (Object.hasOwn(NAMED, s))
        return { hex: NAMED[s], alpha: 1 }
    let m = s.match(/^#([0-9a-f]{3,8})$/)
    if (m !== null) {
        const h = m[1].length <= 4 ? m[1].split("").map((c) => c + c).join("") : m[1]
        if (h.length === 6 || h.length === 8)
            return { hex: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 }
    }
    m = s.match(/^rgba?\(([^)]*)\)$/)
    if (m !== null) {
        const v       = m[1].split(/[\s,/]+/).filter((c) => c !== "")
        const value   = (c: string | undefined, max: number): number =>
            c === undefined ? max : c.endsWith("%") ? num(c, 100) / 100 * max : num(c, max)
        const channel = (c: string | undefined): string =>
            Math.max(0, Math.min(255, Math.round(value(c, 255)))).toString(16).padStart(2, "0")
        return { hex: `#${channel(v[0])}${channel(v[1])}${channel(v[2])}`, alpha: value(v[3], 1) }
    }
    return { hex: "#808080", alpha: 1 }
}

/*  parse the declarations of a "style" attribute or style sheet rule (skipping "inherit")  */
const declarationsOf = (text: string): Declaration[] => {
    const decls: Declaration[] = []
    for (const decl of text.split(";")) {
        const i = decl.indexOf(":")
        if (i <= 0)
            continue
        const raw       = decl.slice(i + 1).trim()
        const important = /!\s*important$/i.test(raw)
        const value     = important ? raw.replace(/!\s*important$/i, "").trim() : raw
        if (value !== "inherit")
            decls.push({ name: decl.slice(0, i).trim().toLowerCase(), value, important })
    }
    return decls
}

/*  the adapter of the CSS selector matching onto the nodes of "@xmldom/xmldom"  */
const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE
const selectOptions: cssSelect.Options<Node, Element> = {
    xmlMode: true,
    adapter: {
        isTag:             isElement,
        getAttributeValue: (el, name) => el.getAttribute(name) ?? undefined,
        getChildren:       (node) => Array.from(node.childNodes),
        getName:           (el) => el.localName ?? el.nodeName,
        getParent:         (el) => el.parentNode,
        getSiblings:       (node) => node.parentNode !== null ? Array.from(node.parentNode.childNodes) : [ node ],
        getText:           (node) => node.textContent ?? "",
        hasAttrib:         (el, name) => el.hasAttribute(name),
        removeSubsets:     (nodes) => nodes.filter((node, i) => {
            if (nodes.indexOf(node) !== i)
                return false
            for (let p = node.parentNode; p !== null; p = p.parentNode)
                if (nodes.includes(p))
                    return false
            return true
        })
    }
}

/*  determine the specificity of a selector (the counts of its ids, its classes, attributes, and
    pseudo-classes, and its types, as decimal places)  */
const specificity = (selector: cssWhat.Selector[]): number => {
    let sum = 0
    for (const token of selector) {
        if (token.type === cssWhat.SelectorType.Attribute)
            sum += token.name === "id" && token.ignoreCase === "quirks" ? 1000000 : 1000
        else if (token.type === cssWhat.SelectorType.Pseudo && Array.isArray(token.data))
            sum += token.name === "where" ? 0 : Math.max(0, ...token.data.map(specificity))
        else if (token.type === cssWhat.SelectorType.Pseudo)
            sum += 1000
        else if (token.type === cssWhat.SelectorType.Tag || token.type === cssWhat.SelectorType.PseudoElement)
            sum += 1
    }
    return sum
}

/*  determine the weight of a selector (the count of its tokens, including those of its selectors
    nested in pseudo-classes like ":is()"), as the effort of its matching  */
const weight = (selector: cssWhat.Selector[]): number => {
    let sum = 0
    for (const token of selector)
        sum += token.type === cssWhat.SelectorType.Pseudo && Array.isArray(token.data) ?
            1 + token.data.reduce((n, nested) => n + weight(nested), 0) : 1
    return sum
}

/*  parse the style sheets of an SVG into their rules, ordered by their precedence (specificity,
    then source order), skipping all at-rules (like "@media"), invalid rules, and selectors
    not supported for matching (like pseudo-elements)  */
const rulesOf = (root: Element): Rule[] => {
    const rules: Rule[] = []
    const sheets        = root.getElementsByTagNameNS("*", "style")
    for (let k = 0; k < sheets.length; k++) {
        /*  strip comments, where an unterminated one runs to the end (in linear time)  */
        const css = (sheets.item(k)?.textContent ?? "").replace(/\/\*[\s\S]*?(?:\*\/|$)|<!--|-->/g, "")

        /*  scan the rules, searching a brace or semicolon again only once passed (in linear time)  */
        let i    = 0
        let open = css.indexOf("{")
        let semi = css.indexOf(";")
        while (i < css.length) {
            if (open >= 0 && open < i)
                open = css.indexOf("{", i)
            if (semi >= 0 && semi < i)
                semi = css.indexOf(";", i)
            if (semi >= 0 && (open < 0 || semi < open) && css.slice(i, semi).trimStart().startsWith("@")) {
                i = semi + 1
                continue
            }
            if (open < 0)
                break
            const prelude = css.slice(i, open).trim()
            let close     = open
            for (let depth = 0; close < css.length; close++) {
                depth += css[close] === "{" ? 1 : css[close] === "}" ? -1 : 0
                if (depth === 0)
                    break
            }
            const decls = declarationsOf(css.slice(open + 1, close)).filter((decl) => PROPS.includes(decl.name))
            if (!prelude.startsWith("@") && decls.length > 0) {
                let selectors: cssWhat.Selector[][] = []
                try {
                    selectors = cssWhat.parse(prelude)
                }
                catch (_err: unknown) {
                    /*  skip a rule with an invalid selector  */
                }
                for (const selector of selectors) {
                    try {
                        rules.push({ match: cssSelect.compile([ selector ], selectOptions),
                            specificity: specificity(selector), weight: weight(selector), decls })
                    }
                    catch (_err: unknown) {
                        /*  skip a selector not supported for matching  */
                    }
                }
            }
            i = close + 1
        }
    }
    return rules.sort((a, b) => a.specificity - b.specificity)
}

/*  determine the style of an element from its attributes, the rules of the style sheets, its
    "style" attribute (in the order of the CSS cascade), and the style of its parent (or null
    for an element not displayed at all)  */
const styleOf = (el: Element, parent: Style, rules: Rule[]): Style | null => {
    const props: Record<string, string> = {}
    for (const name of PROPS) {
        const value = el.getAttribute(name)
        if (value !== null && value.trim() !== "inherit")
            props[name] = value.trim()
    }
    const decls = [ ...rules.filter((rule) => rule.match(el)).flatMap((rule) => rule.decls),
        ...declarationsOf(el.getAttribute("style") ?? "") ]
    for (const decl of [ ...decls.filter((d) => !d.important), ...decls.filter((d) => d.important) ])
        props[decl.name] = decl.value
    if (props.display === "none")
        return null
    return {
        fill:          props.fill ?? parent.fill,
        stroke:        props.stroke ?? parent.stroke,
        strokeWidth:   num(props["stroke-width"], parent.strokeWidth),
        fillOpacity:   num(props["fill-opacity"], parent.fillOpacity),
        strokeOpacity: num(props["stroke-opacity"], parent.strokeOpacity),
        opacity:       parent.opacity * num(props.opacity, 1),
        visible:       props.visibility !== undefined ? props.visibility === "visible" : parent.visible
    }
}

/*  determine the path data of a basic shape (or null for no shape)  */
const pathOf = (el: Element): string | null => {
    const a = (name: string): number => num(el.getAttribute(name), 0)
    switch (el.localName) {
        case "path":
            return el.getAttribute("d")
        case "rect": {
            const [ x, y, w, h ] = [ a("x"), a("y"), a("width"), a("height") ]
            const r  = num(el.getAttribute("rx"), num(el.getAttribute("ry"), 0))
            const rx = Math.min(w / 2, r)
            const ry = Math.min(h / 2, num(el.getAttribute("ry"), r))
            if (w <= 0 || h <= 0)
                return null
            return rx > 0 && ry > 0 ?
                `M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}` +
                `A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}` +
                `V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z` :
                `M${x},${y}H${x + w}V${y + h}H${x}Z`
        }
        case "circle":
        case "ellipse": {
            const [ cx, cy ] = [ a("cx"), a("cy") ]
            const rx = el.localName === "circle" ? a("r") : a("rx")
            const ry = el.localName === "circle" ? a("r") : a("ry")
            if (rx <= 0 || ry <= 0)
                return null
            return `M${cx - rx},${cy}A${rx},${ry} 0 1 0 ${cx + rx},${cy}A${rx},${ry} 0 1 0 ${cx - rx},${cy}Z`
        }
        case "line":
            return `M${a("x1")},${a("y1")}L${a("x2")},${a("y2")}`
        case "polyline":
        case "polygon": {
            const v = (el.getAttribute("points") ?? "").split(/[\s,]+/).filter((s) => s !== "").map(Number)
            if (v.length < 4 || v.some((n) => !Number.isFinite(n)))
                return null
            return `M${v.slice(0, 2).join(",")}L${v.slice(2).join(",")}${el.localName === "polygon" ? "Z" : ""}`
        }
        default:
            return null
    }
}

/*  flatten path data, transformed by a matrix, into its contours (polylines, where a closed
    one ends at its start), sampling the Bezier curves (after converting the arcs into them),
    within a budget of points (the remaining ones of all shapes)  */
const contoursOf = (d: string, m: Matrix, budget: number): Point[][] => {
    const contours: Point[][] = []
    let cur: Point[]          = []
    let points                = 0
    const flush = (): void => {
        if (cur.length > 1) {
            contours.push(cur)
            points += cur.length
        }
        cur = []
    }

    /*  sample a Bezier curve (by its control points) into the current contour, by its length  */
    const sample = (p: Point[], at: (t: number) => Point): void => {
        let len = 0
        for (let i = 1; i < p.length; i++)
            len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])
        const n = Math.max(2, Math.min(32, Math.ceil(len / 2)))
        for (let i = 1; i <= n; i++)
            cur.push(at(i / n))
    }
    svgpath(d).matrix(m).abs().unarc().unshort().iterate((seg, _index, x, y) => {
        if (cur.length > MAX_POINTS)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_POINTS} points in a contour)`)
        if (points + cur.length > budget)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_TOTAL} points)`)
        if (seg[0] !== "M" && seg[0] !== "Z" && seg[0] !== "z" && cur.length === 0)
            cur.push([ x, y ])
        switch (seg[0]) {
            case "M":
                flush()
                cur.push([ seg[1], seg[2] ])
                break
            case "L":
                cur.push([ seg[1], seg[2] ])
                break
            case "H":
                cur.push([ seg[1], y ])
                break
            case "V":
                cur.push([ x, seg[1] ])
                break
            case "C": {
                const p: Point[] = [ [ x, y ], [ seg[1], seg[2] ], [ seg[3], seg[4] ], [ seg[5], seg[6] ] ]
                sample(p, (t) => {
                    const u = 1 - t
                    return [ 0, 1 ].map((k) => u * u * u * p[0][k] + 3 * u * u * t * p[1][k] +
                        3 * u * t * t * p[2][k] + t * t * t * p[3][k]) as Point
                })
                break
            }
            case "Q": {
                const p: Point[] = [ [ x, y ], [ seg[1], seg[2] ], [ seg[3], seg[4] ] ]
                sample(p, (t) => {
                    const u = 1 - t
                    return [ 0, 1 ].map((k) => u * u * p[0][k] + 2 * u * t * p[1][k] + t * t * p[2][k]) as Point
                })
                break
            }
            case "Z":
            case "z":
                if (cur.length > 1)
                    cur.push(cur[0])
                flush()
                break
            default:
                break
        }
    })
    flush()
    return contours.map((c) => c.map(([ px, py ]) => [ round(px), round(py) ] as Point))
}

/*  determine whether a point is inside a polygon (by the even-odd rule)  */
const inside = ([ x, y ]: Point, poly: Point[]): boolean => {
    let result = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ xi, yi ] = poly[i]
        const [ xj, yj ] = poly[j]
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
            result = !result
    }
    return result
}

/*  the fractional index of the n-th element of a scene (the keys "a0" to "az", "b00" to "bzz",
    etc. of the fractional indexing of Excalidraw, in ascending order)  */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const fractionalIndex = (n: number): string => {
    let len = 1
    while (n >= DIGITS.length ** len) {
        n -= DIGITS.length ** len
        len++
    }
    let digits = ""
    for (let i = 0; i < len; i++) {
        digits = DIGITS[n % DIGITS.length] + digits
        n      = Math.floor(n / DIGITS.length)
    }
    return String.fromCharCode("a".charCodeAt(0) + len - 1) + digits
}

/*  create the common properties of an Excalidraw element  */
const element = (type: string, x: number, y: number, width: number, height: number, opacity: number): Elem => ({
    id:              crypto.randomBytes(15).toString("base64url"),
    type,
    x:               round(x),
    y:               round(y),
    width:           round(width),
    height:          round(height),
    angle:           0,
    strokeColor:     "transparent",
    backgroundColor: "transparent",
    fillStyle:       "solid",
    strokeWidth:     1,
    strokeStyle:     "solid",
    roughness:       0,
    opacity:         Math.max(0, Math.min(100, Math.round(opacity * 100))),
    groupIds:        [],
    frameId:         null,
    index:           null,
    roundness:       null,
    seed:            crypto.randomInt(1, 2 ** 31),
    version:         1,
    versionNonce:    crypto.randomInt(1, 2 ** 31),
    isDeleted:       false,
    boundElements:   null,
    updated:         Date.now(),
    link:            null,
    locked:          false
})

/*  create an Excalidraw line element of a contour (filled, if closed and given a background)  */
const lineElement = (points: Point[], stroke: string, background: string, strokeWidth: number, opacity: number): Elem => {
    const xs = points.map((p) => p[0])
    const ys = points.map((p) => p[1])
    const [ x0, y0 ] = points[0]
    return {
        ...element("line", x0, y0, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), opacity),
        strokeColor:        stroke,
        backgroundColor:    background,
        strokeWidth:        round(strokeWidth),
        points:             points.map(([ x, y ]) => [ round(x - x0), round(y - y0) ]),
        lastCommittedPoint: null,
        startBinding:       null,
        endBinding:         null,
        startArrowhead:     null,
        endArrowhead:       null
    }
}

/*  create an Excalidraw image element (with its file) of an image data URL  */
const imageElement = (dataURL: string, files: Record<string, FileData>,
    x: number, y: number, width: number, height: number, scale: Point, opacity: number): Elem => {
    const id = crypto.createHash("sha1").update(dataURL).digest("hex")
    files[id] = { mimeType: dataURL.slice(5).split(/[;,]/)[0], id, dataURL, created: Date.now(), lastRetrieved: Date.now() }
    return { ...element("image", x, y, width, height, opacity), fileId: id, status: "saved", scale, crop: null }
}

/*  parse an SVG into its root element (rejecting a malformed one, or one without root "svg")  */
export const svgRoot = (text: string): Element => {
    let root: Element | null
    try {
        root = new DOMParser({ onError: (level, msg) => {
            if (level !== "warning")
                throw new Error(msg)
        } }).parseFromString(text, "image/svg+xml").documentElement
    }
    catch (err: unknown) {
        throw new SketchBookError("invalid", `invalid SVG: ${errorMessage(err)}`)
    }
    if (root?.localName !== "svg")
        throw new SketchBookError("invalid", "invalid SVG: no root element \"svg\"")
    return root
}

/*  determine the data URL of an embedded image (null for any other reference): a Base64 one
    without its line wrapping, and any other (percent-encoded) one converted into a Base64 one,
    as markup must keep its whitespace  */
const imageHref = (el: Element): string | null => {
    const raw  = (el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href") ?? "").trim()
    const head = raw.match(/^data:([^;,]*)(?:;[^,]*)?,/)
    let href   = raw
    if (head !== null && /;base64,$/.test(head[0]))
        href = raw.replace(/\s+/g, "")
    else if (head !== null) {
        let data = raw.slice(head[0].length)
        try {
            data = decodeURIComponent(data)
        }
        catch (_err: unknown) {
            /*  keep data which is not properly percent-encoded as it is  */
        }
        href = `data:${head[1]};base64,${Buffer.from(data, "utf8").toString("base64")}`
    }
    return /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,]/.test(href) ? href : null
}

/*  determine the nesting depth of each contour of a shape (the number of other contours
    containing its start point, tested only within their bounding boxes), within a budget of
    effort, beyond which its contours are no longer nested (no holes), with the effort spent  */
const nestingDepths = (contours: Point[][], budget: number): { depths: number[], effort: number } => {
    const boxes = contours.map((c) => {
        const xs = c.map((p) => p[0])
        const ys = c.map((p) => p[1])
        return [ Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys) ]
    })
    const depths = contours.map(() => 0)
    let effort   = 0
    for (let i = 0; i < contours.length && effort <= budget; i++) {
        const [ x, y ] = contours[i][0]
        for (let j = 0; j < contours.length && effort <= budget; j++) {
            const [ x0, y0, x1, y1 ] = boxes[j]
            effort++
            if (j !== i && contours[j].length > 2 && x >= x0 && x <= x1 && y >= y0 && y <= y1) {
                effort += contours[j].length
                if (inside(contours[i][0], contours[j]))
                    depths[i]++
            }
        }
    }
    if (effort > budget)
        depths.fill(0)
    return { depths, effort }
}

/*  emit the line elements of the contours of a shape (outermost first), where the contours at an
    odd nesting depth are its holes, filled with the page background  */
const shapeElements = (contours: Point[][], depths: number[], style: Style, width: number,
    emit: (el: Elem) => void): void => {
    const fill   = parseColor(style.fill)
    const stroke = parseColor(style.stroke)
    const order  = contours.map((_c, i) => i).sort((i, j) => depths[i] - depths[j])
    for (const i of order) {
        const c      = contours[i]
        const filled = fill !== null && c.length > 2
        if (!filled && stroke === null)
            continue
        const open        = c[0][0] !== c[c.length - 1][0] || c[0][1] !== c[c.length - 1][1]
        const area        = filled && open ? [ ...c, c[0] ] : c
        const fillAlpha   = filled ? fill.alpha * style.fillOpacity : 0
        const strokeAlpha = stroke !== null ? stroke.alpha * style.strokeOpacity : 0
        const background  = filled ? (depths[i] % 2 === 1 ? BACKGROUND : fill.hex) : "transparent"

        /*  split a filled and stroked contour with differing opacities, or an open one (filled
            as closed, but stroked as open), into two elements, as an element has only one
            opacity and outline for both  */
        if (filled && stroke !== null && (fillAlpha !== strokeAlpha || open)) {
            emit(lineElement(area, "transparent", background, 1, style.opacity * fillAlpha))
            emit(lineElement(c, stroke.hex, "transparent", width, style.opacity * strokeAlpha))
        }
        else
            emit(lineElement(area, stroke?.hex ?? "transparent", background,
                stroke !== null ? width : 1, style.opacity * (filled ? fillAlpha : strokeAlpha)))
    }
}

/*  convert an SVG into the elements and files of an Excalidraw scene, by walking its document
    with the accumulated transformation and style, converting all shapes into polylines
    (closed and filled ones for filled shapes, where the contours at an odd nesting depth of a
    shape are its holes, filled with the page background) and all embedded images (data URLs)
    into images  */
const svgToElements = (text: string): { elements: Elem[], files: Record<string, FileData> } => {
    const root = svgRoot(text)

    /*  index the elements by their id, for their references by "use"  */
    const ids = new Map<string, Element>()
    for (const el of Array.from(root.getElementsByTagName("*"))) {
        const id = el.getAttribute("id")
        if (id)
            ids.set(id, el)
    }

    /*  parse the style sheets into their rules, with the weight of matching them all on an element  */
    const rules = rulesOf(root)
    const cost  = rules.reduce((n, rule) => n + rule.weight, 0)

    /*  map the view box of the root onto its width and height (uniformly scaled and centered),
        where the view box (else the size of the root) is the viewport of percentage lengths  */
    const vb     = viewBox(root)
    let ctm      = IDENTITY
    let viewport = [ pixels(root.getAttribute("width"), 100), pixels(root.getAttribute("height"), 100) ]
    if (vb !== null) {
        const w = pixels(root.getAttribute("width"),  vb[2])
        const h = pixels(root.getAttribute("height"), vb[3])
        const s = Math.min(w / vb[2], h / vb[3])
        ctm = [ s, 0, 0, s, (w - vb[2] * s) / 2 - vb[0] * s, (h - vb[3] * s) / 2 - vb[1] * s ]
        viewport = [ vb[2], vb[3] ]
    }

    const elements: Elem[]                = []
    const files: Record<string, FileData> = {}
    const emit = (el: Elem): void => {
        if (elements.length >= MAX_ELEMENTS)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_ELEMENTS} elements)`)
        elements.push(el)
    }
    let visits  = 0
    let matches = 0
    let nesting = 0
    let points  = 0

    /*  walk an element with the accumulated transformation and the style of its parent  */
    const walk = (el: Element, m: Matrix, parent: Style, depth: number): void => {
        if (++visits > MAX_ELEMENTS)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_ELEMENTS} elements)`)
        if ((matches += cost) > MAX_MATCHES)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_MATCHES} style matches)`)
        const style = styleOf(el, parent, rules)
        if (style === null || depth > MAX_DEPTH)
            return
        const transform = el.getAttribute("transform")
        if (transform !== null)
            m = multiply(m, parseTransform(transform))
        const children = (node: Element): void => {
            for (let i = 0; i < node.childNodes.length; i++) {
                const child = node.childNodes.item(i)
                if (child !== null && isElement(child))
                    walk(child, m, style, depth + 1)
            }
        }
        /*  walk the children of a symbol or nested SVG element in its own viewport (of a size
            relative to the current one), mapped from its view box (uniformly scaled and centered)  */
        const nested = (node: Element, width: string | null, height: string | null): void => {
            const outer = viewport
            const w     = length(width,  outer[0], outer[0])
            const h     = length(height, outer[1], outer[1])
            const vb    = viewBox(node)
            viewport = [ w, h ]
            if (vb !== null) {
                const s = Math.min(w / vb[2], h / vb[3])
                m = multiply(m, [ s, 0, 0, s, (w - vb[2] * s) / 2 - vb[0] * s, (h - vb[3] * s) / 2 - vb[1] * s ])
                viewport = [ vb[2], vb[3] ]
            }
            children(node)
            viewport = outer
        }
        const tag = el.localName
        if (tag === "svg" && el !== root) {
            m = multiply(m, [ 1, 0, 0, 1, length(el.getAttribute("x"), viewport[0], 0), length(el.getAttribute("y"), viewport[1], 0) ])
            nested(el, el.getAttribute("width"), el.getAttribute("height"))
        }
        else if (tag === "svg" || tag === "g" || tag === "a" || tag === "switch")
            children(el)
        else if (tag === "use") {
            const href   = el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href") ?? ""
            const target = href.startsWith("#") ? ids.get(href.slice(1)) : undefined
            m = multiply(m, [ 1, 0, 0, 1, length(el.getAttribute("x"), viewport[0], 0), length(el.getAttribute("y"), viewport[1], 0) ])
            if (target?.localName === "symbol")
                nested(target, el.getAttribute("width"), el.getAttribute("height"))
            else if (target !== undefined)
                walk(target, m, style, depth + 1)
        }
        else if (tag === "image" && style.visible) {
            const href = imageHref(el)
            if (href === null)
                return
            const [ x, y ] = [ length(el.getAttribute("x"), viewport[0], 0), length(el.getAttribute("y"), viewport[1], 0) ]
            const [ w, h ] = [ length(el.getAttribute("width"), viewport[0], 0), length(el.getAttribute("height"), viewport[1], 0) ]
            const corners  = [ [ x, y ], [ x + w, y ], [ x, y + h ], [ x + w, y + h ] ]
                .map(([ px, py ]) => [ m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5] ])
            const xs = corners.map((p) => p[0])
            const ys = corners.map((p) => p[1])
            if (w > 0 && h > 0)
                emit(imageElement(href, files, Math.min(...xs), Math.min(...ys),
                    Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys),
                    [ m[0] < 0 ? -1 : 1, m[3] < 0 ? -1 : 1 ], style.opacity))
        }
        else if (style.visible) {
            const d = pathOf(el)
            if (d === null)
                return
            const width    = style.strokeWidth * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
            const contours = contoursOf(d, m, MAX_TOTAL - points)
            points += contours.reduce((n, c) => n + c.length, 0)

            /*  determine the nesting depth of each contour, within the remaining effort over all shapes  */
            const { depths, effort } = nestingDepths(contours, MAX_NESTING - nesting)
            nesting += effort
            shapeElements(contours, depths, style, width, emit)
        }
    }
    walk(root, ctm, { fill: "black", stroke: "none", strokeWidth: 1, fillOpacity: 1, strokeOpacity: 1,
        opacity: 1, visible: true }, 0)
    return { elements, files }
}

/*  convert a PNG into the image element and file of an Excalidraw scene (at its natural size)  */
const pngToElements = (data: Buffer): { elements: Elem[], files: Record<string, FileData> } => {
    const [ width, height ] = attachmentSize(data, "png")
    const files: Record<string, FileData> = {}
    const image = imageElement(`data:image/png;base64,${data.toString("base64")}`, files,
        0, 0, width, height, [ 1, 1 ], 1)
    return { elements: [ image ], files }
}

/*  inline an SVG image (given as Base64 data URL) as a nested SVG element of a size, as the
    renderers of the PNG and the PDF render no text (the PDF one nothing at all) of an SVG
    image otherwise (null for any other image, or an SVG not parseable)  */
const inlineSvg = (dataURL: string, width: number, height: number): string | null => {
    const m = dataURL.match(/^data:image\/svg\+xml;base64,(.*)$/s)
    if (m === null)
        return null
    try {
        const root = svgRoot(Buffer.from(m[1], "base64").toString("utf8"))

        /*  drop all external references (neither fragment nor data URL), as the PNG renderer
            would load them from the local disk  */
        const all = [ root, ...Array.from(root.getElementsByTagName("*")) ]
        for (const el of all)
            for (const attr of Array.from(el.attributes))
                if ((attr.localName ?? attr.name) === "href" && !/^(?:#|data:)/.test(attr.value))
                    el.removeAttributeNode(attr)
        if (!root.hasAttribute("viewBox") && root.hasAttribute("width") && root.hasAttribute("height"))
            root.setAttribute("viewBox", `0 0 ${pixels(root.getAttribute("width"), width)} ${pixels(root.getAttribute("height"), height)}`)
        root.setAttribute("width",  String(width))
        root.setAttribute("height", String(height))
        root.setAttribute("preserveAspectRatio", "none")
        return new XMLSerializer().serializeToString(root)
    }
    catch (_err: unknown) {
        return null
    }
}

/*  render the elements of a scene (as created here) into an SVG, on the page background with
    the padding of the renderings of Excalidraw (skipping the frames, which Excalidraw does
    not render into its renderings either)  */
const renderSvg = (elements: Elem[], files: Record<string, FileData>): { svg: string, width: number, height: number } => {
    elements = elements.filter((el) => el.type !== "frame")
    const boxes = elements.map((el) => {
        if (el.type !== "line")
            return [ el.x, el.y, el.x + el.width, el.y + el.height ]
        const points = el.points as Point[]
        return [ el.x + Math.min(...points.map((p) => p[0])), el.y + Math.min(...points.map((p) => p[1])),
            el.x + Math.max(...points.map((p) => p[0])), el.y + Math.max(...points.map((p) => p[1])) ]
    })
    const bounds = boxes.length > 0 ? boxes : [ [ 0, 0, 0, 0 ] ]
    const x0     = round(Math.min(...bounds.map((b) => b[0])) - PADDING)
    const y0     = round(Math.min(...bounds.map((b) => b[1])) - PADDING)
    const w      = round(Math.max(1, Math.max(...bounds.map((b) => b[2])) + PADDING - x0))
    const h      = round(Math.max(1, Math.max(...bounds.map((b) => b[3])) + PADDING - y0))
    const color  = (c: unknown): string => c === "transparent" ? "none" : String(c)
    const body   = elements.map((el) => {
        const opacity = el.opacity !== 100 ? ` opacity="${Number(el.opacity) / 100}"` : ""
        if (el.type === "image") {
            const [ sx, sy ] = el.scale as Point
            const tx      = round(el.x + (sx < 0 ? el.width : 0))
            const ty      = round(el.y + (sy < 0 ? el.height : 0))
            const dataURL = files[el.fileId as string].dataURL
            const inline  = inlineSvg(dataURL, el.width, el.height)
            if (inline !== null)
                return `<g transform="translate(${tx} ${ty}) scale(${sx} ${sy})"${opacity}>${inline}</g>`
            const href = dataURL.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;")
            return `<image transform="translate(${tx} ${ty}) scale(${sx} ${sy})" width="${el.width}" height="${el.height}"` +
                ` preserveAspectRatio="none" href="${href}"${opacity}/>`
        }
        const points = el.points as Point[]
        const closed = points.length > 2 && points[0][0] === points[points.length - 1][0]
            && points[0][1] === points[points.length - 1][1]
        const d      = points.map(([ px, py ], i) => `${i === 0 ? "M" : "L"}${round(el.x + px)} ${round(el.y + py)}`).join("")
        return `<path d="${d}${closed ? "Z" : ""}" fill="${closed ? color(el.backgroundColor) : "none"}"` +
            ` stroke="${color(el.strokeColor)}" stroke-width="${String(el.strokeWidth)}"` +
            ` stroke-linecap="round" stroke-linejoin="round"${opacity}/>`
    })
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x0} ${y0} ${w} ${h}">` +
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${BACKGROUND}"/>${body.join("")}</svg>\n`
    return { svg, width: w, height: h }
}

/*  convert the elements and files of a scene into the scene of a page (the Excalidraw JSON text)
    and render the scene into the renderings of the page (PNG and SVG), as only the rich client
    can render scenes with Excalidraw itself, where only embedded images with text need fonts  */
const scenePage = (elements: Elem[], files: Record<string, FileData>): { excalidraw: string, png: Buffer, svg: string } => {
    for (const [ i, el ] of elements.entries())
        el.index = fractionalIndex(i)
    const excalidraw = `${JSON.stringify({ type: "excalidraw", version: 2, source: "https://sketchbook.tools",
        elements, appState: {}, files }, null, 4)}\n`
    const { svg, width, height } = renderSvg(elements, files)
    const zoom  = Math.min(1, MAX_RENDERING / Math.max(width, height))
    const fonts = Object.values(files).some((file) => file.mimeType === "image/svg+xml")
    const png   = new Resvg(svg, { font: { loadSystemFonts: fonts }, fitTo: { mode: "zoom", value: zoom } }).render().asPng()
    return { excalidraw, png, svg }
}

/*  import an SVG or PNG file into a page: convert it into the scene of the page and render it  */
export const importPage = (data: Buffer, format: ImportFormat): { excalidraw: string, png: Buffer, svg: string } => {
    const { elements, files } = format === "png" ? pngToElements(data) : svgToElements(data.toString("utf8"))
    return scenePage(elements, files)
}

/*  the size of an SVG attachment without any size information  */
const ATTACHMENT_SIZE: Point = [ 1024, 768 ]

/*  determine the size of the preview of an SVG or PNG attachment (its natural size)  */
export const attachmentSize = (data: Buffer, format: ImportFormat): Point => {
    if (format === "png") {
        if (data.length < 24 || !data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
            throw new SketchBookError("invalid", "invalid PNG")
        return [ data.readUInt32BE(16), data.readUInt32BE(20) ]
    }
    const root = svgRoot(data.toString("utf8"))
    const vb   = viewBox(root)
    const w    = pixels(root.getAttribute("width"),  vb?.[2] ?? 0)
    const h    = pixels(root.getAttribute("height"), vb?.[3] ?? 0)
    return w > 0 && h > 0 ? [ w, h ] : ATTACHMENT_SIZE
}

/*  a node of the tree of the pieces of an SVG: its element, its path (its position and the
    ones of the groups it is nested in among their drawn siblings), and its children (null for
    a leaf, the element of a piece)  */
export interface SvgNode {
    el:       Element
    path:     number[]
    children: SvgNode[] | null
}

/*  determine the tree of the pieces of an SVG, as cut by the rich client: its drawn elements,
    where all groups ("g" and "a") are descended into, skipping a sole drawn group
    (rejecting an SVG with too many pieces or too deeply nested groups)  */
export const svgTree = (root: Element): SvgNode[] => {
    const drawn = (el: Element): Element[] =>
        Array.from(el.childNodes).filter((child): child is Element => isElement(child)
            && child.namespaceURI === SVG_NS && !SVG_UNDRAWN.includes(child.localName ?? ""))
    const group = (el: Element): boolean => el.localName === "g" || el.localName === "a"
    let nodes   = 0
    const walk  = (el: Element, path: number[]): SvgNode[] => {
        if (path.length > MAX_DEPTH)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_DEPTH} nested groups)`)
        let children = drawn(el)
        while (children.length === 1 && group(children[0]))
            children = drawn(children[0])
        if ((nodes += children.length) > MAX_ELEMENTS)
            throw new SketchBookError("invalid", `SVG too complex (more than ${MAX_ELEMENTS} elements)`)
        return children.map((child, i) => ({ el: child, path: [ ...path, i ],
            children: group(child) ? walk(child, [ ...path, i ]) : null }))
    }
    return walk(root, [])
}

/*  make the preview of an SVG or PNG attachment the sole content of a page: the attachment as a
    locked image element (at its natural size, so it can be drawn over) inside a frame named
    "Attachment", both tagged as the preview, and render the scene into the renderings of the page  */
export const attachmentPage = (data: Buffer, format: ImportFormat): { excalidraw: string, png: Buffer, svg: string } => {
    const size = attachmentSize(data, format)
    const files: Record<string, FileData> = {}
    const dataURL = `data:${format === "png" ? "image/png" : "image/svg+xml"};base64,${data.toString("base64")}`
    const frame: Elem = { ...element("frame", 0, 0, size[0], size[1], 1), strokeColor: "#bbbbbb", strokeWidth: 2,
        name: "Attachment", customData: ATTACHMENT_TAG }
    const image: Elem = { ...imageElement(dataURL, files, 0, 0, size[0], size[1], [ 1, 1 ], 1),
        frameId: frame.id, locked: true, customData: ATTACHMENT_TAG }
    return scenePage([ image, frame ], files)
}
