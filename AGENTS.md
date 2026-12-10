
## About

**Sketch Book (SketchBook)** is the opinionated tooling of *Dr.
Ralf S. Engelschall* for *easy sketching your concepts* -- through an
API class `SketchBook`, a CLI `sketchbook <cmd>`, and an MCP service
`sketchbook mcp` with tools `sketchbook_<cmd>`, where CLI and MCP are
based entirely on the API. Its subject are Excalidraw *sketchbooks*: books
of pages, addressed by URLs `sketchbook:[//{temp,user,project}][/<book>][#<page>|#<alias>]`,
stored as `<scope-dir>/books/<book>/<n>[-<alias>].{excalidraw,png}` plus `index.txt`,
sketched by humans in a React/Excalidraw *rich client* (served at `/`, CRUD API at `/api`,
change events on the WebSocket `/api/events`), and seen by agents through the MCP tools
`sketchbook_open`, `sketchbook_list` and the plugin skill `/sketchbook` (which reads the PNG files).
Scope `temp` is per *session* (header `Sketchbook-Session`), scope `project` binds the
`<git-root>/.sketchbook/` of the session (header `Sketchbook-Project`), unless pinned
by `--project-dir`. The default CLI command opens a book in the browser.
The MCP tools are served over HTTP by the backing service `sketchbook
service start` (which detaches, unless `--foreground`/`-f`, also
serves the web, e.g. `GET /hello`, and is
controlled by `sketchbook service {stop,status}` through its PID file
`~/.sketchbook/service-<port>.pid`), and `sketchbook
mcp` bridges them to stdio, starting the service detached on the fly
and passing through `--addr`/`-a` and `--port`/`-p`. With `--tunnel`/`-T`
(and `--tunnel-server`/`-S`, `--tunnel-name`/`-N`), the service exposes
itself externally through a pipenet tunnel (default server `pipenet.dev`).
With `--service`/`-s <url>`, `sketchbook mcp` bridges to a remote service
instead, and `--token`/`-k` (or `SKETCHBOOK_TOKEN`) authenticates on `/mcp`.
The service serves HTTPS with `--tls-cert`/`-C` and `--tls-key`/`-K`,
or with a Let's Encrypt certificate via `--letsencrypt`/`-L` (and
`--letsencrypt-domain`/`-D`) on a public IP address.

## Repository Layout

-   `src/server/`: the TypeScript sources of the Node.js side
    -   `src/server/sketchbook-api.ts`: the API facade class `SketchBook`
        (methods `version()`, `open()`, `books()`, `pages()`, `read()`,
        `write()`, `remove()`, `rename()`, `move()`, `watch()`) and the
        `version` constant, taken from `package.json`
    -   `src/server/sketchbook-store.ts`: the book store `SketchBookStore`
        (per-book mutex, atomic writes, containment checks, `change` events)
    -   `src/server/sketchbook-url.ts`: the sketchbook URL parser, the
        session ids, and the rich client URL builder
    -   `src/server/sketchbook-cli.ts`: the Commander-based CLI (thin wrapper
        over the API) with the default command (open a book in the browser)
        and the commands `version`, `mcp`, `service {start,stop,status}`, and
        `setup {install,update,uninstall,enable,disable,status}`
    -   `src/server/sketchbook-mcp.ts`: the MCP server factory (thin wrapper over
        the API) with the tools `sketchbook_{open,list,version}` (plus the disabled
        `sketchbook_read`, FIXME: to be removed), the
        stdio-to-HTTP MCP bridge, which starts the service detached on demand,
        and the probing and stopping of the service
    -   `src/server/sketchbook-service.ts`: the Hapi-based HTTP backing service
        with the endpoints `GET /hello` (CORS-enabled, also the identity
        probe), `/mcp` (stateless Streamable HTTP), `/api` (CRUD API and
        WebSocket `/api/events`, both local `Host` only or token), and `/`
        (rich client), optionally exposed through a self-re-establishing pipenet tunnel
    -   `src/server/sketchbook-letsencrypt.ts`: the Let's Encrypt (ACME, via
        `acme-client`) certificate issuing for the service, with HTTP-01
        challenge on port 80 and caching in `~/.sketchbook/letsencrypt/`
    -   `src/server/sketchbook-setup.ts`: the installation of the plugin into
        Claude Code, Copilot CLI, or Codex CLI (through their CLIs, via `execa`),
        from the marketplace bundled in the package, plus the update and
        uninstallation of the CLI itself (via `npm`, with `sudo` if necessary)
