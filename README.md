# YaleThom.as

This landing page is generated from [`projects.yaml`](projects.yaml), the
aggregate project data, and [`site.yaml`](site.yaml), the hand-edited site
configuration. The build produces a static `index.html`; a small script controls
SVG animation playback.

## Add or update one project

Once the public URL works, run these commands from this checkout (Node 22+,
`npm ci` first). Substitute the project slug for `<slug>`.

```sh
npm run manifest -- --update ../<slug>
npm run build && npm run check
```

**Omitting `--update` replaces the full project list** with just the projects
under the supplied path. Update matches by title, ignoring case. Review
`projects.yaml`, copied artwork and `index.html` before committing.

## Start a project

From a published commit of this repository, using Node 24, run

```sh
npm run new -- sundial --title "Sundial"
cd ../sundial
npm install && npx playwright install chromium
npm run icons && npm run check
```

The default destination is a sibling directory. `--dir path` overrides it.
Non-empty directories are refused. The starter uses Vite 8 and TypeScript.
Pass `--single-file` to inline the production script as an IIFE with a CSP
that blocks network connections. Icons remain separate files in both builds.

Replace the counter demo, description, manifest and artwork. Commit the
lockfile and generated icons. Use `npm run dev` for local Vite. The optional
`npm run dev:tailnet` loads the installed tailnet-dev-host skill. For a custom
install set `TAILNET_DEV_LAUNCHER` to its `node-vite/launcher.mjs` path.

Enable GitHub Actions as the Pages source and register the project route
using `~/dev/infra/docs/new-project.md`. The starter checks pull requests and
pushes to `main`, including metadata changes. After a push deploys, it checks
that the public URL serves that commit.

## Project tools

The starter pins this checkout's HEAD by public commit archive. To add the
same tools to an existing app, substitute a published commit SHA and run

```sh
npm install -D https://codeload.github.com/y4le/y4le.github.io/tar.gz/<sha>
npx yalethomas-check --slug <slug>
npx yalethomas-check --dist dist
npx yalethomas-check --live --rev <sha-of-app>
```

- `yalethomas-check [root]` checks the declaration and any SVG card. The
  default root is the current directory. `--slug` checks the exact URL slug.
  `--json` emits `ok`, `errors` and `warnings` with file, field and fix.
  Errors exit 1. The original Veil card's mismatched durations warn until
  that artwork changes.
- `--dist dir` also checks the built description, static publisher link and
  dot, project-local icon links, pixels, ICO sizes and any declared touch
  icon. Script-rendered signatures and dot colors that cannot be resolved
  statically produce warnings. Review wordmark typography, keyboard focus,
  target size, visual legibility and animation in a browser.
- `--live` retries the canonical URL and checks HTTP status, HTML and image
  content types. Optional `--rev` requires a matching
  `<meta name="revision" content="…">` in the deployed HTML.
