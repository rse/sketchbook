---
name: sketchbook
argument-hint: "[open] [<uri>] | export <uri> [<file>] | import <uri> <file> | convert [--loop] <uri> [<file>]"
description: >-
    Open a SketchBook book of Excalidraw pages for sketching concepts together
    with the user, and keep the renderings of all its pages in the context, or
    export a page as an SVG, PNG, or PDF file, or import an SVG or PNG file into
    a page, or convert the sketch of a page into a fresh high-fidelity SVG file,
    optionally again on every change of the page. Use when the user calls "/sketchbook", wants to "sketch", "handdraw",
    "draw", or "paint" an aspect, wants to "export", "import", or "convert" a
    sketch, or refers to a URI starting with "sk:".
---

SketchBook
==========

The user sketches in the *rich client* (an Excalidraw editor in the browser),
and you *see* the sketches: every page of the opened book is a rendered PNG file
in its book directory. You never draw into the pages yourself: the SketchBook
MCP tools are *read-only* towards the page content, except for the import of an
image into a page on the explicit request of the user.

A *sketchbook URI* has the syntax `sk:[//<shelf>][/<book>][#<page>|#<alias>]`,
where the shelf is `temp` (the default: non-persistent, private to this
session), `project` (persistent, shared by all sessions of this project),
`user` (persistent, shared by all projects), or an explicit shelf id `T-<id>`
or `P-<id>` (as in the rich client URLs), an omitted book is the singleton book
`default`, and an all-digit fragment is a page number, otherwise a page alias.
Its canonical form is `sk://<shelf>/<book>[#<page>|#<alias>]`. An `@` after the
page (like `sk://user/foo#3@`) addresses the optional *attachment* of the page
(a PNG or SVG image, whose preview is then the sole content of the page).

The *index* `index.json` of a book lists all its pages in the form `{ "index":
[ { "page": <N>, "alias": <alias>|null, "hash": <sha1>|null, "attachment":
"png"|"svg"|null, "blank": <boolean> }, ... ] }`, where
the page PNG file is `<N>.png` (or `<N>-<alias>.png` with an alias) in the book
directory (the directory of `index.json`), `hash` is the SHA-1 hash of this
file, and `blank` marks a page still empty. It is rewritten on every change of a page, so it always reflects the
current state.

Your agent tool reports changes of a file only if you have written it yourself
before. Hence, the book directory also holds the *watch file*
`index.watch.json`, an identical copy of `index.json`, which is rewritten
together with it, and which you *arm* by reading it with the `Read` tool and
then writing back its unchanged content with the `Write` tool, once only, as
it stays armed afterwards. Never write `index.json` or any page file.

Commands
--------

The skill takes a sub-command as the first word of its arguments:

-   `open [<uri>]`: open a book, show its rich client URL, and keep the
    renderings of all its pages in your context (see *Procedure: Open*).
    This is also the default, if the first word is a URI instead.

-   `export <uri> [<file>]`: export a page as its SVG or PNG rendering of the
    rich client, or a page or (without a page) a book as PDF, or the attachment
    of a page (`#<page>@`), into a file, whose extension selects the format (see
    *Procedure: Export*).

-   `import <uri> <file>`: import an SVG or PNG file, whose extension selects
    the format, into a page, replacing its content, or into the attachment of a
    page (`#<page>@`) (see *Procedure: Import*).

-   `convert [--loop] <uri> [<file>]`: convert the sketch of a page into a fresh,
    high-fidelity SVG file, drawn by you from scratch, and with `--loop` again on
    every change of the page, until stopped (see *Procedure: Convert*).

Set <args>$ARGUMENTS</args>. If <args/> is empty, display the following help
<template/> (see *Output*) and stop:

<template>
**SketchBook**: `/sketchbook open   [<sk-uri>]` (*open a book for sketching*)
**SketchBook**: `/sketchbook convert [--loop] <sk-uri> [<name>.svg]` (*convert a page into high-fidelity SVG*)
**SketchBook**: `/sketchbook export  <sk-uri> [<name>.{svg,png,pdf}]` (*export a page or book*)
**SketchBook**: `/sketchbook import  <sk-uri>  <name>.{svg,png}` (*import an image onto a page*)
</template>

If the first word of <args/> is `open`, `export`, `import`, or `convert`, set
<cmd/> to this word and <args/> to the remaining words, else set
<cmd>open</cmd>. Then follow the procedure of <cmd/>.

In the procedure `convert`, first remove the word `--loop` from <args/> and set
<loop>true</loop>, if it is contained, else set <loop>false</loop>.
In the procedures `export`, `import`, and `convert`, set <arg/> and <file/> to
the first and second word of <args/>, and set <uri/> to the canonical form
`sk://<shelf/>/<book/>#<page/>` of <arg/>, where <shelf/> defaults to `temp`,
<book/> to `default`, and <page/> (a page number or alias, keeping a trailing
`@` of an attachment in the procedures `export` and `import`) to `1`. If <arg/> is
empty, ask the user for the URI. Pass <file/> to the MCP tools as an absolute
path, resolved against your working directory.

Output
------

Your agent tool may collapse any text output *between* tool calls into a short
summary, so the user never sees it verbatim. Hence, never output a <template/>
before or between tool calls. Instead, collect the <template/>s of this
procedure while calling the tools, and display them, with their placeholders
filled in, only in the *final response* of the turn, after the last tool call,
exactly in their given order and form, each on its own line. Do not paraphrase,
summarize, or extend them, and output nothing else related to this SketchBook
processing, neither before nor after them.

Procedure: Open
---------------

1.  Set <arg/> to <args/>. If <arg/> is empty, set <arg>sk://temp/default</arg>.

2.  Call the MCP tool `sketchbook_open(uri: "<arg/>")`.

    It accepts the short forms `<book>`, `<shelf>/<book>`, `//<shelf>`, and
    `#<page>` (without `sk:`), opens the book (creating it with an empty first page
    if missing), and returns a JSON text with the canonical sketchbook `uri`
    (`sk://<shelf>/<book>[#<page>|#<alias>]`), the rich client `url`, optionally
    its external `tunnel` URL, and the absolute path `index` of the book's
    `index.json`. Set <uri/>, <url/>, <tunnel/>, and <index/> to the `uri`, `url`,
    `tunnel`, and `index` fields of the returned JSON text.

    Show the URI and the URL (as a clickable link) to the user by displaying the
    following output <template/> in the final response (see *Output*), so they can
    sketch the page contents in the browser, where the second URL line is shown
    only if the `tunnel` field exists:

    <template>
    **SketchBook**: URI ▶ <uri/> (*reference*)
    **SketchBook**: URL ▶ <url/> (*editor, direct*)
    **SketchBook**: URL ▶ <tunnel/> (*editor, tunnel*)
    </template>

3.  Read the watch file `index.watch.json` (the copy of <index/>) with the `Read` tool,
    and write back its unchanged content with the `Write` tool, then read every
    page PNG file it lists (`<N>.png` or `<N>-<alias>.png` in the directory of
    `index.json`) with the `Read` tool, so that the index and the renderings of all
    pages are in your context, and remember the index as the *previous state*.

    Only if these files cannot be read directly (e.g., as your agent tool has no
    access to the local path <index/>), call the MCP tool `sketchbook_read(uri:
    "<uri/>")` instead, which returns the index followed by the rendering of every
    page, and skip arming the watch file. Without it, no changes get reported, so
    in step 4 re-read the book (or a single page <n/> via `sketchbook_read(uri:
    "sk://<shelf>/<book>#<n/>")`) with this tool whenever the user refers to it.

