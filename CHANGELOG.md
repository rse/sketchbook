
ChangeLog
=========

0.9.0 (2026-12-09)
------------------

-   IMPROVEMENT [code, docs]: Disable MCP Tool `sketchbook_read`
    Disables `sketchbook_read` (FIXME for later removal), as the skill `/sketchbook` now reads the
    page PNG files of the book directory directly.

-   FEATURE [code, docs]: Excalidraw Sketchbooks with Rich Client, MCP, Skill, and CLI
    Adds Excalidraw books in scopes `temp`/`user`/`project` with a synced, autosaving rich client,
    the CRUD API `/api`, the MCP tools `sketchbook_{open,list,read}`, and the skill `/sketchbook`.

-   FEATURE [code, docs]: Let's Encrypt Certificates for Backing Service
    Adds `-L` (and `-D` for extra DNS names) to `sketchbook service`, serving HTTPS on a public IP
    with an automatically obtained, cached, and renewed short-lived Let's Encrypt certificate.

-   FEATURE [code, docs]: Remote Service with Token Authentication
    Adds `-s` to `sketchbook mcp` for bridging to a remote service, `-k` (token on `/mcp`) to both
    commands, and `-C`/`-K` (HTTPS) to `sketchbook service`.

-   FEATURE [code, docs]: Pipenet Tunnel for Backing Service
    Adds options `-T`, `-S`, and `-N` to `sketchbook service` and `sketchbook mcp`, exposing the
    service endpoints (except `/mcp`) externally through a pipenet.dev tunnel.

-   FEATURE [code, docs]: Backing Service with MCP Bridge
    Adds `sketchbook service` (HTTP endpoints `/hello` and `/mcp`) and turns `sketchbook mcp`
    into a stdio bridge which starts the service detached on the fly (options `-a` and `-p`).

-   FEATURE [code, docs, infr]: Initial Project Infrastructure
    Provides the API class `SketchBook`, the CLI `sketchbook` and the MCP service with just the
    `version` command, plus the build system, the Claude Code plugin, and the website skeleton.

