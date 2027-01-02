
## About

**SketchBook - Easy Concept Sketching** is the opinionated tooling of *Dr. Ralf S. Engelschall* for
*easy sketching your concepts* -- through an API class `SketchBook`, a CLI `sketchbook <cmd>`, and
an MCP service `sketchbook mcp` with tools `sketchbook_<cmd>`, where CLI and MCP are based entirely
on the API. Its subject are Excalidraw *sketchbooks*: books of pages, addressed by URIs
`sk:[//<shelf>][/<book>][#<page>|#<alias>]` (rich client:
`#/<shelf>/<book>/<page-or-alias>/<ticket>`), each page with an optional PNG or SVG *attachment*
`#<page>@` (whose preview is then the sole content of the page), stored as
`<shelf-dir>/books/<book>/<n>[-<alias>].{excalidraw,png,svg}` (attachment
`<n>[-<alias>]@.{png,svg}`) plus `index.json`, sketched by humans
in a React/Excalidraw *rich client* (served at `/`, CRUD API at `/api`, change events on the
WebSocket `/api/events`), and seen by agents through the MCP tools `sketchbook_open`,
`sketchbook_read`, `sketchbook_export`, `sketchbook_import`, and `sketchbook_remove` and the
plugin skill `/sketchbook` (whose `open` reads `index.json` and the PNG files, or else falls
back to `sketchbook_read`, whose `export` and `import` exchange a page with a file through
`sketchbook_export` and `sketchbook_import`, its format selected by its extension, whose
`convert` redraws a page as a high-fidelity SVG, with `--loop` again on every change of the page
awaited through `sketchbook await`, and which without arguments shows the synopsis
of these commands).

A shelf is `user`, a temporary shelf `T-<session>` per *session* (header `Sketchbook-Session`), or a
project shelf `P-<id>` per `<git-root>/.sketchbook/` (registered in `~/.sketchbook/projects.json`),
where the keywords `temp` and `project` resolve to the ones of the caller's session and its project
directory (header `Sketchbook-Project`, empty for none, accepted only with the local key
`~/.sketchbook/service-<port>.key` in header `Sketchbook-Key`, unless pinned by `--project-dir`
of the service, and taken by the CLI commands from their own `--project-dir`, else from the Git
root of the working directory), where `mcp` and the CLI commands warn about their options `--tunnel` and `--token` unhonored by
an already running service. The CLI command `open`
opens a book in the browser, `create` pre-creates a book with its first empty page or an empty
page (keeping an existing one), `info` checks whether a book or page exists (exit code `0`,
`1`, or `2` on an error), `export` exports a page (PNG, SVG, PDF) or a book (PDF), `import`
replaces a page by an imported SVG or PNG image, `remove` removes a page or a book, `share`
creates (read-only or read-write, optionally with AI generation, under a label) or revokes the
shares of a book (links with a ticket `S-<id>`), `access` reports the access URLs of the running
local or remote service (dashboard, MCP, and of a book its editor URLs and its shares with their
links, per scope local, direct, and tunnel, plus QR-Codes), and
`await` waits for a change of a page or a book, followed by a delay without further changes.

The *AI mode* of the rich client lets the agent tool of `sketchbook service start --agent <tool>`
(`claude`, `codex`, or `copilot`; enabled if found in `$PATH`), with a selected model and effort,
generate the new content of a page (re-generated in place or appended) as an SVG attachment, from
the attachment (source), a style example, a theme, the page (delta, red `#ff0000` marking
refinements), and a prompt.

The MCP tools are served over HTTP by the backing service `sketchbook service start` (which
detaches, unless `--foreground`/`-f`, also serves the web, i.e., the rich client, and is controlled
by `sketchbook service {stop,restart,status}` through its PID file
`~/.sketchbook/service-<port>.pid`, where `service {start,restart,stop}` print only errors with
`--quiet`/`-q`, and `service {start,restart}` only their status line, unless `--verbose`/`-v`
adds the access information of `access`), and `sketchbook mcp` bridges them to stdio, starting the
service detached on the fly and passing through `--addr`/`-a` and `--port`/`-p` (or
`SKETCHBOOK_ADDR` and `SKETCHBOOK_PORT`, in all commands).

