// The only module that reads the `notes` collection (ADR 0003). Everything the
// collection schema can't express is checked here, and any failure stops the
// build: Astro itself would publish a bad file name, a draft or an empty
// article without a word.
import { getCollection, type CollectionEntry } from 'astro:content';
import { FACES, LOCALES, type Locale } from './content';
import { LINKS_KEY, NOTES_DIR, PROBLEMS_KEY, type NoteLink } from './notes-markdown';
import { notePath, notesFeedPath, notesListPath, pathFor } from './routes';

export type NoteEntry = CollectionEntry<'notes'>;

export interface Note {
  entry: NoteEntry;
  locale: Locale;
  slug: string;
  /** The same slug exists in the other language's folder. */
  hasTranslation: boolean;
}

export type NotesByLocale = Record<Locale, Note[]>;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Every face page, every Notes page and each feed asks for the notes. A build
// reads them once: the checks run once and report once. `astro dev` reads
// them on every request, since the files change while it runs.
let built: Promise<NotesByLocale> | undefined;

/** Published notes per language, newest first. Throws on the first build with a broken file. */
export function getNotes(): Promise<NotesByLocale> {
  if (!import.meta.env.PROD) return readNotes();
  return (built ??= readNotes());
}

async function readNotes(): Promise<NotesByLocale> {
  const entries = await getCollection('notes');
  const errors: string[] = [];
  const byLocale: NotesByLocale = { en: [], ru: [] };
  const linksFrom: Array<{ file: string; links: NoteLink[] }> = [];

  for (const entry of entries) {
    const file = entry.filePath ?? `${NOTES_DIR}/${entry.id}.md`;
    const fail = (what: string) => errors.push(`${file}: ${what}`);

    const [lang, slug, ...rest] = entry.id.split('/');
    if (rest.length || !LOCALES.includes(lang as Locale) || !slug) {
      fail(
        'every .md file in src/content/notes/ is an article, and an article sits directly in en/ or ru/: ' +
          'move it to src/content/notes/<en|ru>/<slug>.md (its images can stay in a folder next to it).',
      );
      continue;
    }
    if (!SLUG.test(slug) || slug === 'ru') {
      fail(
        slug === 'ru'
          ? 'the file name "ru" is reserved (/notes/ru/ is the Russian list): rename the file.'
          : `the file name "${slug}" is not a valid slug: rename the file using lowercase latin letters, ` +
              'digits and single hyphens, e.g. "my-first-note.md".',
      );
    }
    if (import.meta.env.PROD && entry.data.draft) {
      fail(
        'a draft reached the production build: the loader did not recognise its `draft: true`. ' +
          'Write the line exactly as `draft: true` in the front matter, or remove the file.',
      );
    }
    if (!entry.rendered?.html?.trim()) {
      fail(
        'the article rendered to nothing. Either its text is empty, or a Markdown plugin failed on it: ' +
          'look for "Error rendering" above in the build log.',
      );
    }
    const problems = entry.rendered?.metadata?.frontmatter?.[PROBLEMS_KEY];
    if (Array.isArray(problems)) problems.forEach((p) => fail(String(p)));
    const links = entry.rendered?.metadata?.frontmatter?.[LINKS_KEY];
    if (Array.isArray(links)) linksFrom.push({ file, links: links as NoteLink[] });

    byLocale[lang as Locale].push({ entry, locale: lang as Locale, slug, hasTranslation: false });
  }

  errors.push(...checkLinks(linksFrom, byLocale));
  if (errors.length) {
    // In file order, then line order: the link check above runs last.
    const key = (e: string) => /^(.*?): (?:line (\d+): )?/.exec(e)!;
    errors.sort((a, b) => {
      const [, fa, la = '0'] = key(a);
      const [, fb, lb = '0'] = key(b);
      return fa.localeCompare(fb) || Number(la) - Number(lb);
    });
    throw new Error(`Notes check failed (src/lib/notes.ts):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  }

  const slugs = { en: new Set(byLocale.en.map((n) => n.slug)), ru: new Set(byLocale.ru.map((n) => n.slug)) };
  for (const locale of LOCALES) {
    const other = locale === 'en' ? 'ru' : 'en';
    for (const note of byLocale[locale]) note.hasTranslation = slugs[other].has(note.slug);
    byLocale[locale].sort(
      (a, b) => b.entry.data.date.getTime() - a.entry.data.date.getTime() || a.slug.localeCompare(b.slug),
    );
  }
  return byLocale;
}

// A link within the site must lead to a page this build makes: a face, a Notes
// list or an article in the collection, or to a feed it writes. Only here is
// the collection known: a production build has no drafts in it, so a link to
// a draft fails there, while `astro dev` shows the draft and lets the link pass.
// notes-markdown.ts has already failed relative links, full addresses of the
// site and paths without the trailing slash (or a feed with one).
function checkLinks(linksFrom: Array<{ file: string; links: NoteLink[] }>, byLocale: NotesByLocale): string[] {
  const faces = FACES.flatMap((face) => LOCALES.map((locale) => pathFor(face, locale)));
  const lists = new Set(LOCALES.map(notesListPath));
  const feeds = new Set(LOCALES.map(notesFeedPath));
  const pages = new Set(faces);
  for (const locale of LOCALES) {
    if (!byLocale[locale].length) continue;
    pages.add(notesListPath(locale));
    pages.add(notesFeedPath(locale));
    for (const note of byLocale[locale]) pages.add(notePath(locale, note.slug));
  }

  const errors: string[] = [];
  for (const { file, links } of linksFrom) {
    for (const { url, path, where } of links) {
      if (pages.has(path)) continue;
      let why: string;
      if (lists.has(path)) why = 'that list exists only once an article in its language is published';
      else if (feeds.has(path))
        why = 'that RSS feed is written only for a language with a published article, and this language has none';
      else if (path.startsWith(notesListPath('en')))
        why =
          'no published article has this address. Check the language folder and the slug; ' +
          'a draft is not published, so link to it once it is';
      else
        why = `this is not a page of the site. Link to a face (${faces.join(', ')}), a Notes list, an RSS feed or a published article`;
      errors.push(`${file}: ${where}: link "${url}" leads to no page: ${why}.`);
    }
  }
  return errors;
}

// Dates are calendar days written in the front matter, parsed as UTC midnight.
// Formatting them in a local zone west of UTC would show the day before.
const DATE_FORMAT: Record<Locale, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  ru: new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
};

/** "25 December 2026" / "25 декабря 2026". */
export function formatNoteDate(date: Date, locale: Locale): string {
  return DATE_FORMAT[locale].format(date).replace(/\s*г\.$/, '');
}

/** The value for <time datetime>, in the same zone as formatNoteDate. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
