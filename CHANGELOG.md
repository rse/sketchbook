
ChangeLog
=========

1.0.6 (2027-01-XX)
------------------

-   BUGFIX [code, docs]: Tunnel Re-Established on Local DNS Failures
    Keeps a tunnel whose host name is just not resolved locally, warning once instead, and tells
    the tunnel server and the exposed URL apart in the log.

1.0.5 (2027-01-02)
------------------

-   BUGFIX [code, docs]: Tunnel Silently Missing in Access Information
    Lets `access` and `service {start,restart,status}` await an enabled, but not established tunnel
    (e.g. right after a restart) up to 5 seconds, and else report it as not established yet.

-   FEATURE [code, docs]: Environment Variables for Tunnel Options
    Adds `SKETCHBOOK_TUNNEL`, `SKETCHBOOK_TUNNEL_SERVER`, and `SKETCHBOOK_TUNNEL_NAME` as the
    defaults of `--tunnel`, `--tunnel-server`, and `--tunnel-name` of `service` and `mcp`.

1.0.4 (2026-12-30)
------------------

-   FEATURE [code, docs]: Extra Thin Stroke Width in Editor
    Adds a button for the stroke width 0.5, half of the thinnest one of Excalidraw, to the stroke
    width picker of the properties panel, through a further patch of Excalidraw.

-   BUGFIX [code]: Style List of AI Popup Not Repainted on iOS/iPadOS
    Drops the filter on the entire popup, under which its scrolling list of styles kept showing
    empty images and the old selection, in favor of a box shadow and a filter on its arrow only.

1.0.3 (2026-12-30)
------------------

-   FEATURE [code, docs]: Zen Mode and View Mode Buttons in Editor
    Adds buttons left of the help button at the bottom right of the canvas, enabling the Zen mode
    and the view mode of Excalidraw, where also in view mode now only an exit button stays.

1.0.2 (2026-12-21)
------------------

-   BUGFIX [code, docs]: Top Buttons of Editor Overlapping Toolbar on Small Devices
    Stacks the buttons at the top left and right of the canvas vertically on a narrow editor,
    with their popups to the right, and hides them entirely on a tiny editor.

1.0.1 (2026-12-19)
------------------

-   IMPROVEMENT [infr, othr]: Extended Project Website with Sketches, Comparison, and Diagram
    Adds sketch images, a compare widget, and a diagram widget to the title and setup sections of
    the website, and upgrades its dependencies.

1.0.0 (2026-12-19)
------------------

-   FEATURE [code, docs]: Book Pages for Other Tools without Storage Knowledge
    `info --json` reports the index of a book, the index marks blank pages by `blank`, `export -f
    svg --json` exports the SVG renderings of all pages with their index entries at once, and the
    CLI commands pin the shelf `project` by `--project-dir`, also outside a Git working copy.

-   FEATURE [code, docs]: Info Command for Book or Page Existence Check
    Checks without side effects whether a book or page exists by `info`, with exit code `0`
    (existing), `1` (missing), or `2` (error), reporting its information, or as JSON by `--json`.

-   FEATURE [code, docs]: Embedded Rich Client Pinned to its Book
    With the query parameter `embed`, the rich client hides the ways to the dashboard and leads
    any other route back to its book, e.g. inside an `iframe` of another tool.

-   FEATURE [code, docs]: Color Theme of Rich Client by Query Parameter
    With the query parameter `theme=light` resp. `theme=dark`, the rich client starts in this
    color theme, e.g. to follow the theme of an embedding tool.

-   FEATURE [code, docs]: Save Events and Flush Request of Embedded Rich Client
    An embedded rich client notifies its embedding page of its `ready`, `dirty`, `saved`, and
    `error` states by `postMessage`, and saves right away on a `flush` request, answered by
    `flushed`, e.g. before the embedding page removes it.

-   FEATURE [code, docs]: URIs in Book Information of Rich Client
    Shows the URIs `sk://<shelf>/<book>[#<page>]` of the book and its current page, with shelf id
    and (if different) shelf keyword, selectable for copying, in the book information popup.

-   FEATURE [code, docs]: Create Command for Book or Page Pre-Creation
    Pre-creates a book with its first empty page, or an empty page, by `create` (keeping an
    existing one), reporting `(created)` or `(existing)`, or as JSON by `--json`.

-   FEATURE [code, docs]: Rich Client behind Reverse Proxy with Path Prefix
    Completes a missing trailing slash, confines the session cookie to `<prefix>/api`, secures it
    behind TLS termination, and adds the browser URL ("Current") to the QR-Codes.

-   FEATURE [code, docs]: JSON Output of Open Command
    Reports the canonical URI and the direct and tunnel editor URLs of `open` as JSON by `--json`.

-   FEATURE [code, docs]: Framing of Rich Client by Allowed Origins
    The service allows the origins of `--frame-ancestor <origin>` (or `SKETCHBOOK_FRAME_ANCESTORS`)
    (also with CSP wildcards like `http://127.0.0.1:*`) to embed the rich client in an `iframe`.

-   BUGFIX [code]: Mirroring of Books with Aliased Pages from Remote Service
    The local mirror of `sketchbook mcp --service` fetches the renderings of aliased pages by their
    page numbers, as the service rejected their file names and the mirroring failed.

-   BUGFIX [code]: Error Message on Invalid Port in Environment
    Commands like `setup status` report an invalid `SKETCHBOOK_PORT` instead of silently exiting.

-   BUGFIX [code]: No Stale Book Previews in Dashboard of Rich Client
    The dashboard no longer shows the preview of a meanwhile removed book, or an older rendering
    of a book over its newer one.

-   BUGFIX [code]: Accurate Error Messages of Share Command
    `share` no longer reports a failed share creation when only the subsequent determination of
    the service information failed, which invited a retry creating a duplicate share.

-   BUGFIX [code]: No Spurious Closing Strokes of Open Shapes in SVG Import
    The SVG import closes an open filled shape (like a `polyline`) only for its fill, and no
    longer draws its stroke along the closing segment.

-   BUGFIX [code]: No Pinned Project Shelf by Client Commands Starting the Service
    A client command with `--project-dir` starting the local service on demand no longer pins its
    directory as the shelf `project` of the service for all sessions.

-   BUGFIX [code]: Linear-Time Style Sheet Parsing in SVG Import
    The SVG import parses the style sheets of an SVG in linear time, as a crafted style sheet
    could block the service in quadratic time.

-   BUGFIX [code]: Nesting Depth Limit of Groups in SVG Import
    The SVG import limits the nesting depth of plain groups as well, instead of failing on a
    stack overflow with a deeply nested SVG.

-   BUGFIX [code]: Dirty Event of Embedded Rich Client on AI Generation
    An embedded rich client announces the pending save of an AI generation result by `dirty`.

-   CLEANUP [code]: Code Quality Corrections from Linting
    Shares duplicated client options and file pickers, splits overlong functions of service, editor,
    AI generation, and SVG import, validates dropped tiles, and aligns naming, typing, formatting.

0.9.9 (2026-12-17)
------------------

