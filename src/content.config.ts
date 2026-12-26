import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { NOTES_DIR, NOTES_PATTERN } from './lib/notes-markdown';

// Notes: src/content/notes/<lang>/<slug>.md (ADR 0003). The language comes
// from the folder and the slug from the file name; src/lib/notes.ts checks
// both, and fails the build on an .md file anywhere else under notes/.

// A production build drops drafts in the loader itself, before Astro reads
// them: a draft filtered out after getCollection() would still have its
// images processed into dist/_astro/. `astro dev` shows drafts. The loader
// reads .md files at any depth (NOTES_PATTERN), so drafts are looked for at
// any depth too: a draft in the wrong folder must not leak its images either.
function draftPatterns(): string[] {
  if (!import.meta.env.PROD) return [];
  const root = fileURLToPath(new URL(`../${NOTES_DIR}/`, import.meta.url));
  if (!existsSync(root)) return [];
  const drafts: string[] = [];
  for (const item of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!item.isFile() || !item.name.endsWith('.md')) continue;
    const file = join(item.parentPath, item.name);
    if (isDraft(readFileSync(file, 'utf8'))) drafts.push(`!${escapeGlob(relative(root, file).split(sep).join('/'))}`);
  }
  return drafts;
}

// `draft: true` at the top level of the front matter (YAML, or TOML between
// +++). Any spelling this misses is still caught: src/lib/notes.ts fails a
// production build that contains a draft.
function isDraft(source: string): boolean {
  const fm = /^\uFEFF?(---|\+\+\+)[^\S\r\n]*\r?\n([\s\S]*?)\r?\n\1[^\S\r\n]*(?:\r?\n|$)/.exec(source);
  if (!fm) return false;
  const line = fm[1] === '---' ? /^draft[^\S\r\n]*:[^\S\r\n]*(true|True|TRUE)[^\S\r\n]*(#.*)?$/m : /^draft[^\S\r\n]*=[^\S\r\n]*true[^\S\r\n]*(#.*)?$/m;
  return line.test(fm[2]);
}

function escapeGlob(path: string): string {
  return path.replace(/[\\*?[\]{}()!+@]/g, '\\$&');
}

const notes = defineCollection({
  loader: glob({
    base: NOTES_DIR,
    pattern: [NOTES_PATTERN, ...draftPatterns()],
    // The id is the path as written, 'ru/my-note'. Astro's default would
    // slugify it ('My Note.md' → 'my-note') and hide a bad file name from the
    // slug check.
    generateId: ({ entry }) => entry.replace(/\.md$/, ''),
  }),
  schema: z
    .object({
      title: z.string().trim().min(1),
      description: z.string().trim().min(1).max(200),
      date: z.coerce.date(),
      updated: z.coerce.date().optional(),
      tags: z.array(z.string().trim().min(1)).default([]),
      draft: z.boolean().default(false),
      habrUrl: z
        .string()
        .url()
        .refine((u) => /^https:\/\/(www\.)?habr\.com\//.test(u), { message: 'habrUrl must be an https://habr.com/ address' })
        .optional(),
    })
    .strict()
    .refine((d) => !d.updated || d.updated >= d.date, { message: '`updated` is earlier than `date`', path: ['updated'] }),
});

export const collections = { notes };