With `--tunnel`/`-T` (and `--tunnel-server`/`-S`, `--tunnel-name`/`-N`, `--tunnel-header`/`-H`,
`--tunnel-token`), the service exposes itself externally through a pipenet tunnel (default server
`pipenet.dev`, and all of them also through `SKETCHBOOK_TUNNEL={true,false}` and
`SKETCHBOOK_TUNNEL_<XXX>`), where `sketchbook tunnel` serves an own pipenet tunnel server requiring
a token on the tunnel registration (`--token`/`-k`, or `SKETCHBOOK_TUNNEL_TOKEN`). With `--service`/`-s <url>`,
`sketchbook mcp` bridges to a remote service instead, and `--token`/`-k` (or `SKETCHBOOK_TOKEN`)
authenticates on `/mcp`.

Every command takes default options from `SKETCHBOOK_<XXX>[_<YYY>]_FLAGS`, and all `SKETCHBOOK_*`
variables can be set in `~/.sketchbook/.env` (dotenvx). The service serves HTTPS with
`--tls-cert`/`-C` and `--tls-key`/`-K`, or with a Let's Encrypt certificate via `--letsencrypt`/`-L`
(and `--letsencrypt-domain`/`-D`) on a public IP address.

## Repository Layout

-   `src/server/`: the TypeScript sources of the Node.js side

    -   `src/server/sketchbook-api.ts`: the API facade class `SketchBook` (methods `version()`,
        `open()`, `create()`, `books()`, `catalog()`, `pages()`, `read()`, `readAttachment()`,
        `index()`, `bookInfo()`, `write()`, `import()`, `generate()`, `remove()`, `clone()`,
        `rename()`, `renameBook()`, `move()`, `watch()`) and the `version`
        constant, taken from `Version.current()`, where `create()` creates a missing book with its
        first empty page or a missing empty page (keeping an existing one), `read()` also
        generates the PDF export of a page (or, without a page, of the whole book), `import()`
        replaces a page by an SVG or PNG image (or stores it as the attachment of a page),
        `generate()` generates the content of a page by the agent tool, `remove()` deletes a page
        (or, without a page, the whole book, or the attachment of a page), `clone()` duplicates
        a page (also into another book) or, without a page, a book (also onto another shelf),
        `catalog()` lists all books of all shelves, `bookInfo()` determines the creation time (birth
        time of its directory) and modification time (of its `index.json`) and the numbers of pages
        and attachments of a book, and `watch()` without a book watches all books

    -   `src/server/sketchbook-api-store.ts`: the book store `SketchBookStore` behind the API facade
        (shelf resolution, registry of the project shelves, per-book mutex, atomic writes,
        containment checks, `change` events, page attachments)

    -   `src/server/sketchbook-api-url.ts`: the book reference `SketchbookRef` of the API, the
        sketchbook URI parser (also of the short forms) and formatter (of the canonical form), and
        the page designation parser (with the `@` of an attachment, rejected by `noAttachment()`)

    -   `src/server/sketchbook-cli.ts`: the Commander-based CLI (thin wrapper over the API) with the
        program and the registration of its top-level commands `open` (opening a book in the
        browser), `create` (pre-creating a book or page), `info` (checking the existence of
        a book or page), `export` (exporting a page or book),
        `import` (importing an image into a page), `remove` (removing a page or book), `share`
        (sharing a book), `access` (reporting the access URLs of the service), `await` (awaiting
        a change of a page or book), `version`, `mcp`,
        `service {start,stop,restart,status}`, `tunnel`, and
        `setup {install,update,uninstall,enable,disable,status}`, where each command module
        `sketchbook-cmd-<command>.ts` registers the arguments, options, actions, and sub-commands of
        its command through its static method `SketchbookCmd<Command>.register()`

    -   `src/server/sketchbook-cmd-open.ts`: the opening of a book in the rich client for the `open`
        command (`SketchbookCmdOpen.open()`), creating it through `/api` of a local (started on
        demand) or remote service, reporting its URI and URLs (as JSON with `--json`), and finally
        warning about a newer version

    -   `src/server/sketchbook-cmd-create.ts`: the pre-creation of a book with its first empty page,
        or of an empty page, keeping an existing one, for the `create` command
        (`SketchbookCmdCreate.create()`), through `POST /api/create` of a local (started on demand)
        or remote service, reporting its URI and whether it was created (as JSON with `--json`)

    -   `src/server/sketchbook-cmd-info.ts`: the side-effect-free check of the existence of a book or
        page for the `info` command (`SketchbookCmdInfo.info()`), through
        `GET /api/{shelf}/{book}/info` and `GET /api/{shelf}/{book}/index.json` of a local (started
        on demand) or remote service, reporting its URI, shelf id, and book information (as JSON
        with `--json`, then also with the entries of its index), and exiting with `0` (existing),
        `1` (missing), or `2` (error)

    -   `src/server/sketchbook-cmd-export.ts`: the export of a page as PNG, SVG, or PDF, or of all
        pages of a book as one PDF, or (with `--json`) of the SVG renderings of a page or of all
        pages of a book with their index entries as JSON, for the `export` command
        (`SketchbookCmdExport.export()`), fetched through `/api` of a local (started on demand) or
        remote service into a file

    -   `src/server/sketchbook-cmd-import.ts`: the import of an SVG or PNG file into a page,
        replacing its content, for the `import` command (`SketchbookCmdImport.import()`), posted
        raw to `/api` of a local (started on demand) or remote service

    -   `src/server/sketchbook-cmd-remove.ts`: the removal of a page, or of a book with all its
        pages, for the `remove` command (`SketchbookCmdRemove.remove()`), through `/api` of a local
        (started on demand) or remote service

    -   `src/server/sketchbook-cmd-share.ts`: the creation (with its links below the direct and
        tunnel URLs, and with mode, grants, and label) and revocation of the shares of a book for
        the `share` command (`SketchbookCmdShare.share()`), through `/api/shares` of a local
        (started on demand) or remote service, plus the description `describeShare()` and the links
        `shareLinks()` of a share

    -   `src/server/sketchbook-cmd-access.ts`: the report of the access information of a running
        local (never started on demand) or remote service for the `access` command and for
        `service {start,restart} --verbose` and `service status` (`SketchbookCmdAccess.access()`):
        its dashboard URLs and MCP endpoints, and of a book its canonical URI, its editor URLs, and
        its shares with their links (on the shelf id resolved through
        `GET /api/{shelf}/{book}/info`), followed by the QR-Codes of the direct and tunnel
        dashboard (or editor) URLs, if the terminal supports them, after awaiting an enabled, but
        not established tunnel up to 5 seconds (else reporting it as not established yet)

    -   `src/server/sketchbook-cmd-await.ts`: the awaiting of a change of a page or book (relative
        to a known state hash, or the one at its start), followed by a delay without further
        changes, for the `await` command (`SketchbookCmdAwait.await()`), through the change events
        `/api/events` (via `ws`) and the `index.json` of a local (started on demand) or remote service

    -   `src/server/sketchbook-cmd-mcp.ts`: the stdio-to-HTTP MCP bridge of the `mcp` command
        (`SketchbookCmdMcp.serve()`), which starts the service detached on demand, and for a remote
        service lets `sketchbook_open` return the `index.json` of a local mirror of the book, and
        which writes the export of `sketchbook_export` into its local `output` file (by default in
        the format of its extension) and passes the content of the local `input` file of
        `sketchbook_import` on as its `data` (both files confined to the working directory, never
        following a symbolic link)

    -   `src/server/sketchbook-util-mirror.ts`: the local mirror `SketchbookMirror` of the books of
        a remote service (`index.json` and page PNGs, copied verbatim through `/api`, kept current
        through `/api/events` via `ws`, and dropped on the removal of the book)

    -   `src/server/sketchbook-cmd-service.ts`: the Hapi-based HTTP backing service
        (`SketchbookCmdService.serve()`) with the TLS/Let's Encrypt setup, the access guard of
        `/mcp` and `/api` (local `Host` and no foreign `Origin` only, or token, session cookie, or
        local key, where an exposed service without `--token` generates one into
        `service-<port>.token`), the endpoints
        `GET /probe` (the identity probe, without token) and `/` (rich client, framable only by its
        own origin), the registration of
        the `/api` and `/mcp` endpoints, the idle timeout, and the optional pipenet tunnel, plus its
        lifecycle control `SketchbookCmdService.{start,stop,restart,status}()` (detached start, PID
        file, probing into a `ServiceState` of `running`, `foreign`, `unresponsive`, or `absent`) of
        the `service` sub-commands, the local key of the service (`serviceKey()`, sent by
        `localHeaders()`), the warning about options unhonored by a running service
        (`SketchbookCmdService.unhonored()`), the report of the access information of a running
        service (`SketchbookCmdService.endpoints()`, through `SketchbookCmdAccess.access()`), the
        check whether its tunnel is enabled (`SketchbookCmdService.tunneled()`), the shared address and
        port options (`addrOption()`, `portOption()`, env `SKETCHBOOK_{ADDR,PORT}`), the service
        options of the client commands (`clientOptions()`), and the agent tool of the AI generation (`--agent`, checked once on start via `agentAvailable()`)

    -   `src/server/sketchbook-service-rest.ts`: the REST endpoints `/api` (CRUD API of books and
        pages, thin wrapper over the API, including the raw SVG or PNG import into a page via
        `POST /api/{shelf}/{book}/{page}`, the attachment of a page via
        `{GET,POST,DELETE} /api/{shelf}/{book}/{page}@`, the book information via
        `GET /api/{shelf}/{book}/info` (with its resolved shelf id), the AI generation via
        `POST /api/generate` (its JSON result streamed after heartbeat spaces against idle
        timeouts, cancelled by a client disconnect, and for a share at most one at a time, else
        HTTP `429`), the creation of a book or an empty page via
        `POST /api/create`, and the cloning of a page or book
        via `POST /api/clone`) and the WebSocket `/api/events` (change events of a book
        or of all books, plus heartbeat messages), registered by `registerRest()`

    -   `src/server/sketchbook-service-mcp.ts`: the MCP endpoint `/mcp` (stateless Streamable HTTP),
        registered by `registerMcp()`, with the tools `sketchbook_open`, `sketchbook_read` (the
        page renderings, for clients without file access), `sketchbook_export` (a page as PNG,
        SVG, or PDF, or a book as PDF, or the attachment of a page, as an embedded resource),
        `sketchbook_import` (an SVG or PNG image into a page or its attachment), and
        `sketchbook_remove` (a page or book), all thin wrappers over the API

    -   `src/server/sketchbook-service-session.ts`: the session ids (header `Sketchbook-Session`,
        fixed session `REMOTE`), the session determination of a request (`sessionResolver()`, header
        `Sketchbook-Project`, empty for none, from trusted requests only), the share of a request
        `shareOf()`, and the rich client URL builder

    -   `src/server/sketchbook-service-auth.ts`: the authentication `ServiceAuth` of a service with
        a token (bearer token, or on `/api` the `HttpOnly` session cookie, stateless through an
        HMAC of the token, valid for 30 days, and hence surviving restarts), the tickets of the rich
        client URLs (reusable for 10 minutes), the global throttling of failed authentications by
        a given (guessable) token, never of valid tickets or a generated token (HTTP `429`), the
        share cookie of a share (signed apart from the session cookie, valid while the share), and
        the endpoints `POST /api/login` (redeeming a ticket for the cookie, or a share ticket
        `S-<id>` for the share cookie, or renewing a still valid cookie on every load of the rich
        client) and `POST /api/ticket`

    -   `src/server/sketchbook-service-share.ts`: the shares `ServiceShares` of books (mode
        `read-only` or `read-write`, grant `ai`, label, kept in
        `~/.sketchbook/service-<port>.shares`, following the renaming and dropped on the removal
        of their books), the allow-list `ServiceShares.permits()` of a share session (reading its
        own book and subscribing to its change events, plus for `read-write` changing its pages,
        cloning a page within it, and with `ai` generating, else HTTP `403`, applied on
        `onPreHandler`, which logs the changes under the label), the
        truncated share id `shareTag()` of the log (never the redeemable full id), and the owner
        endpoints `{GET,POST} /api/shares` and `DELETE /api/shares/{id}` (with a token only)

    -   `src/server/sketchbook-util-acme.ts`: the Let's Encrypt (ACME, via `acme-client`)
        certificate issuing for the service (`acme()`), with HTTP-01 challenge on port 80 and
        caching in `~/.sketchbook/acme/`

    -   `src/server/sketchbook-util-pipenet.ts`: the self-re-establishing pipenet tunnel
        `PipenetTunnel` (with increasing delay on failures, and an end-to-end probe every 10
        seconds, first after 2 seconds, through its `/probe`) exposing the service externally, the
        throttling of the connection re-openings of pipenet (patching
        `TunnelCluster.prototype.open`), their TLS-PSK encryption, keyed by the secret tunnel id,
        on a tunnel server announcing `tls` (swapping `net.connect` during the opening), and the
        default tunnel server `TUNNEL_SERVER`

    -   `src/server/sketchbook-cmd-setup.ts`: the installation of the plugin into Claude Code,
        Copilot CLI, or Codex CLI (through their CLIs, via `execa`), from the marketplace bundled in
        the package, plus the update and uninstallation of the CLI itself (via `npm`, with `sudo` if
        necessary), through the static methods
        `SketchbookCmdSetup.{install,update,uninstall,enable,disable,status}()` of the `setup`
        sub-commands

    -   `src/server/sketchbook-cmd-tunnel.ts`: the own pipenet tunnel server of the `tunnel` command
        (`SketchbookCmdTunnel.serve()`, on the `ClientManager` of `pipenet/server`), requiring the
        token on the tunnel registration (throttling failed ones with a wrong token globally, HTTP
        `429`, but never ones without any token) and
        accepting on its shared tunnel port only connections with the secret tunnel id
        `<name>:<hmac>`, encrypted by TLS 1.3 with its secret as pre-shared key (TLS-PSK)

    -   `src/server/sketchbook-cmd-version.ts`: the `version` command
        (`SketchbookCmdVersion.version()`), warning about a newer version

    -   `src/server/sketchbook-util-cli.ts`: the shared CLI helpers: the option value parsers, the
        token option (env `SKETCHBOOK_TOKEN`), the tunnel header and token options (env
        `SKETCHBOOK_TUNNEL_{HEADER,TOKEN}`), and the flushing writers of stdout and stderr

    -   `src/server/sketchbook-util-env.ts`: the loading of the `SKETCHBOOK_*` variables of the
        environment file `~/.sketchbook/.env` (`loadEnvFile()`, via `@dotenvx/dotenvx`), and the
        injection of the default options of a command `sketchbook <xxx> [<yyy>]` from
        `SKETCHBOOK_<XXX>[_<YYY>]_FLAGS` (`injectEnvFlags()`, split via `shell-quote`)

    -   `src/server/sketchbook-util-log.ts`: the logger class `Log` (levels `error`, `warning`,
        `info`, `debug`, on stderr or into a file) and the shared instance `log`, used by all
        modules for consistent logging, plus `errorMessage()`, rendering an error with its cause
        chain

    -   `src/server/sketchbook-util-pdf.ts`: the PDF export `pagesToPdf()` of one or more pages,
        one PDF page each: vector from the SVG rendering (via `pdfkit` and `svg-to-pdfkit`,
        embedding the fonts inlined by Excalidraw, decompressed from WOFF2 via `woff2-encoder`),
        or else raster from the PNG rendering

    -   `src/server/sketchbook-util-import.ts`: the import `importPage()` of an SVG or PNG file
        into the scene of a page: a PNG as an image element, an SVG (parsed via `@xmldom/xmldom`,
        flattened via `svgpath`, its `<style>` sheets cascaded via `css-what` and `css-select`) as
        polylines (filled outlines closed and filled, their holes with the page background) and
        image elements, the scene `attachmentPage()` of the preview of an
        attachment (a locked image in a frame `Attachment`, both tagged by `customData`, at the
        size `attachmentSize()`), the tree of the pieces `svgTree()` of an SVG (as cut by the rich
        client), plus the PNG and SVG renderings of the scene (rendered by itself, with SVG images
        inlined, rasterized via `@resvg/resvg-js`)

    -   `src/server/sketchbook-util-agent.ts`: the abstraction of the agent tools `claude`,
        `codex`, and `copilot` (`AgentTool`, with model and effort `Agent`): their availability in
        `$PATH` (`agentAvailable()`, via `which`) and their headless single-reply run on a prompt
        with attached images inside a directory, with the model and effort flags of the tool,
        Claude without any tools, Codex and Copilot limited to reading files of this
        directory, but never any `.env` file (`runAgent()`, via `execa`, with timeout and
        cancellation)

    -   `src/server/sketchbook-util-generate.ts`: the AI generation `generateSvg()` of the content
        of a page by an agent tool, from the source attachment, the style example (built-in, or
        an own SVG inlined or PNG attached), the theme
        (as text), the page PNG (delta), the moved, resized, duplicated, or removed pieces and
        groups of an SVG source on the page (`layoutChanges()`, from the scene of the page), and the
        prompt (embedded into the processing `PROMPT`, with all textual inputs inlined), as the SVG
        document of the reply of the agent

    -   `src/server/sketchbook-util-version.ts`: the class `Version` with `current()` (from
        `package.json`) and `latest()` (NPM registry, via `update-notifier`, cached or direct)