-   FEATURE [code]: Access Command for Service URLs
    Reports the dashboard, MCP, editor, and share URLs of a local or remote service by `access`
    (replacing `share --list`), while `service {start,restart}` print them only with `--verbose`.

-   FEATURE [code]: Read-Only and Read-Write Shares of Books
    Shares a book through a link with a revocable, expiring ticket (read-only, or read-write with
    optional AI generation, under a label), created in the rich client or by the `share` command.

-   BUGFIX [code]: No Service Freeze by Many Pieces in AI Generation
    Bounds the piece tree of an SVG source and matches the page pieces in one pass, as many pieces
    of a large SVG source otherwise blocked the service for minutes to hours on an AI generation.

-   BUGFIX [code]: No Share Tickets in Readable Service Log
    Creates the service log readable only by the user and logs share ids only truncated, as other
    local users otherwise could take over the shares through their tickets in the log.

-   BUGFIX [code]: No Scripts of Attachment SVGs in Service Origin
    Shows the attachment preview of a page through a `data:` instead of a `blob:` URL, as an SVG
    opened from it as a document otherwise ran its scripts with the session of the owner.

-   BUGFIX [code]: No Unbounded Agent Runs by AI Generations of Shares
    Allows a share session only one running AI generation at a time (else HTTP `429`), as a leaked
    share link otherwise spawned any number of agent processes in parallel.

-   BUGFIX [code]: No Service Freeze by Crafted PNG Images in PDF Export
    Skips PNG images above 8192x8192 pixels, 256 MiB decoded, or inflating beyond their size in PDF
    export, as stored PNG renderings or SVG-embedded PNGs otherwise blocked or crashed the service.

-   BUGFIX [code]: No Tunnel Credentials in Tunnel Probe
    Probes the pipenet tunnel without the `--tunnel-header` and `--tunnel-token` credentials, as
    they otherwise leaked every 10 seconds over the (plain HTTP) tunnel URL to the service.

-   BUGFIX [code]: No Service Freeze by Referenced Paths in SVG Import
    Bounds the points of all shapes of an imported SVG to one million, as a long path, repeatedly
    referenced by `<use>`, otherwise exhausted the memory and blocked the service.

-   BUGFIX [code]: No Service Freeze by Many Contours in SVG Import
    Bounds the hole detection of the filled shapes of an imported SVG by an effort limit over all
    shapes, as paths with many contours otherwise blocked the service for seconds to minutes.

-   BUGFIX [code]: No Service Freeze by Crafted Style Sheets in SVG Import
    Bounds the CSS cascade of an imported SVG by the selector tokens matched over all elements, as
    many style rules on many elements otherwise blocked the service for seconds to minutes.

-   BUGFIX [code]: No Service Freeze by Crafted Transforms in SVG Import
    Parses the `transform` attributes of an imported SVG in linear time, as a long attribute
    without matching parentheses otherwise blocked the service for seconds (quadratic regex).

-   BUGFIX [code]: No Service Freeze by Crafted Data URLs in SVG Import
    Parses the `data:` URL of an `<image>` of an imported SVG in linear time, as a long URL without
    any comma otherwise blocked the service for seconds (quadratic regex).

-   BUGFIX [code]: No User Configuration of Codex in AI Generation
    Runs the agent tool `codex` without the user's `config.toml` and execpolicy rules and without
    apps, plugins, hooks, browser, and computer use, as share guests could otherwise reach them.

-   BUGFIX [code]: Encrypted Tunnel Connections of Own Tunnel Server
    Encrypts the tunnel connections of the `tunnel` server by TLS-PSK keyed by the secret tunnel id,
    as tokens, cookies, sketches, and the tunnel id itself otherwise crossed them in cleartext.

-   BUGFIX [code]: No Lockout of Tunnel Registrations by Scanner Noise
    Throttles only requests with a wrong token on the tunnel server of `tunnel`, as requests without
    any token, like those of scanners, otherwise locked out all valid registrations (HTTP `429`).

-   BUGFIX [code]: No Foreign Websites on Service without Token
    Rejects requests to `/api` and `/mcp` with a foreign `Origin`, as any website could otherwise
    subscribe to the change events of all books over the WebSocket `/api/events` of the service.

-   BUGFIX [code]: Token Required for Exposed Service
    Generates a persistent token for a service exposed via tunnel or non-loopback address without
    `--token`, lets local clients authenticate by the local key, and throttles failed logins.

-   BUGFIX [code]: No Local Image Files in PNG Rendering
    Drops the external references of an SVG attachment or embedded SVG image from the renderings
    of a page, instead of letting the PNG renderer read a referenced local file, like `/dev/zero`.

-   BUGFIX [code]: No Local Image Files in PDF Export
    Embeds only data URL images of a page SVG into its PDF export, instead of reading any local
    file referenced by an image of the untrusted SVG, like a PNG of the host or `/dev/zero`.

-   BUGFIX [code]: No Symbolic Links in Books
    Rejects a book whose `books` directory, book directory, or files are symbolic links, as those
    of an untrusted project shelf could redirect reads, writes, and deletes outside the shelf.

-   BUGFIX [code]: No Lockout of Valid Tickets and Generated Token by Throttling
    Throttles failed authentications of the service only for a token given by `--token`, so bogus
    attempts can no longer lock out valid tickets, share tickets, and a generated token.

-   BUGFIX [code]: Throttled Token Guessing on Tunnel Server
    Throttles failed token authentications on the registration and status of the `tunnel` server
    (HTTP `429`), instead of allowing an unlimited online brute-force of its token.

-   BUGFIX [code]: Import of MCP Bridge Confined to Working Directory
    Reads the `input` file of `sketchbook_import` only inside the working directory, never through
    a symbolic link, instead of passing any SVG or PNG file of the user on to the service.

-   BUGFIX [code]: Export of MCP Bridge Confined to Working Directory
    Writes the `output` file of `sketchbook_export` only as a PNG, SVG, or PDF file inside the
    working directory, never through a symbolic link, instead of overwriting any file of the user.

-   BUGFIX [code]: No Framing of Rich Client by Foreign Websites
    Serves the rich client with `X-Frame-Options` and CSP `frame-ancestors`, as a foreign website
    could otherwise frame it and trick the user into removing books or pages (clickjacking).

-   BUGFIX [code]: No Service Freeze by Crafted Fonts in PDF Export
    Extracts the inlined fonts of a page SVG in linear time, instead of letting a crafted
    `@font-face` rule block the service for minutes by catastrophic regex backtracking (ReDoS).

-   BUGFIX [code]: No Service Freeze by Crafted Style Sheets in SVG Import
    Strips the comments of the `<style>` sheets of an imported SVG in linear time, instead of
    letting many unterminated `/*` block the service for minutes by quadratic rescanning.

-   BUGFIX [code]: No Service Freeze by Crafted Themes in AI Generation
    Rejects a theme of more than 8 color ramps or more than 64 colors per ramp, instead of letting a
    theme like `x:#808080/999999999` block the service and exhaust its memory.

-   BUGFIX [code]: No Service Freeze by Crafted Sizes in SVG Import
    Parses the `width` and `height` of an imported or attached SVG in linear time, instead of
    letting a long digit run block the service by catastrophic regex backtracking (ReDoS).

