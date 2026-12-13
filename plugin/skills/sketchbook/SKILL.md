---
name: sketchbook
argument-hint: "[sk:[//<shelf>][/<book>][#<page>|#<alias>]]"
description: >-
    Open a SketchBook book of Excalidraw pages for sketching concepts together
    with the user, and keep the renderings of all its pages in the context. Use
    when the user calls "/sketchbook", wants to "sketch", "handdraw", "draw", or
    "paint" an aspect, or refers to a URI starting with "sk:".
---

SketchBook
==========

The user sketches in the *rich client* (an Excalidraw editor in the browser),
and you *see* the sketches: every page of the opened book is a rendered PNG file
in its book directory. You never draw yourself: the SketchBook MCP tools are
*read-only* towards the page content.

A *sketchbook URI* has the syntax `sk:[//<shelf>][/<book>][#<page>|#<alias>]`,
where the shelf is `temp` (the default: non-persistent, private to this
session), `project` (persistent, shared by all sessions of this project),
`user` (persistent, shared by all projects), or an explicit shelf id `T-<id>`
or `P-<id>` (as in the rich client URLs), an omitted book is the singleton book
`default`, and an all-digit fragment is a page number, otherwise a page alias.
Its canonical form is `sk://<shelf>/<book>[#<page>|#<alias>]`.

The *index* `index.json` of a book lists all its pages in the form `{ "index":
[ { "page": <N>, "alias": <alias>|null, "hash": <sha1>|null }, ... ] }`, where
the page PNG file is `<N>.png` (or `<N>-<alias>.png` with an alias) in the book
directory (the directory of `index.json`), and `hash` is the SHA-1 hash of this
file. It is rewritten on every change of a page, so it always reflects the
current state.

Your agent tool reports changes of a file only if you have written it yourself
before. Hence, the book directory also holds the *watch file*
`index.watch.json`, an identical copy of `index.json`, which is rewritten
together with it, and which you *arm* by reading it with the `Read` tool and
then writing back its unchanged content with the `Write` tool, once only, as
it stays armed afterwards. Never write `index.json` or any page file.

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

Procedure
---------

1.  Set <arg>$ARGUMENTS</arg>. If <arg/> is empty, set <arg>sk://temp/default</arg>.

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