-   `src/client/`: the rich client (React plus `@excalidraw/excalidraw`, own
    `src/client/tsconfig.json` with DOM and JSX), bundled by Vite into `dst/client/`

    -   `src/client/sketchbook-main.tsx`: the entry, self-hosting the Excalidraw fonts and the UI
        font "Source Sans 3" (of the sidebar and the Excalidraw UI), and rendering the dashboard
        for a route without a book (but for a share session the panel of its book), else the panel

    -   `src/client/sketchbook-ui-dashboard.{tsx,styl}`: the dashboard `Dashboard` at the base URL
        (tabs `temp`, `user`, and `project` with the live preview tiles of all books of all their
        shelves, newest first, opening, renaming, cloning, copying, and removing books, the add tab
        creating one or pasting a copied one, and the QR-Code and theme toggles at its top right)

    -   `src/client/sketchbook-ui-panel.{tsx,styl}`: the panel `Panel`, the top-level component
        holding the sidebar (slid out in the view and Zen modes of Excalidraw, with the canvas
        scrolled along) and the editor (the book state, autosave, live preview in the tile,
        change events, the page number in the URL and the browser history, the last selected
        page per book and the viewport per page in the browser storage, theme, page and book export as download, image import into the page, the
        attachment of the page with its download, upload, explosion, and removal, and the AI
        generation with its settings per book in the browser storage, its cancellation, and its
        result cut into pieces, nested into groups like the SVG, reassembled as a group inside its
        frame), the
        floating overlay of the QR-Codes (current browser URL, honoring a reverse proxy path
        prefix, direct and tunnel URL, `qrCodes()` and `QrOverlay` shared with the dashboard), the confirmations of a page removal, of a canvas clearing, and of an
        import or attachment into a non-empty page, and the notice of a book removed by another
        client (offering its re-creation), plus the share session (led back to its book from any
        other route, only reading it in the read-only mode) and the QR-Codes of a share, and the
        embedded client (led back to its book from any other route, except on its renaming)

    -   `src/client/sketchbook-ui-sidebar.{tsx,styl}`: the sidebar `Sidebar` (logo and exit button
        leading to the dashboard, info with the popup of the book information on a click on the
        shelf/book box, with the URIs of the book and its current page (with shelf id and keyword),
        and its shares, created with mode, AI grant, and label, shown, and revoked there, tiles
        with drag and drop, in-place alias editing, cloning, and copying, add tab, paste tab of a
        copied page, footer, where a share session neither reaches the dashboard nor copies or
        pastes, a read-only one only selects pages, and an embedded client (`pinned`) does not
        reach the dashboard)

    -   `src/client/sketchbook-ui-editor.{tsx,styl}`: the editor `Editor` (the Excalidraw canvas,
        the zoom-to-fit button (like `Shift+1` of Excalidraw), the pressure sensitivity (persisted in the browser, `window.SKETCHBOOK_PRESSURE`, also
        toggled by a field in the properties panel of the freedraw tool), QR-Code, and theme
        toggles at its top right, the extra thin stroke width in the properties panel
        (`window.SKETCHBOOK_STROKE_WIDTHS`), the export menu toggle (page and book), the import button (SVG
        or PNG file picker), the attachment button (with its speech-bubble popup of the preview,
        download, upload, explosion, and removal), the AI button (if an agent is available, with its
        speech-bubble popup of the collapsible settings style (plus the upload, renaming, and
        removal of own style images), theme (with a pulldown menu of
        pre-defined ones), model, and effort, the prompt, re-generation, and generation) at its
        top left, the top buttons stacked vertically on a narrow editor and hidden on a tiny one
        (by container queries), the clear button right of the undo/redo buttons at its bottom
        left, the Zen and view mode buttons left of the help button at its bottom right, all hidden
        in the view and Zen modes of Excalidraw (`Alt+R`, `Alt+Z`), leaving just a button
        exiting the mode, the Excalidraw tweaks, like its Zen mode on `Alt+Z` of the key labeled "Z" of
        the keyboard layout, and the permanent view mode of a share session, keeping zoom-to-fit,
        theme, export, and attachment download)
        and the PNG and SVG renderings `render{Png,Svg}()` of a scene

    -   `src/client/sketchbook-style-*.svg`: the example images of the styles of the AI
        generation, copied into `dst/client/`, shown by the rich client and passed to the agent by
        the service

    -   `src/client/sketchbook-api.ts`: the hash route, the embedding flag `EMBEDDED` (query
        parameter `embed`), the access to `/api` (relative URLs only), the clipboard of a copied
        book or page (`{read,write,watch}Clip()`, in the browser storage), and the own style
        images of the AI generation (`{read,write}Styles()`, in the browser storage)

    -   `src/client/sketchbook-util-theme.ts`: the light and dark theme (persisted in the browser)
        and the `@rse/mrcs` color ramps grey, accent (`#336699`), and signal (its complement),
        exposed as CSS variables `--color-<ramp>-{1..32}` and as the Excalidraw stroke (plus red
        `#ff0000` for the refinements of the AI generation) and background palettes
        (`window.SKETCHBOOK_PALETTE`)

    -   `src/client/sketchbook-util-explode.ts`: the explosion `explodeSvg()` of an SVG into its
        pieces (its drawn elements, down into all its groups, each with its path and the paths of
        its groups), each the whole SVG without the other pieces, cropped to its box as measured
        in a hidden, sandboxed frame

    -   `src/client/sketchbook-util-cache.ts`: the persistent cache of the last seen 100 tile
        renderings in the IndexedDB of the browser (`cachedTile()`, `cacheTile()`), from which
        the dashboard and the sidebar show them at once, while refreshing them in the background

