// Markdown plugins for the Notes section (ADR 0003). They act only on files in
// src/content/notes/<lang>/ and only on the HTML Astro builds from them: they
// never write to the .md files and never touch code, in blocks or inline.
//
// No dependencies: the trees are walked by hand, so nothing new is installed.
// Both plugins avoid throwing on purpose. Astro logs an error thrown inside a
// Markdown plugin, exits 0 and publishes an empty article, so a plugin cannot
// fail the build. remarkNotesCheck leaves what it finds in the entry's
// rendered frontmatter instead, and src/lib/notes.ts fails the build on it.
import { readFileSync } from 'node:fs';
import { NOTES_UI, type Locale } from './content';

export const NOTES_DIR = 'src/content/notes';
export const NOTES_PATTERN = '{en,ru}/*.md';

// Where remarkNotesCheck leaves its findings: entry.rendered.metadata.frontmatter[PROBLEMS_KEY].
export const PROBLEMS_KEY = 'notesProblems';

// Minimal unist shapes: mdast and hast nodes are plain objects with a type.
interface Node {
  type: string;
  children?: Node[];
  value?: string;
  url?: string;
  identifier?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  position?: { start: { line: number } };
}
interface VFileLike {
  path?: string;
  data: { astro?: { frontmatter?: Record<string, unknown> } };
}

const NOTE_FILE = /[\\/]src[\\/]content[\\/]notes[\\/](en|ru)[\\/][^\\/]+\.md$/;

/** The article's language, from its folder; undefined for any other Markdown file. */
export function noteLocaleOf(path: unknown): Locale | undefined {
  if (typeof path !== 'string') return undefined;
  return NOTE_FILE.exec(path)?.[1] as Locale | undefined;
}

// ---- checks (remark: the Markdown tree, before it becomes HTML) ------------

// A URL with a scheme, as the browser reads it: it drops tabs and newlines
// anywhere and control characters and spaces at the start, so "java\tscript:"
// still runs as javascript:.
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
function scheme(url: string): string | undefined {
  const clean = url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+/, '');
  if (clean.startsWith('//')) return '//';
  return SCHEME.exec(clean)?.[1].toLowerCase();
}
const LINK_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * Collects what rule 7 and rule 6 of CLAUDE.md forbid in an article: raw HTML
 * (comments included), images that are not files next to the article, links
 * other than http(s), mailto, a relative path or an #anchor. Code blocks and
 * inline code are separate node types, and an autolink like <https://…> is a
 * link node, so examples in code and autolinks are not reported.
 */
export function remarkNotesCheck() {
  return (tree: Node, file: VFileLike) => {
    if (!noteLocaleOf(file.path)) return;
    const offset = bodyLineOffset(file.path!);
    const where = (node: Node) =>
      node.position ? `line ${node.position.start.line + offset}` : 'somewhere in the text';

    const definitions = new Map<string, string>();
    walk(tree, (node) => {
      if (node.type === 'definition' && node.identifier) definitions.set(node.identifier, node.url ?? '');
    });

    const problems: string[] = [];
    walk(tree, (node) => {
      switch (node.type) {
        case 'html': {
          const text = (node.value ?? '').replace(/\s+/g, ' ').trim();
          problems.push(
            text.startsWith('<!--')
              ? `${where(node)}: HTML comment "${clip(text)}". It would be published in the page source, and ` +
                  'articles are Markdown only (CLAUDE.md, rule 7): delete it.'
              : `${where(node)}: raw HTML "${clip(text)}". Articles are Markdown only (CLAUDE.md, rule 7): ` +
                  'write it in Markdown, or put an example in `inline code` or a code block.',
          );
          break;
        }
        case 'image':
        case 'imageReference': {
          const url = node.type === 'image' ? node.url ?? '' : definitions.get(node.identifier ?? '') ?? '';
          if (scheme(url)) {
            problems.push(
              `${where(node)}: image "${clip(url)}" is not a local file. A page may not load anything from ` +
                'another domain (CLAUDE.md, rule 6): save the image next to the article and use a relative path.',
            );
          }
          break;
        }
        case 'link':
        case 'definition': {
          const s = scheme(node.url ?? '');
          if (s && !LINK_SCHEMES.has(s)) {
            problems.push(
              `${where(node)}: link "${clip(node.url ?? '')}" is not allowed. ` +
                'Use http(s)://, mailto:, a relative path or an #anchor' +
                (s === '//' ? ' (write the scheme: https://).' : '.'),
            );
          }
          break;
        }
      }
    });

    if (problems.length) {
      file.data.astro ??= {};
      file.data.astro.frontmatter ??= {};
      file.data.astro.frontmatter[PROBLEMS_KEY] = problems;
    }
  };
}

