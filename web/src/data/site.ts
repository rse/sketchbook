/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

/*  central site configuration for the SketchBook website.
    Trimmed to the handful of values a single static landing page actually
    needs. The `url` is also the Astro `site` of `etc/astro.config.mjs`, which
    can be overridden there through the `SITE_URL` environment variable.  */
export const site = {
    name:        "SketchBook",
    title:       "SketchBook - Easy Concept Sketching",
    tagline:     "Easy Sketching Your Concepts",
    description: "The opinionated tooling of Dr. Ralf S. Engelschall for easy sketching your concepts.",
    url:         "https://sketchbook.tools",
    author:      "Dr. Ralf S. Engelschall",
    email:       "rse@engelschall.com",
    repo:        "https://github.com/rse/sketchbook",
    npm:         "https://www.npmjs.com/package/@rse/sketchbook",

    /*  steel-blue signal color, used for the browser toolbar tint on mobile,
        out of which the `--brand-*` scale in `styles/theme.css` is spread.  */
    themeColor:  "#336699"
} as const

