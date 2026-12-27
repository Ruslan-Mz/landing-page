import type { Face, Locale } from './content';

// Canonical path for a given face+locale. Trailing slashes are deliberate and
// must stay: both hosts 301 the slashless form, so these are the real URLs
// (see trailingSlash in astro.config.mjs).
export function pathFor(face: Face, locale: Locale): string {
  if (face === 'research') return locale === 'en' ? '/' : '/ru/';
  return locale === 'en' ? '/dev/' : '/dev/ru/';
}

// hreflang alternates for the language pair of a face.
export function altsFor(face: Face): Record<Locale, string> {
  return { en: pathFor(face, 'en'), ru: pathFor(face, 'ru') };
}

// The other face, same language where possible — keeps language across the jump.
export function crossFor(face: Face, locale: Locale): { href: string; face: Face } {
  const other: Face = face === 'research' ? 'engineering' : 'research';
  return { href: pathFor(other, locale), face: other };
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'en' ? 'ru' : 'en';
}

// ---- Notes (ADR 0003) ----------------------------------------
// The section sits outside both faces: /notes/ and /notes/ru/, an article at
// /notes/<slug>/ and /notes/ru/<slug>/. A slug is never 'ru' (src/lib/notes.ts
// fails the build on it), so the two lists can't collide with an article.
const NOTES_ROOT = '/notes/';

export function notesListPath(locale: Locale): string {
  return locale === 'en' ? NOTES_ROOT : `${NOTES_ROOT}ru/`;
}

export function notePath(locale: Locale, slug: string): string {
  return `${notesListPath(locale)}${slug}/`;
}

// The RSS feed of one language: /notes/rss.xml, /notes/ru/rss.xml. A file,
// not a page, so no trailing slash: the build writes it under this name.
// `astro dev` with trailingSlash: 'always' answers at /notes/rss.xml/ instead.
export function notesFeedPath(locale: Locale): string {
  return `${notesListPath(locale)}rss.xml`;
}

// Where the language switch on a Notes page leads, so it never ends on a 404:
// the translation of this article, else the list in that language, else the
// research face in that language (a language with no articles has no list).
export function notesSwitchPath(
  target: Locale,
  { translation, hasList }: { translation?: string; hasList: boolean },
): string {
  if (translation) return notePath(target, translation);
  if (hasList) return notesListPath(target);
  return pathFor('research', target);
}

// The rest parameter of src/pages/notes/[...path].astro for a Notes path:
// '/notes/' → undefined, '/notes/ru/x/' → 'ru/x'.
export function notesRouteParam(path: string): string | undefined {
  if (!path.startsWith(NOTES_ROOT)) throw new Error(`Not a Notes path: ${path}`);
  return path.slice(NOTES_ROOT.length).replace(/\/$/, '') || undefined;
}

// Absolute URL from a site-root path. The root keeps its slash: bare
// 'https://mozhaev.pro' as a canonical would also be a redirect.
export function abs(site: URL | undefined, p: string): string {
  const base = site ? site.origin : 'https://mozhaev.pro';
  return base + p;
}