function clip(text: string, max = 70): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// Astro hands the plugins the body without its front matter and trimmed, so
// tree line numbers start at the first line of text. Count what came before it
// to report lines as the author's editor shows them.
function bodyLineOffset(path: string): number {
  let src: string;
  try {
    src = readFileSync(path, 'utf8');
  } catch {
    return 0;
  }
  const fm = /^\uFEFF?(---|\+\+\+)[^\S\r\n]*\r?\n[\s\S]*?\r?\n\1[^\S\r\n]*(?=\r?\n|$)/.exec(src);
  let i = fm ? fm[0].length : 0;
  while (i < src.length && /\s/.test(src[i])) i++;
  return (src.slice(0, i).match(/\n/g) ?? []).length;
}

// ---- transforms (rehype: the HTML tree) ------------------------------------

/**
 * Wraps tables in a focusable scroll container and right-aligns columns of
 * numbers, turns an image with a Markdown title into a figure with a caption,
 * puts the footnote labels in the article's language, keeps the numbering of
 * a list that starts past 1, and in Russian binds short words with no-break
 * spaces (setting heading ids first, so anchors don't change).
 */
export function rehypeNotes() {
  return (tree: Node, file: VFileLike) => {
    const locale = noteLocaleOf(file.path);
    if (!locale) return;
    wrapTables(tree, locale);
    makeFigures(tree);
    localiseFootnotes(tree, locale);
    keepListStart(tree);
    if (locale === 'ru') {
      setHeadingIds(tree);
      typographTree(tree);
    }
  };
}

// Astro gives a heading its id after our plugins have run, slugging the text
// with github-slugger, which deletes U+00A0: "Работа с данными" would become
// #работа-сданными. So before the no-break spaces go in, the ids are set here
// from the text as written, the way github-slugger does it (Astro keeps an id
// that is already there). Same result for Latin and Cyrillic text; it differs
// only on symbols newer than github-slugger's tables, such as Ⓐ.
function setHeadingIds(tree: Node) {
  const seen = new Map<string, number>();
  eachElement(tree, (el) => {
    if (!/^h[1-6]$/.test(el.tagName!)) return;
    if (typeof el.properties?.id === 'string') return 'skip';
    const base = textOf(el).toLowerCase().replace(/[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc} -]/gu, '').replace(/ /g, '-');
    let id = base;
    while (seen.has(id)) {
      const n = seen.get(base)! + 1;
      seen.set(base, n);
      id = `${base}-${n}`;
    }
    seen.set(id, 0);
    (el.properties ??= {}).id = id.replace(/-$/, '');
    return 'skip';
  });
}

function wrapTables(tree: Node, locale: Locale) {
  eachElement(tree, (el, parent, i) => {
    if (el.tagName !== 'table') return;
    alignNumberColumns(el);
    parent.children![i] = h('div', { className: ['table-scroll'], tabIndex: 0, role: 'region', ariaLabel: NOTES_UI[locale].table }, [el]);
    return 'skip';
  });
}

// A column whose body cells are all numbers (or empty) is set flush right,
// unless the author already aligned it in Markdown (|---:|).
const NUMBER = /^[-+−±~≈]?\s?\d[\d\s\u00A0\u202F.,]*\s?[%‰]?$/;
function alignNumberColumns(table: Node) {
  const rows: Node[][] = [];
  eachElement(table, (el) => {
    if (el.tagName === 'tr') rows.push(elements(el));
  });
  const body = rows.slice(1);
  if (!body.length) return;
  const width = Math.max(...rows.map((r) => r.length));
  for (let c = 0; c < width; c++) {
    const cells = rows.map((r) => r[c]).filter(Boolean);
    if (cells.some((cell) => cell.properties?.align)) continue;
    const values = body.map((r) => (r[c] ? textOf(r[c]).trim() : ''));
    if (!values.some(Boolean) || !values.every((v) => !v || NUMBER.test(v))) continue;
    for (const cell of cells) addClass(cell, 'num');
  }
}

function makeFigures(tree: Node) {
  eachElement(tree, (el, parent, i) => {
    if (el.tagName !== 'p') return;
    const kids = (el.children ?? []).filter((k) => !(k.type === 'text' && !k.value?.trim()));
    const img = kids[0];
    if (kids.length !== 1 || img.type !== 'element' || img.tagName !== 'img') return;
    const title = img.properties?.title;
    if (typeof title !== 'string' || !title.trim()) return;
    delete img.properties!.title; // the caption says it; a tooltip would repeat it
    parent.children![i] = h('figure', {}, [img, h('figcaption', {}, [{ type: 'text', value: title.trim() }])]);
    return 'skip';
  });
}

// remark-rehype writes the footnote labels in English and the back link as
// "↩", which our fonts lack and iOS may draw as an emoji.
function localiseFootnotes(tree: Node, locale: Locale) {
  const ui = NOTES_UI[locale];
  eachElement(tree, (el, parent, i) => {
    if (el.tagName === 'h2' && el.properties?.id === 'footnote-label') {
      el.children = [{ type: 'text', value: ui.footnotes }];
      el.properties!.className = ['visually-hidden'];
      return;
    }
    if (el.tagName === 'a' && el.properties && 'dataFootnoteBackref' in el.properties) {
      const ref = /(\d+(?:-\d+)?)$/.exec(String(el.properties.ariaLabel ?? ''))?.[1];
      if (ref) el.properties.ariaLabel = `${ui.backToRef} ${ref}`;
      for (const k of el.children ?? []) if (k.type === 'text') k.value = k.value!.replace('↩', '↑');
      const before = parent.children![i - 1];
      if (before?.type === 'text') before.value = before.value!.replace(/\s+$/, '\u00A0');
      return 'skip';
    }
  });
}