- `npx yalethomas-icons` reads `public/favicon.svg` and writes
  `public/favicon.ico` (16, 32 and 48 px) and `public/apple-touch-icon.png`
  (160 px artwork centered on 180 px of #0e0e0d). Install Playwright in the
  app with `npm install -D playwright` and `npx playwright install chromium`.

## Project declaration

Each project repository owns its public declaration at
`.yalethomas/project.yaml`. New declarations use schema 2, which separates
subject and domain tags from demonstrated skills:

```yaml
schema: 2
title: metrainome
description: A timing instrument that makes practice accuracy visible.
bullets:
  - Places targets, recent hits, and timing distributions on one shared axis.
  - Runs locally in the browser with keyboard and touch controls.
date:
  start: "2025-01"
  end: "present"
link: https://yalethom.as/metrainome/
type: app
tags:
  - rhythm
  - biofeedback
  - training
  - music
skills:
  - Rust
  - WebAssembly
  - TypeScript
  - JavaScript
  - Web Audio API
  - AudioWorklet
  - Data Visualization
svg: .yalethomas/card.svg
```

All fields are required. Set `svg: null` for a typographic card; otherwise the
SVG path is repository-root-relative and must name an existing file. Titles,
descriptions, bullets, dates, canonical links, types, and tags are validated as
declared rather than rewritten by this site. Schema 2 also requires `skills`
(which may be empty), keeps tags and skills case-insensitively disjoint, and
requires JavaScript alongside TypeScript, Ruby alongside Ruby on Rails, and SQL
alongside SQLite. Legacy schema 1 declarations remain readable and are treated
as having no skills. Project URL slugs preserve their declared case, but two
projects may not use slugs that differ only by case because their copied assets
would collide on case-insensitive filesystems.

For an intentional full rebuild, use `npm run manifest -- /path/to/projects`.
Both modes store `projects.yaml` in canonical slug order, so it stays diff-stable
and carries no display decisions; ordering lives in `site.yaml` instead. The
command copies declared artwork to deterministic `images/projects/<slug>.svg`
paths and rewrites only `projects.yaml` and changed SVG copies. It does not
touch `site.yaml`, delete unmatched assets, build the site, or edit
`index.html`. Same-origin SVG animations are paused and reset at rest, played
while the card is hovered or keyboard-focused, and allowed to finish their
current cycle when that interaction ends; reduced-motion preferences are
respected. Clicking or tapping the YaleThom.as wordmark plays every card's
animation for one complete cycle; holding it keeps those cycles looping until
release. The project toolbar's context button toggles a metadata-and-description
side across every project card; the `?` key toggles it too, and Escape hides it
without moving keyboard focus. Descriptions remain attached to their links for
assistive technology whether or not that visual layer is shown.

The page and embedded SVG artwork use the vendored Geist variable fonts under
`fonts/`, with the matching SIL Open Font License notices committed alongside
them. Because SVG `<object>` elements are separate documents, `main.js` installs
their font-face declarations after each object loads.

## Order the projects

`site.yaml` owns the site mapping and the display order. Ordering is a site
decision, so it stays in this repository rather than in the individual project
declarations:

```yaml
site:
  title: YaleThom.as
  description: "Projects by Yale Thomas: interactive tools, visualizations, and experiments."
  link: https://yalethom.as/
order:
  - txtop
  - graphtv
last:
  - resume
```

Projects named in `order` render first, in that order, identified by project
slug — the path segment of the canonical link. Projects named in `last` render
at the end, in that order, so they stay there when new unordered projects are
added. Every project left out of both lists goes between them by recency:
ongoing work (`date.end: present`) first, then the most recent `date.end`, then
the most recent `date.start`, with the slug as the final tiebreak. A bare `YYYY`
counts as the earliest point in that year, and a project without a start date
sorts last within its group.

Entries must be unique case-sensitive alphanumeric slugs, with hyphens allowed;
duplicates, including a slug appearing in both lists, fail the build. Slugs
matching no project are reported and ignored, so pinning survives a scan that
covers only some project repositories.

Reordering is a `site.yaml` edit plus `npm run build` — it neither rescans the
source repositories nor changes `projects.yaml`.

## Build

Requires Node.js 22 or newer.

```sh
npm ci
npm run build
```

The build probes the homepage and every project link concurrently, with a
five-second timeout per destination. Any non-success response, timeout, or
network error produces a large, bold-red warning in interactive terminals that
lists the affected sites. The warning does not fail the build or remove their
cards, so a transient outage does not silently change the generated page.

Browser icons share one rectangle geometry source. After changing it, regenerate
both committed assets:

```sh
npm run favicon
```

Commit `site.yaml`, `projects.yaml`, copied SVGs, and the generated `index.html`,
`favicon.svg`, and `favicon.ico`. On pushes to `master`,
`.github/workflows/pages.yml` installs the locked dependencies, runs the full
validation suite, packages only the public static assets, and deploys them to
GitHub Pages. Pull requests run the same validation without deploying.

The repository's Pages **Build and deployment** source must be set to
**GitHub Actions**. The `github-pages` environment should allow deployments
only from `master`.

## Custom domain and project URLs

Project declarations use `https://yalethom.as/<slug>/`. The public host
serves registered routes only. GitHub Pages can deploy successfully while
the public URL still returns 404 or serves an older release. Follow
`~/dev/infra/docs/new-project.md` to register the route, apply it and verify
the public URL before listing a project.

## Development

Start a local development server and open <http://localhost:8000>:

```sh
npm run dev
```

To make the same server available to devices on the tailnet, run:

```sh
npm run dev:tailscale
```

The command prints the HTTPS tailnet URL, registers only the project-owned
`/y4le/` route, and removes that route when the server stops. Starting it again
stops a previous `y4le-site` server owned by this repository before relaunching,
so a stale process on port `8000` does not cause `EADDRINUSE`. It will not stop
an unrelated process on that port. Set `PORT` to use a port other than `8000`
with either command.

To verify that the generated page is current without changing it:

```sh
npm run check
```

Do not edit `index.html`, `favicon.svg`, `favicon.ico`, or generated project
entries directly. Make structural changes in `src/index.template.html`, favicon
geometry changes in `scripts/favicon.mjs`, style changes in `main.css`, site
title, link, and ordering changes in `site.yaml`, and project content changes in
each source repository's `.yalethomas/project.yaml`, then rerun the applicable
favicon, manifest, and site builds.