-   `src/client/`: the rich client (React plus `@excalidraw/excalidraw`, own
    `src/client/tsconfig.json` with DOM and JSX), bundled by Vite into `dst/client/`
    -   `src/client/main.tsx`: the entry, self-hosting the Excalidraw fonts
    -   `src/client/app.tsx`: the panel (info with toggleable QR-Code, tiles, add tab)
        and the canvas (autosave)
    -   `src/client/api.ts`: the hash route and the access to `/api` (relative URLs only)
-   `src/common/sketchbook-common.ts`: the information shared by server and client
    (scopes, page, change, and info types, and the empty scene)
-   `etc/`: the build configuration
    -   `etc/stx.conf`: the `@rse/stx` build targets
    -   `etc/tsconfig.json`: the TypeScript compiler configuration of
        `src/server/` and `src/common/`
    -   `etc/vite.config.mts`: the Vite configuration of `src/client/`, copying
        the Excalidraw fonts into `dst/client/fonts/`
    -   `etc/eslint.mjs`: the ESLint configuration of `src/`
    -   `etc/version.mjs`: the version bumping of `package.json`,
        `plugin/{.claude-plugin,.github/plugin,.codex-plugin}/plugin.json`,
        and `web/package.json`
    -   `etc/sketchbook-logo.svg`, `etc/sketchbook-icon.svg`: the logo
        and the icon
-   `plugin/`: the agent tool plugin, registering the MCP service
    `sketchbook mcp` (`plugin/.mcp.json`) and providing the skill
    `/sketchbook` (`plugin/skills/sketchbook/SKILL.md`), with the
    manifests of Claude Code (`plugin/.claude-plugin/`), Copilot CLI
    (`plugin/.github/plugin/`), and Codex CLI (`plugin/.codex-plugin/`),
    listed by the marketplaces `.claude-plugin/marketplace.json` (Claude
    Code and Codex CLI) and `.github/plugin/marketplace.json` (Copilot CLI),
    which are bundled in the npm package for `sketchbook setup install`
-   `web/`: the project website (a separate project, see below)
-   `.github/workflows/static.yml`: the GitHub Actions workflow building
    the website (`npm start build` in `web/`, with `SITE_URL` set) and
    deploying `web/dst/` to GitHub Pages on every push to `master`
    touching `web/`
-   `dst/`: the compiled output (`main` is `dst/server/sketchbook-api.js`,
    `bin` `sketchbook` is `dst/server/sketchbook-cli.js`, the rich client is
    `dst/client/`) -- never edit it; it is regenerated

## Build System

Build orchestration uses `@rse/stx`, not plain npm scripts. The only npm
script is `npm start`, which invokes stx with `etc/stx.conf`:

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

The project website under `web/` is a *separate* project with its own
`package.json` and `node_modules/`, so it never enters the npm package of
the tool (`files` is `dst` only). Its infrastructure is taken over from
the SpecBook website: an Astro static site (`output: "static"`,
`outDir: "dst"`), styled with Tailwind 4 through `@tailwindcss/vite`,
oriented at `@rse/stx` again (`cd web && npm start <target>` with
`web/etc/stx.conf`):

```
npm start build      # lint + astro build
npm start lint       # astro check + eslint on src/**/*.{ts,astro}
npm start dev        # astro dev
npm start preview    # astro preview
npm start clean      # remove dst
npm start distclean  # also remove node_modules and package-lock.json
```

The Astro configuration (`web/etc/astro.config.mjs`) adds a sitemap and a
`robots.txt`, and a post-build integration which strips the Vite content
hashes off the emitted `dst/_astro/` assets and rewrites all references
to them. The `site` URL defaults to `https://sketchbook.tools` and is
overridable through the `SITE_URL` environment variable.

The sources are organized as `web/src/pages/index.astro` (the single
page, for now just the title and the setup section),
`web/src/layouts/BaseLayout.astro` (head, header, footer, and the
page-level features), `web/src/components/` (`Section-*` for the page
sections, `Widget-*` for the reusable pieces, `Modal-*` for the
overlays, and `Feature-*` for the behavioral, markup-less scripts), and
`web/src/data/site.ts` (the site configuration).

The color theme of `web/src/styles/theme.css` is the *light* white/blue
one of the SpecBook website. The website is deliberately *light-only*:
there is no dark token set and no theme switcher.

## Code Style

Strict TypeScript conventions are enforced in `src/`: no semicolons
(except inside `for`), double quotes, K&R braces, no braces around
single-statement `if`/`while` blocks, vertically-aligned operators
on similar consecutive lines, `/* ... */` block comments with two
leading/trailing spaces, parens around all arrow parameters, and line
breaks before `else`/`catch`/`finally`. Match existing formatting
exactly when editing.

## CHANGELOG.md entries

Entries to CHANGELOG.md are minimally 2 and maximally 3 lines long.
The first line is always just the classification and the summary. The
description then is just 1 or 2 lines. All lines have to be line-wrapped
at column 100.