-   BUGFIX [code]: Validated Grants of Share Command
    Rejects an unknown `--grant` of `share` at once, as `argParser()` of Commander replaced the
    validation of its choices, so it failed only later at the service.

-   BUGFIX [code]: No Re-Created Book by AI Generation
    Fails an appending AI generation whose book was removed or renamed meanwhile, as it otherwise
    re-created the book under its old name with only the generated page.

-   BUGFIX [code]: No Stale Book Tiles after Dashboard Actions
    Lets renaming, removing, cloning, and pasting books await the listing following one in flight,
    as a click on a stale tile otherwise re-created a just renamed book empty.

-   BUGFIX [code]: No Leaks and Failures of Service in Edge Cases
    Accepts a share clone with target `null` (instead of HTTP `500`), starts no heartbeat on a
    closed WebSocket, drops the cached hashes of gone books, and stops on cyclic error causes.

-   BUGFIX [code]: Robust SVG Import and PDF Export
    Honors `inherit !important` declarations in the SVG import and skips corrupt inlined fonts with
    a warning in the PDF export, instead of a grey fallback resp. a failed export.

-   BUGFIX [code]: MCP Bridge Files below Directories Starting with Dots
    Accepts `input` and `output` files of the MCP bridge in sub-directories like `..cache`, which
    the containment check wrongly treated as outside of the working directory.

-   BUGFIX [code]: Rich Client Buttons on Touch Devices and Read-Only Shares
    Keeps the hover colors of the dashboard tile actions and add tab from sticking after a tap, and
    the lone download button of an attachment of a read-only share at the bottom left.

-   CLEANUP [code]: Lint Corrections
    Corrects outdated comments on shares, shadowed and magic names, duplicated helpers, the import
    cycle of `shareOf()`, the ticket error message of `open`, and the formatting across `src/`.

0.9.8 (2026-12-16)
------------------

-   BUGFIX [code]: Saving of Grid and Background Changes in Rich Client
    Saves a page also on a sole change of its grid or canvas background, and on changes through
    the context menu, which Excalidraw reported as a still pressed pointer, deferring the save.

-   IMPROVEMENT [code]: Fewer Catalog Listings in Dashboard
    Lists the books at most once per second on changes, instead of on every change event, like
    each autosave of a page edited in another client.

-   IMPROVEMENT [code]: Throttled Storing of Viewports in Rich Client
    Writes the remembered viewports at most every half second and once hidden, instead of on every
    scroll and zoom event.

-   IMPROVEMENT [code]: No Double Tile Refreshes on Own Page Changes in Rich Client
    Skips the refresh of all tiles on the change event of an own page addition, removal, move,
    clone, or paste, as the action itself refreshed them already.

-   IMPROVEMENT [code]: No Re-Downloads after Autosave in Rich Client
    Skips the re-download of the page list, rendering, and scene on the change event of an own
    autosave, and caches the saved rendering instead.

-   IMPROVEMENT [code]: Faster Explosion of Large SVG Attachments
    Cuts each piece out of the SVG stripped of all pieces, instead of removing all other pieces
    from a copy of the whole SVG.

-   IMPROVEMENT [code]: Faster Index Updates of Books
    Reuses the hashes of the unchanged page renderings on every update of the index of a book,
    instead of reading and hashing all of them again.

-   IMPROVEMENT [code]: Concurrent Fetches of Mirrored Renderings
    Fetches the changed page renderings of a book mirrored from a remote service concurrently,
    instead of one after another.

-   FEATURE [code, docs]: Laser Pointer in Rich Client
    Enables the laser pointer tool of Excalidraw again (`K`), also in its view mode (`Alt+R`),
    where it draws its trail instead of panning the canvas.

-   IMPROVEMENT [code]: Sidebar Shadow in Rich Client
    Casts the island shadow of the sidebar rightwards onto the editor, instead of downwards,
    where it looked like a plain border.

-   BUGFIX [code]: Quick Page Additions in Rich Client
    Serializes quick consecutive additions of a page (like a double-click), so they no longer pick
    the same page number and miscount the following page changes of other clients.

-   BUGFIX [code]: Page after a Removed Page in Rich Client
    Keeps the canvas, the local edits, and the undo history of the page after a removed page,
    instead of reloading it as if it was removed itself.

-   BUGFIX [code]: Direct URL of Service on Wildcard Address
    Accepts the external addresses of a service listening on a wildcard address in the "Host"
    header, so its advertised direct URL also works without a token.

-   BUGFIX [code]: Moved Preview without Background in AI Generation
    Takes the frame of a cut SVG preview without a background piece as its reference, so a move of
    the whole preview is no longer reported to the agent as a move of all its pieces.

-   BUGFIX [code]: Image Sizes of SVG Import
    Applies the viewport of a "use" of a "symbol" and of a nested "svg", and resolves percentage
    lengths, so the images of SVGs exported by Excalidraw keep their sizes.

-   BUGFIX [code]: Stroke Opacity of SVG Import
    Imports a filled and stroked shape with differing fill and stroke opacities as two elements,
    so its stroke no longer takes the opacity of its fill.

-   BUGFIX [code]: Missing Glyphs in PDF Export
    Embeds all font subsets inlined by Excalidraw per font family and draws each text run with the
    one having its glyphs, so mixed Latin, Cyrillic, or CJK text no longer misses glyphs.

-   BUGFIX [code, docs]: Zen Mode Shortcut on Non-US Keyboard Layouts in Rich Client
    Toggles the Zen mode of Excalidraw on `Alt+Z` of the key labeled "Z" of the keyboard layout,
    instead of the physical US key (e.g., "Y" of a German layout).

-   IMPROVEMENT [code, docs]: Own Buttons and Sidebar Hidden in View and Zen Modes of Rich Client
    Hides the buttons and the clear button of the canvas and slides the sidebar out (keeping the
    drawing in place) in the view and Zen modes of Excalidraw (`Alt+R`, `Alt+Z`), like its own UI.

-   FEATURE [code, docs]: Remembered Page and Viewport in Rich Client
    Opens a book without an explicit page at its last selected page, and shows each page at its last
    canvas position and zoom level, both remembered per browser in its local storage.

-   BUGFIX [code, docs]: Style Sheets of SVG Import
    Applies the rules of the `<style>` sheets of an imported SVG in the order of the CSS cascade, so
    shapes styled through CSS classes or selectors no longer get the default colors.

-   BUGFIX [code]: Session Cookie of Rich Client through Tunnel
    Accepts the session cookie of a rich client opened through the tunnel also for its change events
    and its changes, as the tunnel replaces the "Host" header, and marks it secure there again.

-   BUGFIX [code]: Renaming and Error Reporting in Dashboard
    Opens no book while its renaming is in flight, keeps the error of a failed user action across
    background listings, and fetches the service information also after a failed first listing.

-   BUGFIX [code]: Autosave into Shifted Pages in Rich Client
    Follows the shift of the current page by a removal, insertion, or move at once, so an autosave
    meanwhile no longer overwrites another page, and keeps the canvas of an unaffected page.

