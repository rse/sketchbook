---
name: sketchbook
description: >-
    Open a SketchBook book of Excalidraw pages for sketching concepts together with the user,
    and keep the renderings of all its pages in the context. Use when the user calls
    "/sketchbook", wants to "sketch" or "draw" an aspect, or refers to a "sketchbook:#N" page.
argument-hint: "[<sketchbook-url>]"
---

SketchBook
==========

The user sketches in the *rich client* (an Excalidraw editor in the browser), and you *see*
the sketches: every page of the opened book is a rendered PNG file in its book directory.
You never draw yourself: the SketchBook MCP tools are *read-only* towards the page content.

A *sketchbook URL* has the syntax `sketchbook:[//<shelf>][/<book>][#<page>|#<alias>]`, where
the shelf is `temp` (the default: non-persistent, private to this session), `project`
(persistent, shared by all sessions of this project), `user` (persistent, shared by all
projects), or an explicit shelf id `T-<id>` or `P-<id>` (as in the rich client URLs), an
omitted book is the singleton book `default`, and an all-digit fragment is a page number,
otherwise a page alias.

Procedure
---------

1.  Call the MCP tool `sketchbook_open` with the argument `url` set to `$ARGUMENTS`, or without
    any argument if `$ARGUMENTS` is empty (i.e., the book `default` of shelf `temp`). It opens the
    book (creating it with an empty first page if missing) and returns a JSON text with the rich
    client `url`, the absolute path `index` of the book's `index.txt` (its page count), and the
    absolute paths `pages` of all page PNG files, followed by the rendering of every page.

2.  Show the rich client `url` to the user as a clickable link, so they can sketch in the browser.

3.  Attach the `index.txt` file and every page PNG file to your context, by reading each of
    them with the `Read` tool (the equivalent of mentioning `@<path>`), so that you are notified
    whenever they change.

4.  For the remainder of the session, keep the sketches in your context without being asked:

    -   Whenever `index.txt` changes (the user added or removed pages), list the PNG files of the
        book directory (the directory of `index.txt`) and read every page PNG file you have not
        read yet.

    -   Whenever a page PNG file changes, its new rendering is already reported to you.

    -   Whenever the user refers to a page like `sketchbook:#N` (or `sketchbook:#<alias>`), use
        the rendering of its page PNG file `<N>[-<alias>].png` of the book directory, which is
        already in your context, or read it with the `Read` tool if it is not.

