---
name: sketchbook
description: >-
    Open a SketchBook book of Excalidraw pages for sketching concepts together with the user,
    and keep the renderings of all its pages in the context. Use when the user calls
    "/sketchbook", wants to "sketch" or "draw" an aspect, or refers to a "sk:#N" page.
argument-hint: "[<sketchbook-url>]"
---

SketchBook
==========

The user sketches in the *rich client* (an Excalidraw editor in the browser), and you *see*
the sketches: every page of the opened book is a rendered PNG file in its book directory.
You never draw yourself: the SketchBook MCP tools are *read-only* towards the page content.

A *sketchbook URL* has the syntax `sk:[//<shelf>][/<book>][#<page>|#<alias>]`, where
the shelf is `temp` (the default: non-persistent, private to this session), `project`
(persistent, shared by all sessions of this project), `user` (persistent, shared by all
projects), or an explicit shelf id `T-<id>` or `P-<id>` (as in the rich client URLs), an
omitted book is the singleton book `default`, and an all-digit fragment is a page number,
otherwise a page alias.

The *index* `index.json` of a book lists all its pages in the form
`{ "index": [ { "page": <N>, "alias": <alias>|null, "hash": <sha1>|null }, ... ] }`,
where the page PNG file is `<N>.png` (or `<N>-<alias>.png` with an alias) in the book
directory (the directory of `index.json`), and `hash` is the SHA-1 hash of this file.
It is rewritten on every change of a page, so it always reflects the current state.

Procedure
---------

1.  Call the MCP tool `sketchbook_open` with the argument `url` set to `$ARGUMENTS`, or without
    any argument if `$ARGUMENTS` is empty (i.e., the book `default` of shelf `temp`). It opens the
    book (creating it with an empty first page if missing) and returns a JSON text with the rich
    client `url`, the absolute path `index` of the book's `index.json`, and the absolute paths
    `pages` of all page PNG files, followed by the rendering of every page.

2.  Show the rich client `url` to the user as a clickable link, so they can sketch in the browser.

3.  Read the `index.json` file and every page PNG file with the `Read` tool, so that the
    index and the renderings of all pages are in your context, and remember the index as
    the *previous state*.

4.  For the remainder of the session, never trust an earlier rendering in your context, as the
    user keeps sketching and your agent tool does not reliably report changes of these files.
    Instead, *synchronize* the book whenever `index.json` was reported as changed, the user
    refers to a page like `sk:#N` (or `sk:#<alias>`), or the user refers to the book as a whole:

    -   Read the `index.json` file again with the `Read` tool and compare its entries,
        identified by their page PNG files, against the previous state.

    -   Drop every page PNG file which is no longer listed from your context: disregard
        its earlier rendering from now on.

    -   Read every page PNG file which is newly listed with the `Read` tool.

    -   Read every page PNG file whose `hash` differs from the previous state again with
        the `Read` tool, as its earlier rendering in your context is outdated.

    -   Remember the just read index as the new previous state.