-   BUGFIX [code]: AI Generation into Shifted Pages
    Stores the generated content into the very page it was generated for, even if other pages were
    removed, inserted, or moved meanwhile, and fails if the page itself was removed.

-   BUGFIX [code]: Large Prompts of AI Generation with Copilot
    Passes the prompt to Copilot on stdin instead of as one argument, which failed for large pages.

-   BUGFIX [code]: Await through Interrupted Tunnel
    Lets "await" retry on a 404 or gateway error of a tunnel or proxy, instead of reporting the
    book or page as removed or failing, and also on a failed reading of the index.

-   BUGFIX [code]: Timeout of PDF Export in Rich Client
    Exempts the PDF exports of a page or book from the read timeout of 60 seconds.

-   BUGFIX [code]: Reporting of an Already Running Service
    Lets "service start" warn about an unhonored "--token" of an already running service, and
    report the endpoints of an older one instead of failing on its missing URLs.

-   BUGFIX [code]: Combined Renaming and Moving of a Page
    Rejects an invalid target position of a combined renaming and moving of a page via "/api"
    before the renaming, so the request no longer fails after having renamed the page.

-   BUGFIX [code]: Precedence of the Tunnel Token
    Lets "--tunnel-token" replace a given "Authorization" header of any letter case.

-   BUGFIX [code]: Import of SVG Images with Plain Data URLs
    Converts embedded images with percent-encoded data URLs into Base64 ones on an import of an
    SVG, instead of corrupting them, so also their text is rendered.

-   BUGFIX [code]: Increasing Delay of Re-Establishing the Tunnel
    Resets the delay of re-establishing the tunnel only after a successful probe, so a tunnel
    failing right after its registration backs off instead of re-registering every second.

-   IMPROVEMENT [code]: Quiet Service Control
    Adds option "--quiet"/"-q" to "service {start,restart,stop}", printing only errors.

-   BUGFIX [code]: Robust Import of SVG Images
    Sizes an SVG with relative "width"/"height" (like "100%") by its view box, rejects too long
    contours cleanly, and renders the text of embedded SVG images also on an import.

-   BUGFIX [code]: Laser Pointer Shortcut and Sticky Hover in Rich Client
    Blocks the disabled laser pointer also on Caps-Lock "K" and on focused radio inputs, and stops
    the hover of the sidebar buttons and tabs from sticking after a finger tap.

-   BUGFIX [code]: Laser Pointer Entry in Help Dialog
    Removes the shortcut of the disabled laser pointer tool from the help dialog of Excalidraw.

-   BUGFIX [code]: Cancellation of Early Disconnected AI Generation
    Cancels the AI generation also for a client disconnecting before its page is resolved.

-   CLEANUP [code]: Label of the Direct URL on Service Start
    Labels the QR-Code and the URLs of the direct dashboard URL as "direct" instead of "local",
    also for a service bound to a non-loopback address, where the local URL is the direct one.

-   IMPROVEMENT [code]: Page Number in URL and Browser History
    Keeps the page number of the rich client URL in step with the current page, and lets the
    browser back and forward buttons switch between the visited pages without a reload.

-   BUGFIX [code]: Project Shelf of Sessions outside Git
    Lets a client outside a Git working copy explicitly bind its session to no project, so its
    shelf "project" is unavailable instead of the one of the client which started the service.

-   BUGFIX [code]: Project Shelf of Sessions on Services with Token
    Binds a session to its project through the local key "~/.sketchbook/service-<port>.key", also
    on a service with a token, instead of letting all sessions share the one of its starter.

-   IMPROVEMENT [code]: Warning on Options Unhonored by a Running Service
    Lets "mcp" and the CLI commands warn if an already running service does not honor their
    options "--tunnel" or "--token", which only a "service restart" applies.

-   FEATURE [code]: QR-Codes on Service Start
    Lets "service {start,restart}" show the QR-Codes of the direct and tunnel dashboard URLs,
    if the terminal is interactive and supports colors, Unicode block characters, and their width.

-   IMPROVEMENT [code]: Awaiting the Tunnel on Service Start
    Lets "service {start,restart}" await the tunnel up to 10 seconds before reporting the URLs,
    and notes a tunnel absent from an already running service, to be applied through a restart.

0.9.7 (2026-12-15)
------------------

-   IMPROVEMENT [code]: Smaller Pieces of Exploded SVG Attachments
    Drops the definitions (gradients, patterns, markers, clip paths, masks, filters, and symbols)
    a piece no longer references, so it no longer carries the ones of all other pieces.

-   IMPROVEMENT [code]: Faster Rendering of Imported and Generated Pages
    Determines the size of the PNG rendering of a page without parsing its SVG rendering a second
    time, which halves this effort on every import, attachment, and AI generation.

-   BUGFIX [code]: Bounded PNG Rendering of Imported and Generated Pages
    Limits the PNG rendering of a page to 8192 pixels per side, so an imported or generated SVG or
    PNG declaring a huge size can no longer exhaust the memory of the service.

-   BUGFIX [code]: Theme Toggle on Exhausted Browser Storage
    Ignores a failing storage of the chosen theme, which otherwise aborted the theme toggle of the
    rich client halfway, leaving its logo and dialogs in the old theme.

-   BUGFIX [code]: Error Messages on Reading Attachments
    Reports a failed read of the attachment of a page like all other requests of the rich client,
    with the hint on an expired session and the error message of the service.

-   BUGFIX [code]: Stalled Clients After Changes Through a Tunnel
    Times out the reads of the rich client after 60 seconds, and replaces its event stream once
    the new heartbeat of the service stays silent for 50 seconds, so a stalled transfer or a dead
    connection (e.g. through a tunnel) no longer stops it from showing later changes.

-   BUGFIX [code]: Renewal Loop of Let's Encrypt Certificates
    Waits for the renewal time of a certificate in steps below the timer limit of Node.js, as the
    renewal of the service otherwise fired at once and looped, swapping in the same certificate.

-   BUGFIX [code]: Stale Dashboard on Exhausted Browser Storage
    Ignores a failing storage of the last books and tab of the dashboard (e.g. by an exhausted
    quota), which otherwise kept it from showing the listed books or switching the tab.

-   BUGFIX [code]: Lost Edit on Showing a Generated Page
    Saves a pending edit of the shown page before the rich client switches to the page of a
    finished AI generation, which otherwise dropped the edit made during the generation.

-   BUGFIX [code]: Overwritten Page on Appending a Generated Page
    Determines the number of a page appended by an AI generation under the lock of the book, so
    a page appended concurrently by another client is no longer overwritten.

-   BUGFIX [code]: Reverted Change Ending the Await Command
    Lets `sketchbook await` keep waiting when a page or book returns to its known state (e.g. by
    an undo), instead of reporting this state as a change.

-   BUGFIX [code]: Hardened SVG Import
    Bounds the references of imported SVGs to symbols and the number of their visited elements,
    and escapes their image URLs in the rendering, against excessive or malicious content.

-   BUGFIX [code]: Silent Cloning of Whole Page for an Attachment
    Rejects the attachment `@` of a page in `POST /api/clone`, like the other operations without
    attachment support, instead of silently cloning the whole page.

