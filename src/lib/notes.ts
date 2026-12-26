// The only module that reads the `notes` collection (ADR 0003). Everything the
// collection schema can't express is checked here, and any failure stops the
// build: Astro itself would publish a bad file name, a draft or an empty
// article without a word.
import { getCollection, type CollectionEntry } from 'astro:content';
import { LOCALES, type Locale } from './content';
import { NOTES_DIR, PROBLEMS_KEY } from './notes-markdown';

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

/** Published notes per language, newest first. Throws on the first build with a broken file. */
export async function getNotes(): Promise<NotesByLocale> {
  const entries = await getCollection('notes');
  const errors: string[] = [];
  const byLocale: NotesByLocale = { en: [], ru: [] };

  for (const entry of entries) {
    const file = entry.filePath ?? `${NOTES_DIR}/${entry.id}.md`;
    const fail = (what: string) => errors.push(`${file}: ${what}`);

    const [lang, slug, ...rest] = entry.id.split('/');
    if (rest.length || !LOCALES.includes(lang as Locale) || !slug) {
      fail('an article lives directly in en/ or ru/: move it to src/content/notes/<en|ru>/<slug>.md.');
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

    byLocale[lang as Locale].push({ entry, locale: lang as Locale, slug, hasTranslation: false });
  }

  if (errors.length) {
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
