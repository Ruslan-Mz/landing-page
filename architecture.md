# Site architecture

Component and page structure of the landing site (Astro, static output). Paths end with a slash — see `trailingSlash` in `astro.config.mjs`.

```mermaid
flowchart TD
    subgraph Pages["src/pages"]
        idx["index.astro<br/>(research · en · '/')"]
        research["research.astro<br/>(research · en · '/research/'<br/>canonical → '/')"]
        ru["ru.astro<br/>(research · ru · '/ru/')"]
        devIdx["dev/index.astro<br/>(engineering · en · '/dev/')"]
        devRu["dev/ru.astro<br/>(engineering · ru · '/dev/ru/')"]
        notFound["404.astro<br/>(bilingual · noindex · no canonical)"]
        notesRoute["notes/[...path].astro<br/>(Notes lists + articles, en + ru,<br/>getStaticPaths — no articles, no pages)"]
        notesRss["notes/[...lang]/rss.xml.ts<br/>(@astrojs/rss: /notes/rss.xml, /notes/ru/rss.xml —<br/>no articles in a language, no feed)"]
    end

    subgraph Content["src/content"]
        contentConfig["content.config.ts<br/>(notes collection: glob loader, strict schema,<br/>drafts dropped in the loader on build)"]
        notesFiles["notes/{lang}/{slug}.md<br/>(+ images in notes/{lang}/{slug}/)"]
    end

    FacePage["FacePage.astro<br/>(orchestrates one 'face' page)"]

    subgraph Layout["src/layouts"]
        BaseLayout["BaseLayout.astro<br/>(html shell, ClientRouter, self-hosted fonts)"]
    end

    subgraph Components["src/components"]
        Seo["Seo.astro<br/>(meta, OG per face × locale, canonical, hreflang, noindex;<br/>og:type profile / website / article + article dates; RSS link on Notes pages)"]
        Schema["Schema.astro<br/>(JSON-LD Person, sameAs)"]
        NoteSchema["NoteSchema.astro<br/>(JSON-LD BlogPosting of an article;<br/>author = the Person by @id, name and url)"]
        Topbar["Topbar.astro<br/>(eyebrow, lang switch, cross-face link)"]
        ContactLinks["ContactLinks.astro<br/>(contact nav — face × locale)"]
        NetworkViz["NetworkViz.astro<br/>(hero canvas — research only)"]
        Portrait["Portrait.astro<br/>(astro:assets — dev hero, research bio)"]
        Cards["Cards.astro<br/>('what I do' cards)"]
        Process["Process.astro<br/>('how I work' — engineering only)"]
        Facts["Facts.astro<br/>(timeline facts list)"]
        Colophon["Colophon.astro<br/>(footer, chop, colophon line — faces and Notes;<br/>RSS link under the email on Notes pages only)"]
        LatestNote["LatestNote.astro<br/>('Notes / latest' above a face's footer —<br/>only when the face's language has an article)"]
        NotesHeader["NotesHeader.astro<br/>(Notes header: name, languages, both faces)"]
        NotesList["NotesList.astro<br/>(list of one language, newest first)"]
        NoteArticle["NoteArticle.astro<br/>(article: margin, title, text, end links)"]
        Chop["Chop.astro<br/>(inline SVG monogram, currentColor)"]
    end

    subgraph Lib["src/lib"]
        content["content.ts<br/>(CONTENT, CONTACTS, CONTACT_ORDER, NOTES_UI — single source of truth)"]
        routes["routes.ts<br/>(pathFor, altsFor, crossFor, abs,<br/>notesListPath, notePath, notesFeedPath, notesSwitchPath)"]
        notes["notes.ts<br/>(the only reader of the notes collection;<br/>file, slug, draft, link and Markdown checks fail the build)"]
        notesMd["notes-markdown.ts<br/>(remark check + rehype transforms<br/>for files in src/content/notes/)"]
        icons["icons.ts<br/>(ICONS svg strings)"]
    end

    subgraph Assets["src/assets · public"]
        portraitSrc["src/assets/portrait.png<br/>(→ AVIF, responsive widths)"]
        og["public/og/*.png<br/>(research/dev/notes × en/ru)"]
        favicon["public/favicon.svg · favicon.ico · apple-touch-icon.png"]
        robots["public/robots.txt"]
    end

    idx --> FacePage
    research --> FacePage
    ru --> FacePage
    devIdx --> FacePage
    devRu --> FacePage
    notFound --> BaseLayout
    notesRoute --> BaseLayout
    notesRoute --> NotesHeader
    notesRoute --> NotesList
    notesRoute --> NoteArticle
    notesRoute --> Colophon
    notesRoute -. reads .-> notes
    notesRoute -. reads .-> routes
    notesRss -. reads .-> notes
    notesRss -. reads .-> routes
    notes -. getCollection .-> contentConfig
    contentConfig --> notesFiles
    notesMd -. astro.config.mjs markdown plugins .-> notesFiles

    FacePage --> BaseLayout
    BaseLayout --> Seo
    BaseLayout --> Schema
    BaseLayout --> NoteSchema

    FacePage --> Topbar
    FacePage --> ContactLinks
    FacePage --> NetworkViz
    FacePage --> Portrait
    FacePage --> Cards
    FacePage --> Process
    FacePage --> Facts
    FacePage --> Colophon
    FacePage --> LatestNote
    FacePage -. reads .-> notes
    Colophon --> Chop
    Portrait --> portraitSrc
    Seo --> og

    FacePage -. reads .-> content
    FacePage -. reads .-> routes
    ContactLinks -. reads .-> content
    ContactLinks -. reads .-> icons
    Colophon -. reads .-> content
    Seo -. reads .-> routes
    Schema -. reads .-> content

    subgraph Styles["src/styles"]
        globalcss["global.css"]
        tokenscss["tokens.css"]
    end
    BaseLayout --> globalcss
    globalcss --> tokenscss
```