-   `src/common/sketchbook-common.ts`: the information shared by server and client (shelf keywords
    and ids, session ids, the rich client URL hash, page, change, and info types, the share type
    `Share` with its default and maximum validity `SHARE_TTL{,_MAX}`, the shift of a
    page by a move `shiftedPage()`, the empty scene, the tags of the preview of an attachment `ATTACHMENT_TAG` and of its pieces
    `PieceTag`, the undrawn SVG elements `SVG_UNDRAWN`, and the styles `STYLES`, own style
    image type `StyleImage`, pre-defined
    themes `THEMES`, default theme `DEFAULT_THEME`, theme expansion `themeRamps()`, suggested
    models per agent tool `AGENT_MODELS`, model syntax `AGENT_MODEL_SYNTAX`, and effort levels
    `AGENT_EFFORTS` with default `DEFAULT_EFFORT` of the AI generation)

-   `etc/`: the build configuration

    -   `etc/stx.conf`: the `@rse/stx` build targets

    -   `etc/tsconfig.json`: the TypeScript compiler configuration of `src/server/` and
        `src/common/`

    -   `etc/vite.config.mts`: the Vite configuration of `src/client/`, bundling it into a single
        JavaScript file in the flat `dst/client/`, copying the current Excalidraw fonts flat into it
        (with their URIs flattened) and the style examples `sketchbook-style-*.svg`, and patching the
        Excalidraw color pickers to take their palettes from `window.SKETCHBOOK_PALETTE`, its stroke
        width picker to also offer `window.SKETCHBOOK_STROKE_WIDTHS`, and its freedraw tool to use the real or
        simulated pressure only with `window.SKETCHBOOK_PRESSURE`, else a constant one, and to
        render `window.SKETCHBOOK_PRESSURE_FIELD` in its properties panel, and its view mode to let
        the laser pointer tool (there toggled by `K` through the client) draw instead of pan

    -   `etc/eslint.mjs`: the ESLint configuration of `src/`

    -   `etc/version.mjs`: the version bumping of `package.json`,
        `plugin/{.claude-plugin,.github/plugin,.codex-plugin}/plugin.json`, and `web/package.json`

    -   `etc/sketchbook-logo-{light,dark}.{svg,ai}`, `etc/sketchbook-icon.svg`: the logo (for light
        and dark backgrounds, with its Illustrator sources) and the icon (also the favicon of the
        rich client), plus `etc/sketchbook-icon-touch.png`, its opaque 180x180 rendering (the
        `apple-touch-icon` of the rich client for "Add to Home Screen" on iOS/iPadOS)