-   BUGFIX [code]: Lost Edit on Foreign Change During a Save
    Lets the rich client reload a page changed by another client only after its own save in
    progress, as it otherwise showed the foreign scene while the service kept the local one.

-   BUGFIX [code]: Await Command Ending on Unreachable Service
    Lets `sketchbook await` retry a failed read of the book (e.g. during a restart of the service
    or a glitch of a tunnel) on its next check, instead of ending with an error.

-   BUGFIX [code]: More Robust SVG Import
    Ignores non-numeric transforms, points, and view boxes, skips the hole detection of shapes with
    over 1000 contours, and rounds the corners of rects without `ry` like the SVG renderers.

-   BUGFIX [code]: Export Format by File Extension in MCP Bridge
    Lets `sketchbook_export` of `sketchbook mcp` default to the format of the extension of its
    local `output` file, instead of silently writing a PDF into e.g. a `*.svg` file.

-   REFACTOR [code]: Shared Service Access of CLI Commands
    Lets the commands `open`, `export`, `import`, `remove`, and `await` reach the service and build
    their request headers through one shared `serviceAccess()` instead of five copies.

0.9.6 (2026-12-14)
------------------

-   FEATURE [code, docs]: Book Information Popup in Sidebar
    A click on the shelf/book box shows the creation and last modification times and the numbers
    of pages and attachments of the book, provided by the new `GET /api/{shelf}/{book}/info`.

-   IMPROVEMENT [code, docs]: Nested Pieces of Exploded SVG Attachments
    Cuts SVG previews down into all groups, nested as Excalidraw groups (reached by double-clicks),
    where the AI groups each logical unit and the layout changes report moved groups as a whole.

-   IMPROVEMENT [code]: Closing of AI Popup on Generation
    Closes the AI popup on pressing Re-Generate or Generate, where the AI button shows the progress.

-   IMPROVEMENT [code]: Accent Color of AI Button During Generation
    Shows the AI button in the blue accent color of its spinner instead of the brown signal color.

-   BUGFIX [code]: Sidebar Not Following Current Page
    Scrolls the sidebar to the current page, e.g. one appended by a generation, and to its end
    (revealing the add tab) for the last page.

0.9.5 (2026-12-14)
------------------

-   FEATURE [code, docs]: Own Style Images in AI Mode
    Uploads own SVG or PNG style example images (up to 1 MB) in the AI popup, renameable and
    removable, kept in the browser storage for all books, and passed with `POST /api/generate`.

-   IMPROVEMENT [code]: Caret of Theme Pulldown in AI Popup
    Draws an own caret, inset from the right edge, instead of the native one sticking to it.

-   BUGFIX [code]: Lost Attachment of Page Appended by AI Generation
    Counts the page creation as local, so its change event no longer shifts the shown page,
    whose autosave then wrote the assembled pieces into a further page without the attachment.

0.9.4 (2026-12-14)
------------------

-   FEATURE [code, docs]: Zoom-to-Fit Button in Rich Client
    Adds a button right of the pencil pressure toggle at the top right of the canvas, which zooms
    and scrolls to fit all elements of the page, like "Zoom to fit all elements" (`Shift+1`).

-   FEATURE [code, docs]: Explode Attachment Preview into Movable Pieces
    Cuts an SVG attachment preview into one movable image per drawn piece, in place and order.
    AI results come cut and grouped in their frame. *Explode* ungroups the pieces.

-   FEATURE [code, othr, docs]: Page Attachments
    Every page carries an optional PNG or SVG attachment `#<page>@`, exchanged via CLI, REST, MCP,
    and an editor popup, whose preview (in a frame `Attachment`) becomes the page content.

-   FEATURE [code, docs]: AI Mode of Rich Client
    Generates a page as SVG attachment by the `--agent` tool (Claude, Codex, or Copilot, confined to
    its directory, never reading `.env`) from attachment, style, theme, red-marked page, and prompt.

-   FEATURE [code, docs]: CLI Command `sketchbook await`
    Waits for a change of a page or book (relative to a known state hash), followed by a delay
    without further changes, through the change events of the service.

-   FEATURE [othr, docs]: Looping Conversion of Skill `/sketchbook convert --loop`
    Awaits every change of the page via `sketchbook await` and re-converts the page into its SVG
    file, until stopped by the user or the removal of the page.

-   IMPROVEMENT [code, docs]: Layout Changes of Pieces in AI Mode
    Passes moved, resized, duplicated, and removed pieces of an SVG preview to the agent as exact
    layout changes of the elements of the SVG, which the prompt requires to apply.

-   IMPROVEMENT [code, docs]: Model and Effort Selection of AI Mode
    The AI popup selects the model (per agent tool, with suggestions) and the effort (`auto`, `low`,
    `medium`, `high`), remembered per book. Defaults to `low`, where `auto` uses the tool default.

-   IMPROVEMENT [code, docs]: Single-Turn Generation of AI Mode
    The agent gets the images attached and replies with the SVG, without any file round-trips (and
    for Claude without tools and default system prompt), cutting a generation from 41s to 24s.

-   BUGFIX [code]: Hover Effect of Tiles and Tabs with Pen on Touch Devices
    Gates the hover effects by the current pointer (mouse or pen) instead of the primary one,
    so a hovering Apple Pencil highlights tiles and tabs, while a finger touch never sticks.

-   BUGFIX [othr]: Conversion of Skill `/sketchbook convert` Without Scene
    Comprehends the sketch from its rendering alone, as the scene of a large sketch exceeds the
    MCP output limit and let the agent fall back to parsing the page file.

0.9.3 (2026-12-13)
------------------

-   FEATURE [code, docs]: MCP Tools `sketchbook_export` and `sketchbook_import`
    Export a page or book and import an image like the CLI, where the stdio bridge writes and
    reads the local files `output` and `input`, else as embedded resource and `data`.

-   FEATURE [othr, docs]: Sub-Commands of Skill `/sketchbook`
    Splits the skill into `open`, `export`, `import` (format by file extension), and `convert`
    (high-fidelity SVG redrawn by the agent), and shows their synopsis without arguments.

-   FEATURE [code, docs]: Import of SVG and PNG Images into Pages
    Replaces a page by an image via `POST /api/{shelf}/{book}/{page}`, `sketchbook import`, and
    an import button in the rich client, converting SVGs into native Excalidraw shapes.

-   FEATURE [code, docs]: Cloning and Copy & Paste of Books and Pages
    Duplicates books (also onto other shelves) and pages (also into other books) via
    `POST /api/clone` and clone, copy, and paste buttons on the dashboard and in the sidebar.

-   IMPROVEMENT [code, docs]: Labeled Buttons in Sidebar and Dashboard
    Replaces the back arrow of the sidebar by a large "Exit Book" button above the book name,
    and labels the add tabs as "Create Page" and "Create Book".

0.9.2 (2026-12-13)
------------------

-   FEATURE [code, docs]: Dashboard of All Books in Rich Client
    Shows at the base URL (also `#/X-<id>`) live preview tiles of all books per shelf kind,
    to open, create, rename (`PATCH /api/{shelf}/{book}`), and remove books; URL on `service start`.