// Lists are numbered with a CSS counter (the design wants the number in a
// different face), so a list Markdown starts at "4." needs its counter set.
function keepListStart(tree: Node) {
  eachElement(tree, (el) => {
    if (el.tagName !== 'ol') return;
    const start = Number(el.properties?.start ?? 1);
    if (Number.isInteger(start) && start !== 1) el.properties!.style = `counter-reset: note-item ${start - 1}`;
  });
}

// ---- Russian typography -----------------------------------------------------

// No-break space after a one-letter word, before a dash, and between a number
// and the word after it. Text is read a block at a time so a rule also works
// across inline tags ("в <em>мире</em>"); code, footnote marks and images are
// opaque, and other blocks inside a block are handled on their own.
const BLOCKS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'td', 'figcaption', 'dt', 'dd', 'summary']);
const INLINE = new Set(['a', 'em', 'strong', 'b', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'span', 'abbr', 'q', 'cite', 'dfn', 'time']);
const OPAQUE = '\uFFFC';
const RULES: RegExp[] = [
  /(?<![\p{L}\p{N}\p{M}\uFFFC])\p{Script=Cyrillic}([ \t\r\n]+)(?=\S)/gu,
  /([ \t\r\n]+)(?=[—–])/gu,
  /(?<=\p{N})([ \t\r\n]+)(?=\p{L})/gu,
];

/** The same rules for a plain string, such as an article title. */
export function typographRu(text: string): string {
  const marks = markSpaces(text);
  return applyMarks(text, marks, 0);
}

function typographTree(tree: Node) {
  eachElement(tree, (el) => {
    if (el.tagName === 'pre' || el.tagName === 'code') return 'skip';
    if (!BLOCKS.has(el.tagName!)) return;
    const segments: Array<Node | null> = [];
    collectText(el, segments);
    const joined = segments.map((s) => (s ? s.value! : OPAQUE)).join('');
    const marks = markSpaces(joined);
    if (!marks.some(Boolean)) return;
    let at = 0;
    for (const s of segments) {
      if (!s) {
        at += 1;
        continue;
      }
      const len = s.value!.length;
      s.value = applyMarks(s.value!, marks, at);
      at += len;
    }
  });
}

function collectText(el: Node, out: Array<Node | null>) {
  for (const k of el.children ?? []) {
    if (k.type === 'text') out.push(k);
    else if (k.type === 'element' && INLINE.has(k.tagName!) && !isFootnoteLink(k)) collectText(k, out);
    else if (k.type === 'element') out.push(null); // code, sup, img, br, a nested block…
  }
}

function isFootnoteLink(el: Node): boolean {
  const p = el.properties ?? {};
  return 'dataFootnoteRef' in p || 'dataFootnoteBackref' in p;
}

// 1 = the first character of a run of spaces that becomes one no-break space,
// 2 = the rest of that run, dropped.
function markSpaces(text: string): Uint8Array {
  const marks = new Uint8Array(text.length);
  for (const rule of RULES) {
    for (const m of text.matchAll(rule)) {
      const start = m.index! + m[0].indexOf(m[1]);
      marks[start] = 1;
      for (let k = start + 1; k < start + m[1].length; k++) marks[k] = 2;
    }
  }
  return marks;
}

function applyMarks(value: string, marks: Uint8Array, from: number): string {
  let out = '';
  for (let k = 0; k < value.length; k++) {
    const mark = marks[from + k];
    if (mark === 1) out += '\u00A0';
    else if (mark !== 2) out += value[k];
  }
  return out;
}

// ---- tree helpers -----------------------------------------------------------

type Visit = (el: Node, parent: Node, index: number) => void | 'skip';

// Depth-first over elements. A visitor may replace parent.children[index];
// returning 'skip' leaves the new node's subtree alone, so a table wrapped in
// a div is not found again inside it.
function eachElement(node: Node, visit: Visit) {
  const kids = node.children;
  if (!kids) return;
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    if (kid.type !== 'element') {
      if (kid.children) eachElement(kid, visit);
      continue;
    }
    if (visit(kid, node, i) === 'skip') continue;
    eachElement(kids[i], visit);
  }
}

function walk(node: Node, visit: (node: Node) => void) {
  visit(node);
  for (const kid of node.children ?? []) walk(kid, visit);
}

function elements(node: Node): Node[] {
  return (node.children ?? []).filter((k) => k.type === 'element');
}

function textOf(node: Node): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}

function addClass(el: Node, name: string) {
  const props = (el.properties ??= {});
  const current = Array.isArray(props.className) ? (props.className as string[]) : [];
  props.className = [...current, name];
}

function h(tagName: string, properties: Record<string, unknown>, children: Node[]): Node {
  return { type: 'element', tagName, properties, children };
}