4.  For the remainder of the session, never trust an earlier rendering in your
    context, as the user keeps sketching. Instead, *re-synchronize* the book
    whenever `index.watch.json` (or `index.json`) was reported as changed, the user
    refers to a page like `sk:#N` (or `sk:#<alias>`), or the user refers to the
    book as a whole:

    -   Take the current index from the reported change of `index.watch.json`. Only if
        no change was reported since you last read it, or the reported change does not
        show its whole content (from line 1 to the closing `}`), read `index.watch.json`
        again with the `Read` tool. Compare its entries, identified by their page PNG files,
        against the *previous state*.
        Report the re-reading to the user by displaying the following output <template/>:

        <template>
        **SketchBook**: URI ▶ <uri/> ▷ *re-synchronized*
        </template>

    -   Read every page <n/>'s PNG file which is newly listed with the `Read`
        tool. Report this with the following output template:

        <template>
        **SketchBook**: URI ▶ <uri/>, page <n/> ▷ *added*
        </template>

    -   Read every page <n/>'s PNG file whose `hash` differs from the previous
        state again with the `Read` tool, as its earlier rendering in your context
        is outdated. Report this with the following output template:

        <template>
        **SketchBook**: URI ▶ <uri/>, page <n/> ▷ *updated*
        </template>

    -   Drop every page <n/>'s PNG file which is no longer listed from your
        context: disregard its earlier rendering from now on. Report this with the
        following output template:

        <template>
        **SketchBook**: URI ▶ <uri/>, page <n/> ▷ *removed*
        </template>

    -   Remember the just read index as the new *previous state*. Do not arm the
        watch file `index.watch.json` again: arming it once in step 3 suffices.

    Display these reports in the final response of the turn (see *Output*).

Procedure: Export
-----------------

1.  If <file/> is empty, set <file/> to `<book/>-<page/>.svg`. Set <format/> to
    the lower-cased extension of <file/>, which has to be `svg`, `png`, or `pdf`,
    else report the unsupported file to the user and stop. For `pdf` and an
    <arg/> without a page, drop the page from <uri/>, to export the whole book.
    For an attachment (<page/> ending with `@`), which is exported in its own
    format regardless of <format/>, take the extension of an empty <file/> from
    the `attachment` field of the page in `index.json` instead.

2.  Call the MCP tool `sketchbook_export(uri: "<uri/>", format: "<format/>",
    output: "<file/>")`, which writes the export into the local file <file/>. If
    it fails, report its error to the user and stop.

    Only if it fails as it requires the stdio bridge `sketchbook mcp` (e.g., for
    a remote MCP connector), call it again without `output` for `svg`, and write
    the SVG text of the returned resource into <file/> with the `Write` tool.

3.  Display the following output <template/> in the final response (see
    *Output*), where <FORMAT/> is the upper-cased <format/>:

    <template>
    **SketchBook**: URI ▶ <uri/> (*reference*)
    **SketchBook**: <FORMAT/> ▶ <file/> (*export*)
    </template>

Procedure: Import
-----------------

1.  If <file/> is empty, ask the user for the file. If <arg/> has no page, ask the
    user for the page, as the import irreversibly replaces its content. Set
    <format/> to the lower-cased extension of <file/>, which has to be `svg` or
    `png`, else report the unsupported file to the user and stop.

2.  Call the MCP tool `sketchbook_import(uri: "<uri/>", input: "<file/>")`, which
    reads the local file <file/> and replaces the content of the page by it (an
    SVG converted into native Excalidraw shapes), or, for an attachment (<page/>
    ending with `@`), stores it as the attachment of the page, whose preview then
    replaces the content of the page. If it fails, report its error
    to the user and stop.

    Only if it fails as it requires the stdio bridge `sketchbook mcp` (e.g., for
    a remote MCP connector), read an `svg` file with the `Read` tool, and call it
    again with `data` (the SVG text) and `format: "svg"` instead of `input`.