-   FEATURE [code, docs]: Removal of Books
    Removes a page or an entire book via `DELETE /api/{shelf}/{book}`, `sketchbook_remove`,
    `sketchbook remove <uri>`, and the dashboard, which then blocks autosaves and drops mirrors.

-   FEATURE [code, docs, infr]: SVG and PDF Exports of Pages and Books
    Stores an SVG rendering per page, generates vector PDFs of pages and whole books on `/api`,
    adds an export menu to the rich client, and `sketchbook export [-f png|svg|pdf] <uri>`.

-   FEATURE [code, docs]: MCP Tool for Reading Pages
    Adds `sketchbook_read`, returning page renderings (and scenes) for clients without file access,
    like the PowerPoint Claude Plugin, used by `/sketchbook` only if the files are unreadable.

-   IMPROVEMENT [code, docs]: Cached Tiles in Rich Client
    Shows the last seen books and tiles at once from a browser cache (100 tiles in IndexedDB),
    refreshes them in the background, replacing only changed ones, and spins on missing ones.

-   IMPROVEMENT [code, docs]: QR-Code and Theme Toggles on Dashboard
    Adds the QR-Code toggle (of the dashboard URL) and the theme toggle to the top right of the
    dashboard, like the ones of the editor.

-   IMPROVEMENT [code, docs]: Touch-Friendly Sidebar and Non-Selectable UI
    Adds a back arrow button to the book box of the sidebar (leaving to the dashboard like the
    logo), enlarges the tile buttons to match, and makes the UI non-selectable except for inputs.

-   IMPROVEMENT [code]: Accent Color for Focus and Hover in Rich Client
    Marks focused/hovered Excalidraw buttons with an accent (blue) instead of signal (brown) border,
    but own canvas buttons with none, and focused input fields with a mid-blue background.

-   IMPROVEMENT [code]: Thinnest Stroke Width by Default
    Starts all tools of the rich client with the thinnest stroke width (instead of the "bold" one
    of Excalidraw) on each shown page, as long as no other one is chosen there.

-   IMPROVEMENT [code, docs]: Sliding Rich Client Sessions
    Renews a still valid session cookie on every load of the rich client, so a bookmarked base URL
    of a service with a token keeps working without any ticket while used at least every 30 days.

-   IMPROVEMENT [code, docs]: Report MCP Endpoints on CLI
    Prints per scope (local, direct, tunnel) the dashboard URL and the MCP endpoint `/mcp` on
    `sketchbook service start`, `restart`, and `status`, for setting up remote MCP connectors.

-   IMPROVEMENT [code]: Darker and Lighter Accent and Signal Colors
    Adds a darker and a lighter variant of the accent and signal colors to the stroke and
    background palettes of the Excalidraw color pickers.

-   IMPROVEMENT [code]: Reduced Drawing Latency in Rich Client
    Defers the tile preview and autosave of a stroke or drag to its end, throttles the preview,
    and keeps the Excalidraw props stable, so pen input is no longer delayed by re-renderings.

-   BUGFIX [code, docs]: Rich Client as Home Screen Web App on iOS/iPadOS
    Provides a PNG `apple-touch-icon` (instead of the generic letter icon), and an opaque top strip
    in standalone mode, from which iOS 26+ colors its status bar (instead of blurring the page top).

-   BUGFIX [code, docs]: Forgotten Tunnels Answering 404
    Probes the tunnel every 10s (first after 2s) via `/probe` to keep it alive behind proxies, and
    re-establishes it after a 404 or two failed probes, e.g., when a quick restart lost its name.

-   BUGFIX [code, docs]: Lost Rich Client Sessions on Service Restarts
    Signs the session cookie statelessly with the token and keeps it 30 days to survive restarts,
    and asks for a fresh QR-Code or URL on a rejected ticket or session instead of "invalid token".

-   BUGFIX [code]: Lost Local Edits in Rich Client
    Keeps a local edit or page switch made while a foreign change is fetched, and saves a pending
    edit before reloading on a changed route, instead of silently discarding it.

-   BUGFIX [code]: Failing Plugin Listing in Setup Status
    Lets `sketchbook setup status` fail if `<cli> plugin list` fails, instead of misleadingly
    reporting the plugin as not installed.

-   REFACTOR [code, infr, othr]: Code Quality Cleanups
    Factors out the TLS setup, tunnel acceptor, and MCP result rewrite of long functions,
    unifies missing-file handling in the store, and corrects typings, naming, and comments.

-   REFACTOR [code, docs]: Theme Module as Utility of Rich Client
    Renames `sketchbook-ui-theme.ts` to `sketchbook-util-theme.ts`, as it holds no UI component.

0.9.1 (2026-12-13)
------------------

-   IMPROVEMENT [code, docs, infr]: Version Hint on Open Command
    Lets `sketchbook open`, the regular command, warn about a newer version like
    `sketchbook version` does, as known from the cached background check.

-   IMPROVEMENT [docs]: Command Descriptions after Synopses in README
    Places the description of each CLI command directly after its own synopsis, instead of
    all descriptions after one big synopsis block.

-   IMPROVEMENT [othr]: Skill Output Labels
    Separates the page and the state in the reports of `/sketchbook` through `,` and `▷`
    (like `URI ▶ <uri>, page <n> ▷ updated`).

0.9.0 (2026-12-13)
------------------

-   IMPROVEMENT [code]: Backing-Off Reconnection of Local Mirror
    Re-connects the local mirror of `sketchbook mcp` to the change events of a remote service with
    a delay growing up to 60s, instead of every 2s with a warning each time.

-   IMPROVEMENT [code]: No Tile Reload on Alias Change
    Keeps the tiles of the rich client on a renaming of a page alias, as it never changes a
    rendering, instead of fetching the PNGs of all pages again.

-   IMPROVEMENT [code]: Logged Internal Errors of REST API
    Writes unexpected failures of `/api` into the service log (stderr or log file), like `/mcp`
    already does, so a detached service no longer loses them.

-   REFACTOR [code]: Split Rich Client into Panel, Sidebar, and Editor
    Splits `sketchbook-ui.{tsx,styl}` into `sketchbook-ui-{panel,sidebar,editor}.{tsx,styl}`,
    shares `renderPng()`, and renames `sketchbook-theme.ts` to `sketchbook-ui-theme.ts`.

-   BUGFIX [code]: Following Foreign Page Moves in Rich Client
    Passes the former position of a moved page in its change event, so the rich client follows a
    page move of another client and no longer autosaves a pending edit onto another page.

-   BUGFIX [code]: HTTP 404 on Missing Page File
    Answers a read of a missing scene or rendering of an existing page through `/api` with
    HTTP 404 instead of HTTP 500, like all other cases of a missing book or page.

-   BUGFIX [code]: No Leaked Tile Previews in Rich Client
    Creates the object URLs of the tile previews only once all PNGs are fetched, so a failed
    refresh of the tiles no longer leaks the previews already fetched.

