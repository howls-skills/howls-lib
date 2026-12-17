# Human-facing documents in HTML

The one rule every howls skill points to when it writes a document meant for people to read.

## When to use HTML

Use HTML for documents a person reads end to end, often a non-technical one:

- BA: SRS (`.howl/ba/srs/<slug>.html`), design (`.howl/ba/design/`), ADR (`.howl/ba/adr/`).
- Dev: flow docs (`.howl/dev/flows/`), review reports (`.howl/dev/reviews/`).
- Tester: test reports (`Report_*`). DevOps: release notes (`.howl/devops/releases/`).
- PM: the run report (`.howl/pm/reports/<slug>.html`, one file per run).
- Wiki: the project wiki pages (`.howl/wiki/<section>/<page>.html`, written by `dev-docs`, engine `scripts/wiki.mjs`).

Everything else stays Markdown, because agents and scripts read it line by line: `.howl/dev/project.md`,
`.howl/ba/DESIGN.md`, append logs (`pipeline.md`, `deploys/`, `incidents/`), plans, ledgers, briefs, worker reports,
bug and fix batches, debug notes, case studies, and a project's own CHANGELOG/README.

## How to create one

1. `node <lib>/html-doc.mjs new <skill>/templates/<name>.template.html <dest.html> KEY=VALUE… --lang <DOC_LANG> --apply`
   (`<lib>` = `../howls-lib/scripts`). It wraps the skill's body template in the shared shell
   (`assets/doc-shell.html`: inline CSS, light/dark, table of contents, Mermaid loader) and never overwrites a file.
2. Edit the written file in place: fill the sections, drop the hints, add figures.

A body template holds only the body: leading `<meta name="howl:…">` lines, then one `<h1>` (it becomes the
`<title>`), then the content. `{{KEY}}` placeholders are filled literally, with `& " < >` escaped (values are plain text).

## Structure

- One `<h1>`, then a short summary paragraph in plain language a non-technical reader understands: what this is,
  the outcome, what to decide or do next.
- `<h2>` sections (`<h3>` inside when needed); the table of contents is built from them.
- Tables for lists of facts (requirements, findings, test results, changes). Badges `<span class="badge ok|warn|fail">`
  for status; callouts `<div class="note">` / `<div class="warn">`.
- Text budget: about 120 words per section at most before a figure or a table; longer prose becomes a list or a
  table.
- Paths and identifiers in `<code>…</code>` (`git-stale.sh verify-paths` checks them in flow docs).

## Figures

Every figure is a `<figure>` holding one diagram or image plus a `<figcaption>` of 1–2 sentences that says what
it shows and what to notice. No figure without a caption.

Diagrams are Mermaid, written as `<pre class="mermaid">…</pre>` (escape `<` `>` `&` inside). Offline, the source
still shows. Keep each diagram to about 15 nodes; split a bigger one.

| Question the figure answers | Diagram |
|---|---|
| What steps does the user or the business go through? Task DAG | `flowchart` |
| Who can do what? (use cases: actors outside a system box, stadium-shaped use cases inside) | `flowchart` |
| What does the system talk to? (C4 context: one system box, people, external systems) | `flowchart` |
| Which deployable parts exist and how do they talk? (C4 container: technology in each box) | `flowchart` |
| What runs on which host, on which port? (deployment: one subgraph per host) | `flowchart` |
| Where does an entity stand? (status, order, ticket) | `stateDiagram-v2` |
| What happens on one request across components? | `sequenceDiagram` |
| How is the data shaped? | `erDiagram` |
| What is planned, in which order? | `gantt` (firm dates) · `timeline` (milestones) |
| How does the system behave under load? | `xychart-beta` (bar and line of a metric against load) |
| How do results split? (Pass / Fail / N/A) | `pie` |

Diagram rules:

- Pick the diagram by the question it answers (table above), one question per figure.
- Main path first: the path most readers follow is drawn first, top to bottom or left to right; branches after.
- A verb or protocol on every arrow ("gọi REST", "đọc, ghi SQL"); a bare arrow means nothing.
- Only elements with evidence: a box, arrow or table the reader can find in code, config or a cited document.
- Look at the rendered page before calling it done: no Mermaid error, labels readable, main path obvious.

## Screenshots

- Real UI only, never mock-ups passed off as the product. Take them with the Orca browser (`orca-cli` skill) or
  reuse the tester's evidence.
- Store them in `<doc-stem>.assets/` next to the document; `src` is relative (`login.assets/otp-form.png`).
- Meaningful `alt` text that says what the screen shows.
- Never show secrets, tokens or real personal data; use test accounts or blur first.

## Metadata

Machine-read fields (`status`, `slug`, `verified_sha`…) live in `<meta name="howl:<key>" content="…">` in `<head>`.
Read and write them only through `html-doc.mjs meta get|set <file> <key> [value]`; the same commands read and
update the frontmatter of a legacy `.md` file.

## Language and legacy files

- The document language follows the project's `DOC_LANG` (pass it as `--lang`).
- `DOC_LANG=vi`: before a document is shown or stamped, run its prose through the `viet-humanize`,
  `grammar-checker-vi` and `style-guide-vi` skills when they are installed (code, paths and identifiers untouched).
- Legacy `.md` documents from an older run are read as they are. Never convert them mid-run; new documents of
  a new run are HTML.