-   `plugin/`: the agent tool plugin, registering the MCP service `sketchbook mcp`
    (`plugin/.mcp.json`) and providing the skill `/sketchbook`
    (`plugin/skills/sketchbook/SKILL.md`), with the manifests of Claude Code
    (`plugin/.claude-plugin/`), Copilot CLI (`plugin/.github/plugin/`), and Codex CLI
    (`plugin/.codex-plugin/`), listed by the marketplaces `.claude-plugin/marketplace.json` (Claude
    Code and Codex CLI) and `.github/plugin/marketplace.json` (Copilot CLI), which are bundled in
    the npm package for `sketchbook setup install`

-   `web/`: the project website (a separate project, see below)

-   `.github/workflows/static.yml`: the GitHub Actions workflow building the website
    (`npm start build` in `web/`, with `SITE_URL` set) and deploying `web/dst/` to GitHub Pages on
    every push to `master` touching `web/`

-   `dst/`: the compiled output (`main` is `dst/server/sketchbook-api.js`, `bin` `sketchbook` is
    `dst/server/sketchbook-cli.js`, the rich client is `dst/client/`) -- never edit it; it is
    regenerated

## Build System

Build orchestration uses `@rse/stx`, not plain npm scripts. The only npm script is `npm start`,
which invokes stx with `etc/stx.conf`:

```
npm start build            # lint + build-cmd + build-client
npm start build-cmd        # tsc (into dst/server/ and dst/common/)
npm start build-client     # tsc check + vite build (into dst/client/)
npm start lint             # eslint on src/**/*.{ts,tsx}
npm start validate         # claude plugin validate ./plugin
npm start publish          # version bump (-i<part>), commit, tag, push, npm publish, GitHub release
npm start publish-minor    # publish with a minor version bump
npm start publish-major    # publish with a major version bump
npm start clean            # remove regularly built files
npm start distclean        # also remove node_modules and package-lock.json
```

No test target is defined.

## Website

The project website under `web/` is a *separate* project with its own `package.json` and
`node_modules/`, so it never enters the npm package of the tool (`files` is `dst` only). Its
infrastructure is taken over from the SpecBook website: an Astro static site (`output: "static"`,
`outDir: "dst"`), styled with Tailwind 4 through `@tailwindcss/vite`, oriented at `@rse/stx` again
(`cd web && npm start <target>` with `web/etc/stx.conf`):

```
npm start build      # lint + astro build
npm start lint       # astro check + eslint on src/**/*.{ts,astro}
npm start dev        # astro dev
npm start preview    # astro preview
npm start clean      # remove dst
npm start distclean  # also remove node_modules and package-lock.json
```