-   BUGFIX [code]: No Leaked Log File Descriptor of Service Start
    Closes the log file of a detached service start even if spawning the service fails, as the
    long-running `sketchbook mcp` bridge else leaked one descriptor per failed start.

-   BUGFIX [code]: No NPM Required for Development Uninstallation
    Requires `npm` on `sketchbook setup uninstall` only outside development mode, as only then
    it uninstalls the CLI itself.

-   BUGFIX [code]: No Skipped Foreign Changes after Failed Page Operation
    Counts a page creation, deletion, or move of the rich client as its own only if it succeeds,
    as a failed one else let the client ignore the next foreign change of the book.

-   BUGFIX [code]: No Mirroring after Bridge Shutdown
    Rejects mirroring a book once the local mirror of `sketchbook mcp` is closed, as it else left
    files behind and kept reconnecting to the change events of the remote service.

-   BUGFIX [code]: No Misread Default Options
    Rejects a value-taking option given last in `SKETCHBOOK_<XXX>[_<YYY>]_FLAGS` (else taking the
    first argument as value), and validates an option following one with an optional value.

-   BUGFIX [code]: Consistent Index of Local Mirror
    Removes stale renderings of the local mirror only after writing its `index.json`, so it never
    lists a missing PNG, and recovers from an unparseable local `index.json`.

-   BUGFIX [code]: Correct Tiles after Foreign Page Deletion
    Refreshes the tiles of the rich client only after following a page deletion of another
    client, so no tile keeps the preview of a deleted or shifted page.

-   BUGFIX [code]: Case-Insensitive Domains of Service
    Accepts a `Host` header with a domain of `--letsencrypt-domain` case-insensitively, as an
    uppercase domain else rejected every token-less request with HTTP 421.

-   BUGFIX [code]: No Partial Page Update on Invalid Position
    Validates the position of `PATCH /api/<shelf>/<book>/<page>` before its alias change, so a
    rejected request no longer leaves the alias renamed.

-   BUGFIX [code]: No Blank Rich Client on Malformed URL or Denied Storage
    Keeps a malformed escape in the location hash verbatim and tolerates a denied
    `localStorage`, as both aborted the start of the rich client.

-   BUGFIX [code]: No Lost Project Shelf Registrations
    Re-loads `projects.json` before a new registration and caches it only after its write,
    so services on other ports or a failed write no longer drop registered project shelves.

-   BUGFIX [code]: No Service Stop on No-Op Update
    Lets `sketchbook setup update` stop the running service only on an actual update or re-build.

-   BUGFIX [code]: No Leaked Book Watchers and Sessions in Service
    Drops the change subscription of a WebSocket closed during its setup, and caps the
    session cookies of the rich client at 1000, evicting the oldest ones.

-   BUGFIX [code]: No Hanging Open Command and MCP Bridge
    Times out the requests of `sketchbook open` after 30s, and answers a malformed result of
    `sketchbook_open` on a remote service with an error instead of not at all.

-   BUGFIX [code]: No Overwritten Pages on Concurrent Saves
    Queues the saves of the rich client, so a pending save no longer overtakes the removal
    or move of a page and overwrites a renumbered page.

-   BUGFIX [code]: Status of TLS Service
    Probes a service closing the plain HTTP connection over HTTPS, so `sketchbook service`
    `status` and `start` no longer report a running TLS service as not responding.

-   BUGFIX [code]: Private Mirror and Non-Empty Tunnel Token
    Creates the local mirror of the books of a remote service readable by its owner only,
    and refuses an empty token of `sketchbook tunnel`.

-   BUGFIX [code]: No Leaked Tunnel Openings and Project Sessions
    Stops the pending connection openings of a closed pipenet tunnel, and caps the sessions
    bound to a project directory in the service at 1000, evicting the oldest ones.

-   BUGFIX [code]: Project Shelves Registered by Other Services
    Re-loads a stale `projects.json` on an unknown `P-<id>` shelf, so the shelves registered
    by a service on another port no longer fail as unknown.

-   CLEANUP [code]: Code Quality Polishing
    Extracts the QR-Code overlay of the rich client, fixes stale comments, shadowed names, and
    formatting, and derives the base URL of a remote service in the MCP bridge only once.

-   CLEANUP [code]: Lint Corrections
    Removes the unused `Log.logFile()`, skips needless scene reloads in the rich client, names
    the signal of a service dying on startup, and fixes typing, naming, comments, and formatting.

-   CLEANUP [code]: More Lint Corrections
    Types the change events of the book store, creates the API of the rich client only once, and
    fixes declaration order, typing, redundancy, comments, and formatting.

-   REFACTOR [code]: URI Parser Name
    Renames the API function `parseSketchbookUrl()` to `parseSketchbookUri()`, consistent with
    its counterpart `formatSketchbookUri()`.

-   FEATURE [code]: Token of Tunnel Registration
    Adds `--tunnel-token` (or `SKETCHBOOK_TUNNEL_TOKEN`, as of `sketchbook tunnel`) to send the
    token of an own tunnel server as `Authorization: Bearer <token>` with the tunnel registration.

-   FEATURE [code]: Own Tunnel Server
    Adds `sketchbook tunnel`, a pipenet tunnel server requiring a token on the tunnel
    registration and accepting only the tunnel connections of the registrant (secret tunnel id).

-   IMPROVEMENT [code]: Labeled Output of Open Command and Skill
    Marks the URI and URLs of `sketchbook open` and `/sketchbook` with a dimmed or italic
    `(reference)`, `(editor, direct)`, and `(editor, tunnel)`.

-   IMPROVEMENT [code]: Shelf-Like Tickets in Rich Client URLs
    Mints the tickets of the rich client URLs as `X-<id>` of 16 upper-case letters and digits,
    like the ids of the shelves `T-<id>` and `P-<id>`, instead of Base64.

-   IMPROVEMENT [code]: Unbroken Copyright Line in Panel Footer
    Adds the year 2026 to the copyright of the panel footer and reduces its font size to 10px.

-   IMPROVEMENT [code]: Error Messages in Boxes
    Shows error messages of the rich client in a box with white text on red (`#cc3333`),
    with a darker red and a slightly dimmed white in the dark theme.

-   FEATURE [code]: Headers of Tunnel Registration
    Adds `--tunnel-header`/`-H` (or `SKETCHBOOK_TUNNEL_HEADER`) to send HTTP headers with the
    pipenet tunnel registration, e.g. credentials for a reverse proxy in front of an own server.

-   IMPROVEMENT [code]: No Token in Rich Client URLs
    Links and QR-Codes carry a ticket (reusable for 10 min) instead of the token, which the rich
    client redeems for an `HttpOnly` session cookie on `/api` and strips from its URL.

-   IMPROVEMENT [code]: Direct and Tunnel QR-Codes in Rich Client
    Shows a labeled QR-Code with its base URL for both the direct and the tunnel URL (fetched anew
    on each opening), and caps their size, which Stylus silently left at `70vmin`.

-   IMPROVEMENT [othr]: React 19
    Upgrades the rich client from React 18.3 to React 19.3, supported by Excalidraw 0.18.

