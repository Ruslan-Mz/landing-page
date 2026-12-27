// The RSS feed of each language of the Notes section (ADR 0003):
// /notes/rss.xml and /notes/ru/rss.xml. A language with no published article
// has no list and no feed, so getStaticPaths returns no path for it.
// The build writes the file under its own name; `astro dev`, with
// trailingSlash: 'always', serves it at /notes/rss.xml/ instead.
import rss from '@astrojs/rss';
import type { APIContext, GetStaticPaths } from 'astro';
import { LOCALES, NOTES_UI, type Locale } from '../../../lib/content';
import { getNotes, type Note } from '../../../lib/notes';
import { abs, notePath, notesFeedPath, notesListPath } from '../../../lib/routes';

interface Props { locale: Locale; notes: Note[] }

export const getStaticPaths = (async () => {
  const byLocale = await getNotes();
  return LOCALES.filter((locale) => byLocale[locale].length > 0).map((locale) => ({
    // '/notes/' + lang + '/rss.xml': undefined for English, 'ru' for Russian.
    params: { lang: locale === 'en' ? undefined : locale },
    props: { locale, notes: byLocale[locale] } satisfies Props,
  }));
}) satisfies GetStaticPaths;

export async function GET({ props, site }: APIContext<Props>) {
  const { locale, notes } = props;
  const ui = NOTES_UI[locale];
  const feedUrl = abs(site, notesFeedPath(locale));
  return rss({
    title: `${ui.title} — Ruslan Mozhaev`,
    description: ui.subtitle || ui.metaDesc,
    // The channel's <link> is the list of this language, not the site root.
    site: abs(site, notesListPath(locale)),
    // Full addresses built from the routes, so each keeps its trailing slash.
    items: notes.map(({ entry, slug }) => ({
      title: entry.data.title,
      link: abs(site, notePath(locale, slug)),
      description: entry.data.description,
      pubDate: entry.data.date,
    })),
    xmlns: { atom: 'http://www.w3.org/2005/Atom' },
    customData:
      `<language>${locale}</language>` +
      `<atom:link href="${feedUrl}" rel="self" type="application/rss+xml"/>`,
  });
}
