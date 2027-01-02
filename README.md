<picture>
<source media="(prefers-color-scheme: dark)"
    srcset="https://raw.githubusercontent.com/rse/sketchbook/master/etc/sketchbook-logo-dark.svg"/>
<img src="https://raw.githubusercontent.com/rse/sketchbook/master/etc/sketchbook-logo-light.svg"
    width="400" align="right" alt=""/>
</picture>

SketchBook
==========

**Easy Sketching Your Concepts**

[sketchbook.tools](https://sketchbook.tools)

[![github (author stars)][badge-stars]](https://github.com/rse)
[![github (author followers)][badge-followers]](https://github.com/rse)
<br/>
[![github (project license)](https://img.shields.io/github/license/rse/sketchbook?logo=github&label=project%20license&color=%233377aa)](https://github.com/rse/sketchbook/blob/master/LICENSE.txt)
[![github (project release)](https://img.shields.io/github/v/release/rse/sketchbook?logo=github&label=project%20release&color=%233377aa)](https://github.com/rse/sketchbook)
<br/>
[![github (project stars)](https://img.shields.io/github/stars/rse/sketchbook?logo=github&label=project%20stars&color=%233377aa)](https://github.com/rse/sketchbook)

[badge-stars]:
    https://img.shields.io/github/stars/rse?logo=github&label=author%20stars&color=%233377aa
[badge-followers]:
    https://img.shields.io/github/followers/rse?label=author%20followers&logo=github&color=%234477aa

About
-----

**SketchBook** is a handy tool of renowned and prolific author *Dr. Ralf S. Engelschall* for easy
sketching your concepts and ideas for use in an AI agent session.

**SketchBook** provides an ordered set of sketchbook pages between you and your AI agent: you sketch
on the pages in an [*Excalidraw*](https://excalidraw.com)-based user interface in the browser, and
the AI agent sees every page as a rendered image &mdash; always up-to-date, without any copy & paste
of screenshots. The pages are saved automatically while you sketch, all browsers on the same book
stay in sync, and a QR-Code can bring a book onto your touch device for advanced sketching with a
pencil. All books live on shelves: temporary per agent session, persistent per project, or persistent
per user.

**SketchBook** ships with a Command-Line Interface (CLI), a TypeScript Application Programming
Interface (API), and a Model-Context-Protocol (MCP) interface &mdash; so humans, programs, and
AI agents all reach the same functionality. **SketchBook** plugs into *Claude Code*, *GitHub
Copilot CLI*, or *OpenAI Codex CLI* as a skill and MCP server based plugin, where the skill command
`/sketchbook open` opens a sketchbook and keeps its pages in the context of the agent, while
`/sketchbook export`, `/sketchbook import`, and `/sketchbook convert` exchange pages with SVG,
PNG, and PDF files. Through a tunnel
and a token, even remote agents (like the *Claude* plugin for *PowerPoint*) can join.

Sketchbooks
-----------

### Sketchbook URI

A book is addressed by a *sketchbook URI* of the syntax `sk:[//<shelf>][/<book>][#<page>]`. An
omitted `<book>` is the singleton book `default`, an all-digit `<page>` is a 1-based page number
(default: `1`), otherwise an alias. Book names and aliases have to match the regular expression
`^[a-z][a-z0-9_-]{0,63}$`, and aliases are unique per book. Pages are *positions*: deleting or
moving a page renumbers the pages after it, so only aliases are stable references. A book always has
at least one page, as opening a missing or empty book creates an empty page `1`.

The canonical form of a sketchbook URI is `sk://<shelf>/<book>[#<page>]`. The `sk:` prefix is
optional, and the unambiguous short forms `<book>`, `<shelf>/<book>`, `//<shelf>`, and `#<page>`
are accepted, too: e.g., `foo` is `sk://temp/foo`, `user/foo` is `sk://user/foo`, `//user` is
`sk://user/default`, and `#1` is `sk://temp/default#1`.

Every page can carry an optional *attachment*: a PNG or SVG image, addressed by appending `@` to
the page, as in `sk://user/foo#3@` or `sk://user/foo#cover@`. Setting an attachment makes its
*preview* the sole content of the page: the image (locked, so it can be drawn over) inside an
Excalidraw frame named `Attachment`, both tagged as the preview. The attachment follows its page
on renumbering, aliasing, moving, cloning, and deletion.

*Explode* in the attachment popup of the rich client cuts the preview of an SVG attachment into
its pieces (its drawn elements, down into all its groups): one image per piece, at its original
place and in its original stacking order, nested into Excalidraw groups like the groups of the
SVG. A click moves a whole group, and each double-click into it reaches one level deeper, down to
a single piece. Only a background covering the whole preview stays locked.

### Shelf Identifiers

A book lives on exactly one *shelf*, as the directory `<shelf-dir>/books/<book>/`:

-   generated `T-<id>`: a *temporary* shelf, non-persistent, one per *session* (one `sketchbook mcp`
    bridge, one CLI invocation, or `T-REMOTE` for requests without a session, like the remote
    MCP connector), all removed when the service stops.
-   generated `P-<id>`: a *project* shelf, persistent in `<git-root>/.sketchbook/` of a working copy,
    whose stable id is derived from its directory and registered in `~/.sketchbook/projects.json`.
-   fixed `user`: the *user* shelf, persistent in `~/.sketchbook/`.

Session and project ids are 8 upper-case letters and digits. Besides these explicit shelf ids, a
sketchbook URI accepts the keywords `temp` (the temporary shelf of the own session, the default in
*Claude Code*), `project` (the project shelf of the own working copy, the default of the CLI inside
a *Git* working copy), and `user` (the default of the CLI otherwise), which the service resolves
into the explicit shelf ids of the user interface URLs.

### Book Storage Format

A page `<n>` is stored as the Excalidraw JSON file `<n>.excalidraw` plus its renderings `<n>.png`
and `<n>.svg` and its optional attachment `<n>@.png` or `<n>@.svg` (or `<n>-<alias>.*` when an
alias was set for the page), and the book directory holds the index `index.json` of all pages, in
the form `{ "index": [ { "page": <n>, "alias": <alias>|null, "hash": <sha1>|null, "attachment":
"png"|"svg"|null, "blank": <boolean> }, ... ] }`, whose SHA-1 hashes of the renderings let
agents detect added, removed, and changed pages, and whose `blank` flags mark the pages with the
rendering of an empty page. Its identical copy `index.watch.json` is rewritten
together with it, as an agent like *Claude Code* reports external changes only for files it has
written itself before.

Installation
------------

```bash
# install SketchBook program
$ npm install -g @rse/sketchbook

# hook SketchBook MCP server into Claude Code CLI
$ sketchbook setup install
```

Usage
-----

### CLI

```bash
$ sketchbook open [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>]
    [--[no-]open] [--json] [<sketchbook-uri>]
```

The `open` command opens the book `<sketchbook-uri>` (default shelf:
`project` inside a Git working copy, else `user`) in the rich client: it reaches the service
like the `mcp` command (starting it on the fly), prints the canonical sketchbook URI
(`SketchBook: URI ▶ <uri>`) and the rich client URL (`SketchBook: URL ▶ <url>`), plus, while
the service has an established tunnel, the rich client URL through it in a second `URL` line,
and opens the first URL in the default browser unless `--no-open` is given. With `--json`, it
prints them instead as JSON `{ "uri": <uri>, "url": { "direct": <url>, "tunnel": <url>|null } }`.

With `--project-dir`, the shelf `project` of a local service is pinned to the directory `<dir>`,
instead of `<git-root>/.sketchbook/` of the working directory (also outside a Git working copy),
as by all commands which reach the service like the `open` command, e.g. for other tools.

Like the `version` command, it finally warns about a newer version (on stderr), as known from
the cached background check.

```bash
$ sketchbook create [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] [--json] <sketchbook-uri>
```

The `create` command explicitly pre-creates the book of `<sketchbook-uri>` with its first empty
page, or, for a URI with a page, the empty page `#<page>` (only the next page after the last one)
or `#<alias>` (appended as the next page), creating a missing book along with it.

An existing book or page is kept untouched. It reaches the service like the `open` command and
prints the canonical sketchbook URI, marked `(created)` or `(existing)`, or with `--json` as JSON
`{ "uri": <uri>, "created": <boolean> }`, without opening the rich client.

```bash
$ sketchbook info [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] [--json] <sketchbook-uri>
```

The `info` command checks, without any side effect, whether the book of `<sketchbook-uri>` or,
for a URI with a page, its page `#<page>` or `#<alias>` exists. It reaches the service like the
`open` command and exits with `0` for an existing, `1` for a missing book or page, and `2` on an
error (like an invalid book name), e.g. for checks by other tools.

It prints the canonical sketchbook URI, marked `(missing)` or `(existing)` with the shelf id and
the numbers of pages and attachments, or with `--json` as JSON `{ "uri": <uri>, "exists":
<boolean>, "shelf": <id>, "created": <ms>, "modified": <ms>, "pages": <n>, "attachments": <n>,
"index": [ ... ], "page": { "page": <n>, "alias": <alias>|null, "attachment": "png"|"svg"|null }
}`, where the fields after `exists` require an existing book, `index` holds the entries of its
`index.json` (see *Book Storage Format*), and `page` requires an existing page.

```bash
$ sketchbook export [-f|--format png|svg|pdf] [-o|--output <file>] [--json]
    [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] <sketchbook-uri>
```

The `export` command exports the page `#<page>` of `<sketchbook-uri>` as PNG, SVG, or PDF
(default), or, for a URI without a page, all pages of the book as one multi-page PDF. It
reaches the service like the `open` command and writes the export into `<file>` (default:
`<book>[-<page>].<format>`, or stdout for `-`), printing the canonical sketchbook URI.
For `#<page>@`, it exports the attachment of the page in its own format, ignoring `--format`
(default file: `<book>-<page>@.<png|svg>`).

With `--json` (requiring `--format svg`), it instead exports the SVG rendering of the page, or,
for a URI without a page, of all pages of the book, together with their index entries as JSON
`[ { "page": <n>, "alias": <alias>|null, "hash": <sha1>|null, "blank": <boolean>, "svg": <svg>
}, ... ]` (default file: stdout), e.g. for other tools taking over the pages of a book at once.

```bash
$ sketchbook import [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] <sketchbook-uri> <file>
```

The `import` command replaces the content of the page `#<page>` of `<sketchbook-uri>` with the
SVG or PNG image `<file>` (`*.svg` or `*.png`), like the import button of the rich client.

A PNG becomes an image element. An SVG is converted into native Excalidraw shapes: filled outlines
become filled polylines (holes filled with the page background), strokes become polylines, and
embedded images become image elements. It reaches the service like the `open` command and prints
the canonical sketchbook URI.

For `#<page>@`, it instead stores `<file>` as the attachment of the page, whose preview then
becomes the sole content of the page. The commands `open`, `create`, `info`, `remove`, and `await` reject
such a URI.

```bash
$ sketchbook remove [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] <sketchbook-uri>
```

The `remove` command irreversibly removes the page `#<page>` of `<sketchbook-uri>` (renumbering
the pages after it, where the only page of a book cannot be removed), or, for a URI without a
page, the entire book with all its pages. It reaches the service like the `open` command and
prints the canonical sketchbook URI.

```bash
$ sketchbook share [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] [-m|--mode read-only|read-write]
    [-g|--grant ai] [-L|--label <label>] [-t|--ttl <duration>]
    [-r|--revoke <id>] [<sketchbook-uri>]
```

The `share` command creates a share of the book of `<sketchbook-uri>` in the mode `<mode>`
(default: `read-only`), with the grant of the AI generation for a `read-write` share only (default:
none), naming the guest `<label>` (default: `anonymous`), valid for `<duration>` (`<n>[smhd]`,
default: `7d`, at most `30d`), and prints its links (carrying the ticket `S-<id>`) below the direct
and tunnel URLs of the service. With `--revoke`, it revokes the share `<id>` instead. The `access`
command lists the shares of a book. Sharing requires a service with a token (given or
generated). It reaches the service like the `open` command.

```bash
$ sketchbook access [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] [<sketchbook-uri>]
```

The `access` command prints the access URLs of the running service: the URLs of the dashboard of
the rich client (carrying a fresh ticket with a token) and of the MCP endpoint locally (or at the
given `<url>`), directly (unless through a loopback address), and through the tunnel, but never the
token (only the file of a generated one of the local service). An enabled, but not established
tunnel is awaited up to 5 seconds, and else reported as not established yet.

For the book of `<sketchbook-uri>`, it also prints its canonical URI, its editor URLs, and its
shares with their links. On an interactive terminal with colors and Unicode support, it finally shows the
QR-Codes of the direct and tunnel dashboard (or editor) URLs, side by side or among each other, as
it fits. It reaches the service like the `open` command, but never starts the local service.

```bash
$ sketchbook await [-d|--delay <seconds>] [--hash <sha1>] [-s|--service local|<url>]
    [-k|--token <token>] [-a|--addr <addr>] [-p|--port <port>] [--project-dir <dir>] <sketchbook-uri>
```

The `await` command waits until the page `#<page>` of `<sketchbook-uri>` (or, without a page, the
book) changed, and then until it stayed unchanged for `--delay` seconds (default: 2). The change is
relative to the state `--hash` (the page `hash` of `index.json`, or the SHA-1 of `index.json` for a
book), else to the state at its start. It observes the change events of the service and prints
the canonical sketchbook URI and the new state hash, or exits with code 2 on a removal.

```bash
$ sketchbook version [-c|--[no-]check]
```

The `version` command prints the version of **SketchBook** and warns about a newer one in the
NPM registry, as known from a cached background check or, with `--check`, a direct check.

```bash
$ sketchbook mcp [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>]
    [-T|--[no-]tunnel] [-S|--tunnel-server <server>] [-N|--tunnel-name <name>]
    [-H|--tunnel-header <header>] [--tunnel-token <token>]
```

The `mcp` command serves the commands as MCP tools over stdio, by
bridging them to the backing service on `<addr>:<port>`. If the service
is not running, it starts it detached on the fly (with an inactivity
timeout of 30 minutes, logging into `~/.sketchbook/service-<port>.log`).
The tunnel options are passed through to such a started service only,
so they have no effect on an already running service (a warning notes
an unhonored `--tunnel` or `--token`, to be applied through `service
restart`). Each bridge binds its session to the project of its working
directory (or to none, outside a Git working copy), proven by the local
key `~/.sketchbook/service-<port>.key` of the service. With `--service
<url>` (default: `local`), it instead bridges to a remote service at
the base URL `http[s]://<server>[:<port>][/<path>]`, i.e., to its
`<path>/mcp` endpoint. With `--token` (default: environment variable
`SKETCHBOOK_TOKEN`), it authenticates against the service, and passes
the token on to a locally started service. Each bridge is a session of its own.
For a remote service, it mirrors the `index.json` (plus `index.watch.json`)
and page PNG files of every opened book into
`<tmpdir>/sketchbook-<session>/<shelf>/<book>/`, keeps them
current through `/api/events`, lets `sketchbook_open` return the mirrored
`index.json`, and removes the mirror of a removed book, and all of it on exit.

```bash
$ sketchbook service start [-f|--[no-]foreground] [-q|--[no-]quiet] [-v|--[no-]verbose]
    [-a|--addr <addr>] [-p|--port <port>] [-t|--timeout <seconds>]
    [-T|--[no-]tunnel] [-S|--tunnel-server <server>] [-N|--tunnel-name <name>]
    [-H|--tunnel-header <header>] [--tunnel-token <token>]
    [-k|--token <token>] [-C|--tls-cert <file>] [-K|--tls-key <file>]
    [-L|--[no-]letsencrypt] [-D|--letsencrypt-domain <domain>]
    [--temp-dir <dir>] [--user-dir <dir>] [--project-dir <dir>]
    [--agent claude|codex|copilot] [--frame-ancestor <origin>]
```

The `service start` command starts the backing service detached (logging into
`~/.sketchbook/service-<port>.log`), succeeding also if it is already running,
or, with `--foreground`, runs it in the foreground, logging to the terminal.
Unless in the foreground, `service start` and `service restart` print only a status line of the
service process, and with `--verbose` also its access URLs and QR-Codes like the `access` command
(the tickets of the URLs valid for 10 minutes), where with `--tunnel` they await the tunnel of a
started service up to 10 seconds before, and note a tunnel absent from an already running service
(to be applied through `service restart`, else warned about without `--verbose`).
The service listens for HTTP on
`<addr>:<port>` (default: `127.0.0.1:41234`). It provides the endpoint
`GET /probe` for identifying the service, the MCP tools over Streamable HTTP at
`/mcp`, the rich client at `/`, and its CRUD API at `/api`. With `--timeout`,
it stops itself after that many seconds of inactivity (default: `0`, i.e., never),
where a connected rich client counts as activity. It records its process ID in
`~/.sketchbook/service-<port>.pid`.

With `--quiet`, `service start`, `service restart`, and `service stop` print only errors: neither
their status line, URLs, QR-Codes (even with `--verbose`), and tunnel notes, nor (in the
foreground) the log messages
below errors, while a detached service still logs fully into its log file.

With `--temp-dir`, `--user-dir`, and `--project-dir`, the service takes the directories of the
temporary shelves (default: a unique temporary directory, removed when the service stops), of
the user shelf (default: `~/.sketchbook/`), and of the shelf `project`. Without
`--project-dir`, each local session binds its own `<git-root>/.sketchbook/`, otherwise the
given directory serves all sessions (e.g. `--project-dir docs/sketch`).

The rich client refuses to be framed by foreign websites (against clickjacking). With the
repeatable `--frame-ancestor <origin>` (default: environment variable `SKETCHBOOK_FRAME_ANCESTORS`,
with origins separated by whitespace or commas), the service allows the given origins
`http[s]://<host>[:<port>]` to embed it in an `iframe` (e.g. `--frame-ancestor http://127.0.0.1:*`),
where `<host>` may be `*` or `*.<domain>` and `<port>` may be `*`.

With the query parameter `embed` in its URL (e.g. `http://127.0.0.1:7273/?embed#/temp/foo/1`),
the rich client stays pinned to its book: it hides the ways to the dashboard (logo and "Exit
Book" button) and leads any other route back to its book (except for a renaming of the book).
This merely guides the user of an embedding tool, it is no access restriction.
With the query parameter `theme=light` resp. `theme=dark` (e.g. `?embed&theme=dark`), the rich
client starts in this color theme, instead of the one chosen before or preferred by the browser.

An embedded rich client talks to its embedding page by `window.postMessage`, with all messages
tagged `{ sketchbook: 1, type, ... }`: it sends the events `ready` (once it serves requests),
`dirty` (`page`, on the first unsaved change), `saved` (`page`), and `error` (`page`, `message`),
and it answers the request `flush` (`id`), which saves a pending change right away, with
`flushed` (`id`, `ok`, and on failure `message`) once all is saved, e.g. before the embedding
page removes the frame (as the rich client otherwise saves only after 1 second of inactivity).

**CAUTION:** The wildcard origins `https://*`, `https:`, and `*` allow *any* website of that
scheme to frame the rich client, i.e., they turn off the protection against clickjacking, where a
foreign website lets the user unknowingly act in the rich client (e.g. delete pages or create shares).

With `--agent` (default: `claude`), the service takes the AI agent tool of the *AI mode* of the
rich client, which is enabled only if this tool is found in the `$PATH` on its start. The AI
button (a magic wand) of the editor then opens a popup with a *Style* (example images, the
built-in ones plus own SVG or PNG images of up to 1 MB, uploaded, renamed, and removed there,
and kept in the browser storage for all books), a
*Theme* (an `@rse/mrcs` color ramp specification, picked from the pre-defined themes
"RSE blue/brown" (the default `grey:#808080/8,blue:#336699+5-5/8,brown:#336699^+5-5/8`),
"msg red/petrol", and "NVIDIA green", and refinable), a *Model* (per agent tool, with
suggestions, empty for `auto`), an *Effort* (`auto`, `low` (the default), `medium`, or `high`),
and a *Prompt*, remembered per book, where `auto` takes the default of the agent tool.
*Re-Generate* (current page) and *Generate* (new page appended) run the agent headless
(`claude -p`, `codex exec`, or `copilot -p`, limited to reading and writing the files of a
temporary directory, never reading any `.env` file, and without the customizations of the user)
on the attachment of the page (the source, if any), the style example, the theme, and the PNG
rendering of the current page (the delta, where everything drawn in red `#ff0000` is a refinement
instruction), and store the
resulting SVG as the attachment and sole content of the page, where the agent wraps every logical
unit (like a box with its label) into its own group. Its preview is already cut into its pieces,
reassembled as a group inside its frame: a drag moves the whole group, and its nested groups
and pieces move alone after double-clicks into it (or after *Explode*, which removes the
outermost group). The next generation takes moved, resized, duplicated, and removed pieces and
groups into account, passed to the agent as exact layout changes of the elements of the SVG.
This way, a concept is refined step by step: sketch, generate, move pieces around
or draw red refinements onto the result, generate again.

With `--tunnel`, the service additionally exposes itself to external
clients through a [pipenet](https://github.com/punkpeye/pipenet) tunnel
on the tunnel server `<server>` (default: `pipenet.dev`), optionally
under the requested tunnel name `<name>`, and logs the assigned public
URL. With `--tunnel-header` (repeatable, default: environment variable
`SKETCHBOOK_TUNNEL_HEADER`, with one header per line), it sends the HTTP headers
`<name>: <value>` with the tunnel registration. With `--tunnel-token` (default: environment
variable `SKETCHBOOK_TUNNEL_TOKEN`), it sends the token of an own tunnel server of
`sketchbook tunnel`, as `Authorization: Bearer <token>`, overriding such a given header, as
pipenet itself does not authenticate. All endpoints are reachable through it, where `/mcp` and
`/api` always require the token (see below). A failed tunnel is
re-established automatically, and the re-opening of its dropped connections is throttled
(spaced by a gap growing up to 10 seconds), to not flood the service. The tunnel probes
itself end-to-end every 10 seconds (first 2 seconds after its establishment), to stay alive and
to be re-established once the tunnel server has forgotten it (e.g., right after a restart).
If just the local DNS does not resolve its host name, this is logged once and the tunnel is kept.

The tunnel can also be enabled or disabled by the environment variable `SKETCHBOOK_TUNNEL=true` or
`SKETCHBOOK_TUNNEL=false`, and its server and requested name be set by `SKETCHBOOK_TUNNEL_SERVER`
and `SKETCHBOOK_TUNNEL_NAME`, instead of by `--tunnel` or `--no-tunnel`, `--tunnel-server`, and
`--tunnel-name`. The options override the variables, which also apply to a service started on the
fly by `open` or `mcp`.

With `--token` (default: environment variable `SKETCHBOOK_TOKEN`), the
endpoints `/mcp` and `/api` accept remote requests, but require the token as
`Authorization: Bearer <token>`. The rich client URLs (and QR-Codes) carry a ticket
instead, reusable for 10 minutes, which the rich client redeems at `POST /api/login` for an
`HttpOnly` session cookie on `/api` (also authenticating the WebSocket `/api/events`), and removes
from its URL. A new ticket can be requested at `POST /api/ticket`.

Without `--token`, a service exposed through its tunnel or on an address other than a loopback
one generates a token once into `~/.sketchbook/service-<port>.token` (readable only by the user),
and reports this file with its URLs, for configuring remote MCP clients. Local clients of the
user (CLI and bridge) instead authenticate with the local key of the service.

Failed authentications by a token given with `--token` are throttled globally (as all tunnel
requests come from a loopback address): after a burst of 20, only 10 per minute are checked, the
others are rejected with HTTP status `429`, which limits guessing the token, but meanwhile also
rejects the valid token (not tickets, session cookies, and the local key). A generated token is
never throttled, as it cannot be guessed, so its use cannot be locked out by bogus attempts.

A service with a token also offers shares of single books, created (with mode, AI grant, and
label), shown (QR-Codes, link copied), and revoked in the book information popup of the rich
client, through the `share` command, or at `/api/shares`, and kept in
`~/.sketchbook/service-<port>.shares`. Its link carries the ticket `S-<id>`, redeemed for a share
cookie, valid while the share (an owner session takes precedence). A share session reads its book
and subscribes to its change events, and in the mode `read-write` also changes its pages (saving,
adding, removing, moving, renaming, cloning within the book, importing, attachments), plus with
the grant `ai` their AI generation (one at a time). Everything else (removing or renaming the book, other books,
catalog, tickets, shares, `/mcp`) is rejected with HTTP status `403` (or `401`). Its rich client
never reaches the dashboard, and a read-only one stays in view mode without editing actions. The
redemption and the changes of a share session are logged under its label. A renamed book keeps
its shares, a removed one drops them. A read-write share can damage the pages of its book, as
there is no versioning yet.

The session cookie is valid for 30 days, and is renewed on every load of the rich client, so the
plain base URL (e.g. bookmarked on a tablet) keeps working while used at least every 30 days. It is
signed with a key derived from the token, so it survives restarts of the service, and is
invalidated only by changing the token.

With `--tls-cert` and `--tls-key`, the service listens for HTTPS instead of HTTP.

With `--letsencrypt`, the service instead listens for HTTPS with a
[Let's Encrypt](https://letsencrypt.org) certificate for the public IP
address `<addr>` and the optional additional DNS names `<domain>`
(option repeatable). The short-lived certificate (about 6 days) is
validated through a temporary listener on `<addr>:80`, cached in
`~/.sketchbook/acme/`, and renewed automatically while running.

```bash
$ sketchbook service stop [-q|--[no-]quiet] [-a|--addr <addr>] [-p|--port <port>]
```

The `service stop` command stops the local service on `<addr>:<port>` by signaling the process
of its PID file, and succeeds also if no service is running.

```bash
$ sketchbook service restart [-q|--[no-]quiet] [-v|--[no-]verbose]
    [-a|--addr <addr>] [-p|--port <port>] [-t|--timeout <seconds>]
    [-T|--[no-]tunnel] [-S|--tunnel-server <server>] [-N|--tunnel-name <name>]
    [-H|--tunnel-header <header>] [--tunnel-token <token>]
    [-k|--token <token>] [-C|--tls-cert <file>] [-K|--tls-key <file>]
    [-L|--[no-]letsencrypt] [-D|--letsencrypt-domain <domain>]
    [--temp-dir <dir>] [--user-dir <dir>] [--project-dir <dir>]
    [--agent claude|codex|copilot] [--frame-ancestor <origin>]
```

The `service restart` command stops a running service and starts it detached again, with the
given options of `service start` (as the options of the running service are not known), and
prints its status line (with `--verbose` also its access URLs) like `service start`.

```bash
$ sketchbook service status [-a|--addr <addr>] [-p|--port <port>] [-k|--token <token>]
```

The `service status` command reports whether the service on `<addr>:<port>` is running, not
responding, occupied by a foreign service, or not running, with exit code `0` if it is running,
else `1`. A service not responding is awaited up to 10 seconds by `open` and `mcp`, instead of
starting another. For a running service, it prints its MCP endpoints and dashboard URLs like
the `access` command (without QR-Codes), where a service requiring a token reports them only with `--token` (default:
environment variable `SKETCHBOOK_TOKEN`) or for its user (through its local key).

```bash
$ sketchbook tunnel -d|--domain <domain> -k|--token <token>
    [-a|--addr <addr>] [-p|--port <port>] [-P|--tunnel-port <port>]
    [-C|--tls-cert <file>] [-K|--tls-key <file>] [-s|--[no-]secure] [-l|--landing <url>]
```

The `tunnel` command serves an own pipenet tunnel server in the foreground, for the tunnels
`<name>.<domain>` below its DNS names `<domain>` (option repeatable, with a wildcard DNS
record). It listens for HTTP on `<addr>:<port>` (default: `0.0.0.0:80`), or for HTTPS with
`--tls-cert` and `--tls-key` (a certificate covering `*.<domain>`, default port `443`), and
for the tunnel connections on `<addr>:<tunnel-port>` (default: `41235`). With `--secure`, it
announces HTTPS tunnel URLs behind a TLS-terminating reverse proxy. Unlike the pipenet
server, it requires the token `<token>` (default: environment variable
`SKETCHBOOK_TUNNEL_TOKEN`) as `Authorization: Bearer <token>` on the tunnel registration
(throttling failed ones with a wrong token to 10 per minute, after a burst of 20, but never
ones without any token, so scanner noise cannot lock out registrations), and accepts only the tunnel
connections of the registrant, through a secret tunnel id handed out on registration. Its tunnel
connections are encrypted by TLS 1.3 with this secret as pre-shared key (TLS-PSK, without any
certificate), and unencrypted ones are rejected. The tunnel connections to other pipenet servers,
like `pipenet.dev`, stay unencrypted TCP (as the pipenet protocol has no TLS).

```bash
$ sketchbook setup install [-t|--tool <tool>] [-s|--scope <scope>]
```

The `setup` commands manage the plugin of the agent tool `<tool>` (`claude` (default),
`copilot`, or `codex`, default: environment variable `SKETCHBOOK_TOOL`) through its CLI, where
`<scope>` (`user`, `project`, or `local`) is supported for `claude` only and is auto-detected
from the existing installation (default: `user`). The `setup install` command registers the
plugin marketplace bundled in the package and installs the plugin from it.

```bash
$ sketchbook setup update [-t|--tool <tool>] [-s|--scope <scope>]
    [-f|--[no-]force] [-d|--[no-]dev]
```

The `setup update` command stops the service, updates the CLI from the NPM registry (if not
already current, unless `--force`) and the plugin. With `--dev` (default: environment variable
`SKETCHBOOK_SETUP_DEV`), it instead re-builds the working copy and re-installs the plugin.

```bash
$ sketchbook setup uninstall [-t|--tool <tool>] [-s|--scope <scope>] [-d|--[no-]dev]
```

The `setup uninstall` command stops the service, uninstalls the plugin and the CLI. With
`--dev` (default: environment variable `SKETCHBOOK_SETUP_DEV`), it keeps the CLI.

```bash
$ sketchbook setup enable|disable [-t|--tool <tool>] [-s|--scope <scope>]
```

The `setup enable` and `setup disable` commands toggle the installed plugin.

```bash
$ sketchbook setup status [-t|--tool <tool>]
```

The `setup status` command reports the plugin registrations and the state of the service.

In the commands `open`, `mcp`, and `service`, the options `--addr` and `--port` default to the
environment variables `SKETCHBOOK_ADDR` and `SKETCHBOOK_PORT` (if set), which also select the
service stopped and reported by the `setup` commands (e.g. `export SKETCHBOOK_ADDR=10.1.0.14`).

Every command `sketchbook <xxx> [<yyy>]` takes default options from the environment variable
`SKETCHBOOK_<XXX>[_<YYY>]_FLAGS` (e.g. `SKETCHBOOK_SERVICE_START_FLAGS="--tunnel"`), split
like a shell (quotes and `$VAR` expansion) and placed in front of the given options, so these
override them (also through `--no-<option>`). They may contain options only, and also apply
to a service started on the fly by `open` or `mcp`, except for the options these pass.

All commands first load the variables `SKETCHBOOK_*` (and only them) from the environment file
`~/.sketchbook/.env` (if existing), without overriding already set ones. Through
[dotenvx](https://dotenvx.com), its values can also be encrypted (`dotenvx encrypt -f
~/.sketchbook/.env`), with the decryption key in `~/.sketchbook/.env.keys`.

### HTTP

The rich client is served at `http[s]://<server>:<port>/` with the hash route
`#/<shelf>/<book>/<page-or-alias>/<ticket>`, where omitted or empty segments default to shelf
`temp`, book `default`, the last selected page of the book (else `1`), and no ticket (where the
token is accepted as ticket, too). The last selected page of each book and the canvas position
and zoom level of each page are remembered per browser.
It uses relative URLs only, so it also works
inside an iframe behind an HTTP proxy, and behind a reverse proxy under a path prefix like
`/foo/bar/` (with `--token`, the `Host` header preserved, and WebSocket upgrades on
`/foo/bar/api/events` forwarded). Its session cookie then is confined to `/foo/bar/api`,
secure behind a TLS-terminating reverse proxy, and its QR-Codes additionally show the URL of
the browser ("Current"), as the service itself knows neither the prefix nor the proxy.

A route without shelf, book, and page (the base URL itself, `#////<ticket>`, or the short form
`#/X-<id>` of a ticket, as detected by its prefix `X-`) shows the
*dashboard* instead: tabs `temp`, `user`, and `project` (the last chosen one remembered), each
with the preview tiles of the books of all shelves of that kind, the most recently modified first
and kept current live. A tile opens its book in the editor, and is renamed, cloned (onto its
shelf, as `<book>-copy`), copied, or removed by its actions, while the add tab creates and opens
a new book, or pastes a copied book onto the shelf of the tab (under the entered name, if any).
Likewise, the page tiles of the sidebar clone a page (directly after it) or copy it, and its
paste tab pastes a copied page after the last page. The sidebar logo leads back to it, while a
click on the shelf/book box of the sidebar shows the creation and last modification times and the
numbers of pages and attachments of the book in a popup.
Like the editor, it offers at its top right the toggles of the QR-Codes (here of the dashboard)
and of the theme.

The CRUD API takes an explicit shelf id or a shelf keyword as `{shelf}`, where the keywords are
resolved relative to the session of the header `Sketchbook-Session` (default: `REMOTE`) and the
project directory bound to it by the header `Sketchbook-Project` (empty: none), accepted only from
local clients carrying the local key of the service in the header `Sketchbook-Key`:

-   `GET /api/books`: list all books of all shelves (the temporary shelves of all sessions, the
    user shelf, and all registered project shelves) as `[ { kind, shelf, label, book, modified } ]`,
    the most recently modified first.
-   `POST /api/clone` with `{ shelf, book, page?, to?: { shelf?, book? } }`: clone a page
    (directly after it, or after the last page of another target book) or, without `page`, a
    book (onto the target shelf, under the target name, or else the first free one of `<book>`,
    `<book>-copy`, and `<book>-copy-<n>`), reporting the copy as `{ shelf, book, page? }`.
-   `POST /api/create` with `{ shelf, book, page? }`: create a book with its first empty page or,
    with `page` (number or alias), an empty page (the next one, or one with an unknown alias),
    keeping an existing book or page untouched, reporting `{ shelf, book, page, alias?, created }`.
-   `GET /api/{shelf}`: list the books of a shelf.
-   `POST /api/{shelf}/{book}`: open a book (creating it if missing or empty), reporting the
    explicit id of its shelf in the response header `Sketchbook-Shelf`, and the base URL of
    an established tunnel in the response header `Sketchbook-Tunnel`.
-   `GET /api/{shelf}/{book}`: list the pages as `[ { page, alias? } ]`.
-   `DELETE /api/{shelf}/{book}`: delete a book with all its pages.
-   `PATCH /api/{shelf}/{book}` with `{ book }`: rename a book within its shelf.
-   `GET /api/{shelf}/{book}/index.json`: read the index `index.json` of a book.
-   `GET /api/{shelf}/{book}/info`: determine `{ created, modified, pages, attachments }` of a
    book (its creation and last modification times, and its numbers of pages and attachments).
-   `GET /api/{shelf}/{book}.pdf`: read all pages of a book as one multi-page PDF.
-   `GET /api/{shelf}/{book}/{page}.{excalidraw,png,svg,pdf}`: read a page, where the vector
    PDF is generated from the SVG rendering (or, for a page without it, from the PNG rendering).
-   `PUT /api/{shelf}/{book}/{page}` with `{ excalidraw, png, svg? }` (PNG in Base64): create or
    update a page (a number one beyond the last page or an unknown alias appends a page).
-   `DELETE /api/{shelf}/{book}/{page}`: delete a page (except the last one).
-   `PATCH /api/{shelf}/{book}/{page}` with `{ alias?, page? }`: rename and/or move a page.
-   `GET /api/{shelf}/{book}/{page}@`: read the attachment of a page (of its own media type).
-   `POST /api/{shelf}/{book}/{page}@` with a raw `image/svg+xml` or `image/png` body: store the
    attachment of a page, whose preview becomes the sole content of the page.
-   `DELETE /api/{shelf}/{book}/{page}@`: delete the attachment of a page (keeping the page).
-   `POST /api/generate` with `{ shelf, book, page, style, theme, prompt, append, model?, effort? }`:
    generate a new content of a page by the AI agent (`409` without one), in a `style` (the id of a
    built-in style, or an own style image `{ label, format: "svg"|"png", data: <base64> }`), with
    a model (else the default of the agent) and an effort (`low`, the default, `medium`, `high`, or `auto` for the
    default of the agent), stored as the attachment of the
    page itself or (with `append`) of a new page appended to the book, reporting this page as
    `{ page, alias? }`, where a disconnect of the client cancels the generation (for a share
    session at most one at a time, else `429`).
-   `GET /api/info`: determine `{ version, projectDir, directUrl, tunnelUrl, agent }`.
-   `POST /api/ticket`: mint a ticket for the rich client URLs as `{ ticket }` (`null` without
    a token).
-   `POST /api/login` with `{ ticket? }`: redeem a ticket (or the token) for a session cookie,
    or renew a still valid session cookie (without a token: no operation).
-   WebSocket `/api/events`: after a message `{ shelf, book }` (or `{ all: true }`), receive every
    change of the book (or of all books) as `{ shelf, book, page, op }` (with `op` `remove` and
    `page` `0` for the removal of the entire book, plus its new name `to` for its renaming,
    and with `op` `create` and `page` `0` for the creation of an entire book as a clone), and
    a heartbeat message `{}` every 20 seconds (so a client can detect a dead connection).

Errors are reported as `400` (invalid name), `404` (missing, or unknown project shelf),
`409` (shelf `project` unavailable, alias already used, book already existing, or last page),
`429` (AI generation of a share session already running), and `502` (failed AI generation).

### MCP

Tools:

-   `sketchbook_open(uri?)`:
    Open a book (default: `sk://temp/default`), and return its canonical sketchbook URI,
    its rich client URL (plus, while the service has an established tunnel, the one through
    it as `tunnel`), the path of its `index.json`, which lists its page PNG files,
    and its explicit shelf id and book name.

-   `sketchbook_read(uri?, scene?)`:
    Read a page as its PNG rendering (with `scene`, plus its Excalidraw JSON), or, without a
    page, the `index.json` of the book followed by the URI and rendering of every page,
    for clients without access to the page PNG files, e.g., remote ones.

-   `sketchbook_export(uri, format?, output?)`:
    Export a page as PNG, SVG, or PDF (default), or, without a page, the whole book as PDF,
    or, for `#<page>@`, the attachment of a page in its own format,
    like `sketchbook export`, into the local file `output` (a `*.png`, `*.svg`, or `*.pdf` file
    inside the working directory, written by the stdio bridge `sketchbook mcp`, by default in the
    format of its extension), or else return it as an embedded resource.

-   `sketchbook_import(uri, input? | data?, format?)`:
    Irreversibly replace the content of a page by an SVG or PNG image (or, for `#<page>@`, by the
    preview of it as the attachment of the page), like `sketchbook import`,
    read from the local file `input` (a `*.svg` or `*.png` file inside the working directory,
    read by the stdio bridge `sketchbook mcp`), or else given as `data` (SVG as text, PNG as
    Base64) plus `format`.

-   `sketchbook_remove(uri)`:
    Irreversibly remove a page (except the only one of a book), or, without a page, the entire
    book with all its pages.

The plugin of this package (for Claude Code, Copilot CLI, and Codex CLI) registers the MCP
service and provides the skill `/sketchbook`, which without arguments shows the synopsis of its
commands: `/sketchbook open [<sketchbook-uri>]` opens a book, shows its rich client URL, and
keeps the renderings of all its pages in the context of the agent, `/sketchbook export <uri>
[<file>]` exports a page as SVG or PNG, or a page or book as PDF (via `sketchbook_export`),
`/sketchbook import <uri> <file>` imports an SVG or PNG file into a page (via
`sketchbook_import`), where the file extension selects the format, and `/sketchbook convert
[--loop] <uri> [<file>]` lets the agent redraw a page as a fresh high-fidelity SVG file, with
`--loop` again on every change of the page (awaited via `sketchbook await`), until stopped:

```bash
$ sketchbook setup install [--tool claude|copilot|codex]
```

For the PowerPoint Claude Plugin, whose connectors run in the cloud, run the service with a
tunnel and a token, and add its public URL with path `/mcp` as a *remote MCP connector* with
the header `Authorization: Bearer <token>` (its agent then sees the pages through
`sketchbook_read`):

```bash
$ sketchbook service start --tunnel --token <token> --verbose
```

It prints the public URL of `/mcp` as `URL ▶ <url> (MCP, tunnel)`, and `sketchbook access`
prints it again later, while the token, the API key of the connector, is the one given
(e.g. as `SKETCHBOOK_TOKEN` in `~/.sketchbook/.env`). With `--tunnel-name <name>`, the public URL
stays the same across restarts.

### API

```ts
import { SketchBook } from "@rse/sketchbook"

const sketchbook = new SketchBook({ temp: "/tmp/sb", user: "/home/me/.sketchbook", project: null })
console.log(sketchbook.version())
const book = await sketchbook.open({ shelf: "user", book: "ideas" })
console.log(book.pages)
```

See Also
--------

- [SpecBook](https://specbook.tools)
- [ASE](https://ase.tools)

Support
-------

**SketchBook** is developed in the experience context of industrial Software
Engineering at the [*msg group*](https://www.msg.group) and in the
educational context of the *Software Engineering Academy (SEA)*. **SketchBook**
development is supported by *msg Research* and the *Software Engineering
Academy (SEA)*.

License
-------

Copyright &copy; 2026-2027 [Dr. Ralf S. Engelschall](http://engelschall.com/)<br/>
Licensed under [Apache 2.0](https://spdx.org/licenses/Apache-2.0)

