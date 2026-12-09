<img src="https://raw.githubusercontent.com/rse/sketchbook/master/etc/sketchbook-logo.svg"
     width="400" align="right" alt=""/>

SketchBook
==========

**Easy Sketching Your Concepts**

[sketchbook.tools](https://sketchbook.tools)

[![github (author stars)][badge-stars]](https://github.com/rse)
[![github (author followers)][badge-followers]](https://github.com/rse)

[badge-stars]:
    https://img.shields.io/github/stars/rse?logo=github&label=author%20stars&color=%233377aa
[badge-followers]:
    https://img.shields.io/github/followers/rse?label=author%20followers&logo=github&color=%234477aa

About
-----

**SketchBook** is a tool for *easy sketching your concepts*.

**SketchBook** ships with an API class with methods `<xxx>()`, a
CLI with commands `sketchbook <xxx>`, and an MCP service with tools
`sketchbook_<xxx>()`.

**SketchBook** provides the following distinct features:

-   **Excalidraw Sketchbooks**:
    A *book* is an ordered set of *pages*, each an [Excalidraw](https://excalidraw.com)
    canvas, which humans sketch in a browser-based *rich client* (also on a tablet via
    QR-Code), while AI agents automatically see the renderings of all pages.

-   **CLI, MCP, and API Interface**:
    All commands are implemented once in the API class `SketchBook`, on
    which both the CLI and the MCP service are just thin wrappers.
    This way, humans, scripts, and AI agents use exactly the same
    functionality.

Sketchbooks
-----------

A book is addressed by a *sketchbook URL* of the syntax
`sketchbook:[//{temp,user,project}][/<book>][#<page>|#<alias>]`. An omitted `<book>` is the
singleton book `default`, an all-digit fragment is a 1-based page number `<page>`, otherwise
an `<alias>`. Book names and aliases match `^[a-z][a-z0-9_-]{0,63}$`, and aliases are unique
per book. Pages are *positions*: deleting or moving a page renumbers the pages after it, so
only aliases are stable references. A book always has at least one page, as opening a missing
or empty book creates an empty page `1`.

A book lives in exactly one *scope*, as the directory `<scope-dir>/books/<book>/`:

-   `temp`: non-persistent, with an own unique `<scope-dir>` per *session* (one `sketchbook mcp`
    bridge, one CLI invocation, or `remote` for the remote MCP connector), all removed when the
    service stops. It is the default scope in Claude Code.
-   `user`: persistent in `<scope-dir>` `~/.sketchbook/`. It is the default scope of the CLI.
-   `project`: persistent in `<scope-dir>` `<git-root>/.sketchbook/` of the session's working
    directory. It is the default scope of the CLI inside a Git working copy.

A page `<n>` is stored as the Excalidraw JSON file `<n>.excalidraw` plus its rendering `<n>.png`
(or `<n>-<alias>.excalidraw` plus `<n>-<alias>.png` with an alias), and the book directory
holds `index.txt` with the bare total number of pages, so its change signals new pages.

The rich client shows a panel with preview tiles of the pages (to remove, rename, and move
them), an add tab (for a new page), and the book name with a QR-Code of the book URL, next
to the Excalidraw canvas of the current page. It saves the page automatically after 2 seconds
of inactivity, and all clients of a book stay in sync (last writer wins).

Installation
------------

```bash
$ npm install -g @rse/sketchbook
```

Usage
-----

### CLI

Commands:

```bash
$ sketchbook [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>] [--no-open] [<sketchbook-url>]

$ sketchbook version

$ sketchbook mcp [-s|--service local|<url>] [-k|--token <token>]
    [-a|--addr <addr>] [-p|--port <port>]
    [-T|--tunnel] [-S|--tunnel-server <server>] [-N|--tunnel-name <name>]

$ sketchbook service [-a|--addr <addr>] [-p|--port <port>] [-t|--timeout <seconds>]
    [-T|--tunnel] [-S|--tunnel-server <server>] [-N|--tunnel-name <name>]
    [-k|--token <token>] [-C|--tls-cert <file>] [-K|--tls-key <file>]
    [-L|--letsencrypt] [-D|--letsencrypt-domain <domain>]
    [--temp-dir <dir>] [--user-dir <dir>] [--project-dir <dir>]
```

The default command opens the book `<sketchbook-url>` (default scope: `project` inside a Git
working copy, else `user`) in the rich client: it reaches the service like the `mcp` command
(starting it on the fly), prints the rich client URL, and opens it in the default browser
unless `--no-open` is given. Its options precede any command.

The `version` command prints the version of **SketchBook**.

The `service` command runs the backing service, listening for HTTP on
`<addr>:<port>` (default: `127.0.0.1:41234`). It provides the endpoint
`GET /hello` for the web, the MCP tools over Streamable HTTP at
`/mcp`, the rich client at `/`, and its CRUD API at `/api`. With `--timeout`,
it stops itself after that many seconds of inactivity (default: `0`, i.e., never),
where a connected rich client counts as activity.

With `--temp-dir`, `--user-dir`, and `--project-dir`, the service takes the directories of the
scopes `temp` (default: a unique temporary directory, removed when the service stops),
`user` (default: `~/.sketchbook/`), and `project`. Without `--project-dir`, each local session
binds its own `<git-root>/.sketchbook/`, otherwise the given directory serves all sessions
(e.g. `--project-dir docs/sketch`).

With `--tunnel`, the service additionally exposes itself to external
clients through a [pipenet](https://github.com/punkpeye/pipenet) tunnel
on the tunnel server `<server>` (default: `pipenet.dev`), optionally
under the requested tunnel name `<name>`, and logs the assigned public
URL. All endpoints except `/mcp` and `/api`, which without `--token` accept local
requests only, are reachable through it. A failed tunnel is
re-established automatically.

With `--token` (default: environment variable `SKETCHBOOK_TOKEN`), the
endpoints `/mcp` and `/api` accept remote requests, but require the token as
`Authorization: Bearer <token>` (or as query parameter `access_token` on the WebSocket
`/api/events`), and the rich client URLs carry the token. With `--tls-cert` and `--tls-key`,
the service listens for HTTPS instead of HTTP.

With `--letsencrypt`, the service instead listens for HTTPS with a
[Let's Encrypt](https://letsencrypt.org) certificate for the public IP
address `<addr>` and the optional additional DNS names `<domain>`
(option repeatable). The short-lived certificate (about 6 days) is
validated through a temporary listener on `<addr>:80`, cached in
`~/.sketchbook/letsencrypt/`, and renewed automatically while running.

The `mcp` command serves the commands as MCP tools over stdio, by
bridging them to the backing service on `<addr>:<port>`. If the service
is not running, it starts it detached on the fly (with an inactivity
timeout of 30 minutes, logging into `~/.sketchbook/service-<port>.log`).
The tunnel options are passed through to such a started service only,
so they have no effect on an already running service. With `--service
<url>` (default: `local`), it instead bridges to a remote service at
the base URL `http[s]://<server>[:<port>][/<path>]`, i.e., to its
`<path>/mcp` endpoint. With `--token` (default: environment variable
`SKETCHBOOK_TOKEN`), it authenticates against the service, and passes
the token on to a locally started service. Each bridge is a session of its own.

### HTTP

The rich client is served at `http[s]://<server>:<port>/` with the hash routes `#/<book>`,
`#book=<book>`, `#book=<book>&page=<page>`, and `#book=<book>&alias=<alias>`, each with the
optional parameters `scope=<scope>` (default: `temp`), `session=<id>`, and `token=<token>`.
It uses relative URLs only, so it also works inside an iframe behind an HTTP proxy.

The CRUD API takes the session from the header `Sketchbook-Session` (default: `remote`):

-   `GET /api/{scope}`: list the books of a scope.
-   `POST /api/{scope}/{book}`: open a book (creating it if missing or empty).
-   `GET /api/{scope}/{book}`: list the pages as `[ { page, alias? } ]`.
-   `GET /api/{scope}/{book}/{page}.{excalidraw,png}`: read a page.
-   `PUT /api/{scope}/{book}/{page}` with `{ excalidraw, png }` (PNG in Base64): create or
    update a page (a number one beyond the last page or an unknown alias appends a page).
-   `DELETE /api/{scope}/{book}/{page}`: delete a page (except the last one).
-   `PATCH /api/{scope}/{book}/{page}` with `{ alias?, page? }`: rename and/or move a page.
-   `GET /api/info`: determine `{ projectDir, publicUrl, loopback }`.
-   WebSocket `/api/events`: after a message `{ scope, session, book }`, receive every
    change of the book as `{ scope, book, page, op }`.

Errors are reported as `400` (invalid name), `404` (missing), and `409` (scope `project`
unavailable, alias already used, or last page).

### MCP

Tools:

-   `sketchbook_open(url?)`:
    Open a book (default: `sketchbook:`, i.e., the book `default` of scope `temp`), and return
    its rich client URL, the paths of its `index.txt` and page PNG files, plus every page
    rendering as an image.
-   `sketchbook_list(url?)`:
    List the pages of a book.
-   `sketchbook_version()`:
    Determine the version of **SketchBook**.

The Claude Code plugin of this repository registers the MCP service and provides the skill
`/sketchbook [<sketchbook-url>]`, which opens a book, shows its rich client URL, and keeps
the renderings of all its pages in the context of the agent:

```bash
$ claude plugin marketplace add rse/sketchbook
$ claude plugin install sketchbook@sketchbook
```

For the PowerPoint Claude Plugin, whose connectors run in the cloud, run the service with a
tunnel and a token, and add its public URL with path `/mcp` as a *remote MCP connector* with
the header `Authorization: Bearer <token>`:

```bash
$ sketchbook service --tunnel --token <token>
```

### API

```ts
import { SketchBook } from "@rse/sketchbook"

const sketchbook = new SketchBook({ temp: "/tmp/sb", user: "/home/me/.sketchbook", project: null })
console.log(sketchbook.version())
const book = await sketchbook.open({ scope: "user", book: "ideas" })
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

Copyright &copy; 2026 [Dr. Ralf S. Engelschall](http://engelschall.com/)<br/>
Licensed under [Apache 2.0](https://spdx.org/licenses/Apache-2.0)