3.  Display the following output <template/> in the final response (see
    *Output*), where <FORMAT/> is the upper-cased <format/>:

    <template>
    **SketchBook**: URI ▶ <uri/> (*reference*)
    **SketchBook**: <FORMAT/> ◀ <file/> (*import*)
    </template>

    If the book is opened (see *Procedure: Open*), its re-synchronization
    reports the updated page as usual.

Procedure: Convert
------------------

1.  If <file/> is empty, set <file/> to `<book/>-<page/>.svg`.

    If <loop/> is `true`, call the MCP tool `sketchbook_open(uri: "<uri/>")`, set
    <index/> to the `index` field of its returned JSON text, and set <watch/> to
    `sk://<shelf>/<book>#<page/>` with the `shelf` and `book` fields of it (the
    explicit shelf id, as the CLI has no session of its own). Read <index/> with the
    `Read` tool, and set <hash/> to the `hash` of the entry of <page/> (by its `page`
    number or `alias`), or `none` if it is `null`. If your agent tool has no shell,
    or <index/> is not accessible locally, report that looping is not supported to
    the user and set <loop>false</loop>.

2.  Call the MCP tool `sketchbook_read(uri: "<uri/>")`, which returns the
    current rendering of the page. Never pass `scene: true`, as the scene of a
    sketch easily exceeds the MCP output limit, and never read or parse the
    page file. Never rely on an earlier rendering in your context.

3.  Comprehend the sketch from its rendering alone: its visual intent, and the
    positions, sizes, colors, texts, and connections of its elements, where you
    interpret hand-drawn strokes by their meaning (e.g., handwriting as text,
    scribbled outlines as boxes, scribbled fills as solid fills).

4.  Write a fresh, self-contained, high-fidelity SVG file <file/> from scratch with
    the `Write` tool, which preserves the layout, proportions, colors, and all texts of
    the sketch, but replaces its hand-drawn strokes by clean geometry: straight and
    orthogonal lines, aligned and equally sized boxes, arrowheads via markers,
    real `<text>` elements in a sans-serif font stack (centered in their shapes),
    a `viewBox` of the aspect ratio of the sketch, and a white background.

5.  If your agent tool has a shell with an SVG rasterizer (e.g., `ase util rasterize`,
    `rsvg-convert`, etc), rasterize <file/> into a scratch PNG file <tmp/> (for this, use
    `ase util rasterize -f png -o "<tmp/>" "<file/>"`, or `rsvg-convert -f png -o "<tmp/>"
    "<file/>"`), read it with the `Read` tool, compare it against the rendering of the page,
    fix every deviation (e.g., missing elements, overlapping texts, or detached arrows) in
    <file/>, and finally remove the scratch file. Then display the following output <template/>
    in the final response (see *Output*), where the third line is shown only if <loop/>
    is `true`:

    <template>
    **SketchBook**: URI ▶ <uri/> (*reference*)
    **SketchBook**: SVG ▶ <file/> (*conversion*)
    **SketchBook**: URI ▶ <uri/> ▷ *watching* (*re-converts on every change*)
    </template>

6.  If <loop/> is `true`, wait for the next change of the page:

    -   Run the shell command `sketchbook await --delay 2 --hash "<hash/>" "<watch/>"`,
        which ends once the page differs from the state <hash/> and then stayed
        unchanged for 2 seconds. Run it in the background, if your agent tool
        re-invokes you on its end (e.g., the `run_in_background` of the `Bash` tool of
        Claude Code), meanwhile serving other requests of the user. Else run it in the
        foreground with the longest possible timeout, re-running it on every timeout.

    -   On its end, if its output reports `(removed)` (exit code 2), report that the
        page was removed to the user and end the loop. If it reports `(changed)`, set
        <hash/> to the hash of its `SHA1` output line and continue with step 2,
        re-converting the page into <file/>. On an error, report it and end the loop.

    The loop also ends when the user asks to stop it. On its end, terminate a still
    running `sketchbook await` command.