The Astro configuration (`web/etc/astro.config.mjs`) adds a sitemap and a `robots.txt`, and a
post-build integration which strips the Vite content hashes off the emitted `dst/_astro/` assets and
rewrites all references to them. The `site` URL defaults to `https://sketchbook.tools` and is
overridable through the `SITE_URL` environment variable.

The sources are organized as `web/src/pages/index.astro` (the single page, for now just the title
and the setup section), `web/src/layouts/BaseLayout.astro` (head, header, footer, and the page-level
features), `web/src/components/` (`Section-*` for the page sections, `Widget-*` for the reusable
pieces, `Modal-*` for the overlays, and `Feature-*` for the behavioral, markup-less scripts), and
`web/src/data/site.ts` (the site configuration).

The color theme of `web/src/styles/theme.css` is the *light* white/blue one of the SpecBook website.
The website is deliberately *light-only*: there is no dark token set and no theme switcher.

## Code Style

Strict TypeScript conventions are enforced in `src/`: no semicolons (except inside `for`), double
quotes, K&R braces, no braces around single-statement `if`/`while` blocks, vertically-aligned
operators on similar consecutive lines, `/* ... */` block comments with two leading/trailing spaces,
parens around all arrow parameters, and line breaks before `else`/`catch`/`finally`. Match existing
formatting exactly when editing.

## CHANGELOG.md entries

Entries to CHANGELOG.md are minimally 2 and maximally 3 lines long. The first line is always just
the classification and the summary. The description then is just 1 or 2 lines. All lines have to be
line-wrapped at column 100.