## Routes

| URL         | Face        | Locale | Notes                         |
|-------------|-------------|--------|-------------------------------|
| `/`          | research    | en     | canonical root                  |
| `/research/` | research    | en     | outreach alias, canonical → `/` |
| `/ru/`       | research    | ru     |                                 |
| `/dev/`      | engineering | en     | default engineering face        |
| `/dev/ru/`   | engineering | ru     |                                 |
| `/404.html`  | —           | en+ru  | `noindex`, not in the sitemap   |
| `/notes/`, `/notes/<slug>/`       | — (Notes) | en | only when an English article is published |
| `/notes/ru/`, `/notes/ru/<slug>/` | — (Notes) | ru | only when a Russian article is published  |
| `/notes/rss.xml`, `/notes/ru/rss.xml` | — (Notes) | en, ru | RSS of that language, only when it has an article; a file, so no slash (`astro dev` serves it at `/notes/rss.xml/`) |

Slashless forms answer with a 301 on both hosts, so every canonical, `hreflang`,
sitemap entry and internal link is built from `pathFor()` / `abs()` with the slash.

## Notes

- **Faces**: `research` and `engineering` — two personas sharing the same layout and
  components, driven entirely by `content.ts`.
- `FacePage.astro` is the single orchestrator: given `face` + `locale`, it pulls
  content and routes and renders the shared component tree.
- **Contacts vary by face *and* locale** (`CONTACTS[face][locale]`): RU pages show the
  Russian Telegram, EN pages the Latvian one.
- **Type**: Cormorant Garamond for the name only (display sizes), PT Serif for
  everything else, JetBrains Mono for labels. Both serif faces carry Cyrillic, so RU
  and EN pages are typographically identical.
- **No rates anywhere** — the engineering face shows availability, never pricing.
- **Reachable without VPN from Russia**: no third-party requests at runtime, fonts via
  aggregate `@fontsource` files (they carry `unicode-range`), stylesheet inlined into
  every page.
- **Deploy**: one build, two hosts — see `.github/workflows/deploy.yml` and `DEPLOY-dual.md`.
- **CI**: every pull request is built by `.github/workflows/ci.yml` (check `pr-build`, no secrets, no deploy).
- **Notes** ([ADR 0003](docs/adr/0003-notes-section-markdown-collection.md)): articles are
  `src/content/notes/<lang>/<slug>.md`, outside both faces. One route,
  `src/pages/notes/[...path].astro`, builds the lists and articles of both languages; a
  language with no published article has no list, and with no articles `dist/notes/` does
  not exist. `src/lib/notes.ts` is the only module that reads the collection and fails the
  build on a misplaced `.md` file, a bad slug, a draft, an empty article, a link within the
  site that leads to no page of the build, or what `notes-markdown.ts` reports (raw HTML, a
  `#` heading, images without alt or not next to the article, disallowed links, relative or
  slashless links within the site). Notes pages carry no Person schema. How to publish:
  `docs/notes-howto.md`; design: `docs/notes-design.md`.
- **Notes for search engines, feeds and the faces**: a list is `og:type=website`, an article
  `og:type=article` with `article:published_time` (and `modified_time` when `updated` is set)
  and a `BlogPosting` (`NoteSchema.astro`) whose author is the Person by `@id`, name and url.
  Each Notes page uses the OG card of its language (`/og/notes.png`, `/og/notes-ru.png`), links
  the RSS of its language in the head and in the footer, and carries `hreflang` only when both
  pages of the pair exist. Each language with articles gets an RSS file; the faces of that
  language get the "Notes / latest" section (`LatestNote.astro`) above the footer. With no
  articles in a language, its faces are exactly as before. A build reads the collection once
  (`getNotes()` is memoised in production).
- Rules for agents: `CLAUDE.md`; verified facts: `docs/facts.md`.