-   BUGFIX [infr]: No Permissions Policy Violation of Unload Listener
    Patches the `unload` listener of Excalidraw into a `pagehide` listener during the Vite build,
    as Chrome forbids `unload` and reported a violation on each mount of the canvas.

-   CLEANUP [infr]: No Duplicate Assistant Font in Rich Client
    Copies only the canvas fonts of Excalidraw into `dst/client/fonts/`, as its UI font Assistant
    is already bundled through its CSS into `dst/client/assets/`.

-   BUGFIX [code]: No Stalled Requests through Tunnel under Load
    Backs off the re-opening of tunnel connections only for unused ones, as the tunnel server drops
    used ones right after their request, which stalled parallel requests for up to 70 seconds.

-   IMPROVEMENT [othr]: ES2024 Language Level
    Raises the TypeScript target and lib of server and client from ES2022/ES2023 to ES2024,
    matching the ESLint `ecmaVersion` and the Node.js >=22.13 baseline.

-   BUGFIX [code]: Tunnel URL on First Open of Started Service
    Establishes the tunnel (up to 3 seconds) before the service listens, so the first `open` or
    `sketchbook_open` of a service started on the fly already reports its tunnel URL.

-   BUGFIX [code]: No Lost Tunnel Connections on Idle Service
    Re-opens tunnel connections dropped on idle timeouts, caps them at 10, and re-establishes the
    tunnel without any connection, as an idle service otherwise ended up with a 404 tunnel URL.

-   FEATURE [code, docs, othr]: Tunnel URL in Open Results
    Lets `sketchbook open`, `sketchbook_open`, and `/sketchbook` additionally report the rich client
    URL through the tunnel of the service, while it is established.

-   BUGFIX [code, docs]: No Second Service on Busy Service
    Distinguishes a not responding from a not running service, so `open` and `mcp` await a busy
    service (up to 10 seconds) instead of starting a second one, failing on the port in use.

-   BUGFIX [code, docs]: Throttled Tunnel Reconnects
    Throttles the re-opening of dropped pipenet tunnel connections, as their immediate re-opening
    by pipenet causes a storm of connections, flooding the service until it no longer responds.

-   BUGFIX [code]: Start Flags Not Reloaded by Detached Service
    Empties `SKETCHBOOK_SERVICE_START_FLAGS` instead of removing it before the detached start, as
    the detached service otherwise reloads it from `~/.sketchbook/.env`, overriding the options.

-   IMPROVEMENT [code]: Prefixed Service Command Output
    Prefixes the status outputs of `sketchbook service {start,stop,restart,status}` with
    `sketchbook: `, consistent with the log and error outputs.

-   FEATURE [code, docs]: Default Options via Environment and Environment File
    Lets every command take default options from `SKETCHBOOK_<CMD>[_<SUBCMD>]_FLAGS`, adds `--no-*`
    negations, and loads `SKETCHBOOK_*` variables from (dotenvx) `~/.sketchbook/.env`.

-   FEATURE [code, docs]: Service Address via Environment
    Lets `--addr` and `--port` of `open`, `mcp`, and `service` default to `SKETCHBOOK_ADDR` and
    `SKETCHBOOK_PORT`, which `setup` also honors for stopping and reporting the service.

-   IMPROVEMENT [code, docs]: Faster Autosave
    Lets the rich client save the current page after 1 second of inactivity instead of 2 seconds,
    so agents see the changes of a page sooner.

-   BUGFIX [othr]: Re-Read Partially Reported Watch File
    Lets `/sketchbook` re-read `index.watch.json` if its reported change shows only an excerpt,
    as removed pages of a larger index are otherwise undetectable.

-   IMPROVEMENT [othr]: Arm Watch File Only Once
    Lets `/sketchbook` write back `index.watch.json` only once, as it stays armed afterwards, and
    so avoids overwriting a newer index with an older one during re-synchronizations.

-   IMPROVEMENT [code, docs, othr]: Canonical Sketchbook URIs
    Accepts short forms like `foo`, `shelf/book`, `//shelf`, and `#1` in `sketchbook_open` and
    `sketchbook open`, and reports the canonical `sk://<shelf>/<book>[#<page>]` form back.

-   FEATURE [code, docs]: Local Mirror of Books on Remote Services
    Lets `sketchbook mcp --service <url>` mirror `index.json` and page PNGs of opened books locally
    (kept current via `/api/events`), so `/sketchbook` sees pages of a remote service, too.

-   IMPROVEMENT [code, docs, othr]: Change Notification via Watch File `index.watch.json`
    Adds the copy `index.watch.json` of a book index, which `/sketchbook` re-writes, as Claude Code
    reports external changes only for files it has written itself, to re-synchronize on changes.

-   IMPROVEMENT [code, docs, othr]: Sketchbook URIs instead of URLs
    Renames the parameter `url` of `sketchbook_open` and the argument of `sketchbook open` to `uri`,
    and calls the `sk:` references sketchbook URIs throughout the skill and the documentation.

-   IMPROVEMENT [code, docs, othr]: Reduced MCP Tools
    Removes `sketchbook_list` and `sketchbook_version`, and lets `sketchbook_open` return just the
    rich client URL and the path of `index.json`, from which `/sketchbook` reads all page PNG files.

-   IMPROVEMENT [code, docs, othr]: Book Index `index.json` with Page Hashes
    Replaces `index.txt` by `index.json` (pages, aliases, SHA-1 hashes of PNG files), against which
    the skill `/sketchbook` re-reads added and changed pages, as Claude Code does not report them.

-   IMPROVEMENT [code, docs]: Stylus Stylesheet of Rich Client
    Converts `sketchbook-ui.css` to the nested Stylus stylesheet `sketchbook-ui.styl`.

-   IMPROVEMENT [code, docs]: Detached Service Start
    Lets `sketchbook service start` start the service detached (like `ase service start`),
    awaiting its readiness over IPC, and adds `--foreground`/`-f` to run it in the foreground.

-   FEATURE [code, docs, infr]: Setup Commands for Agent Tool Plugin
    Adds `sketchbook setup {install,update,uninstall,enable,disable,status}` for the plugin of
    Claude Code, Copilot CLI, and Codex CLI (now bundled in the package) and the CLI itself.

-   FEATURE [code, docs]: Service Commands `start`, `stop`, and `status`
    Moves `sketchbook service` to `sketchbook service start` and adds `sketchbook service stop`
    (via the PID file `~/.sketchbook/service-<port>.pid`) and `sketchbook service status`.

-   IMPROVEMENT [code, docs]: Disable MCP Tool `sketchbook_read`
    Disables `sketchbook_read` (FIXME for later removal), as the skill `/sketchbook` now reads the
    page PNG files of the book directory directly.

-   IMPROVEMENT [code, docs]: Reorder Pages by Drag and Drop in Rich Client
    Lets the page preview tiles of the side-bar be dragged and dropped onto another tile (also
    from another browser tab of the same book), moving the page to the position of the latter.

-   IMPROVEMENT [code]: Rich Client Side-Bar with Info on Top and Toggleable QR-Code
    Moves the book name to the top of the dark grey side-bar, with a QR-Code icon to its right
    which toggles the display of the QR-Code below it.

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

