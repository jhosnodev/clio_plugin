/**
 * Lector del Markdown que exporta Clio Reader (F-008, versión 1).
 * Equivale a `packages/annotations/src/annotation-markdown.ts` de clio_reader.
 */
import type { Annotation, AnnotationType, ClioExport, Section } from './types';

const BLOCK = /<!--\s*clio:([a-z]+)\s+((?:(?!<!--)[\s\S])*?)-->/gi;
const BLOCK_OPENING = /<!--\s*clio:(highlight|note|bookmark)\b/gi;

export type ParseResult =
  | { readonly status: 'ok'; readonly data: ClioExport }
  | { readonly status: 'not-clio' }
  | { readonly status: 'unsupported'; readonly version: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAnnotationType(value: string): value is AnnotationType {
  return value === 'highlight' || value === 'note' || value === 'bookmark';
}

export function normalizeNewlines(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function readFrontmatter(md: string): Map<string, string> | null {
  if (!md.startsWith('---\n')) return null;
  const end = md.indexOf('\n---', 3);
  if (end === -1) return null;
  const map = new Map<string, string>();
  for (const line of md.slice(4, end).split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const raw = line.slice(colon + 1).trim();
    const quoted = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"');
    map.set(line.slice(0, colon).trim(), quoted ? raw.slice(1, -1).replace(/\\(["\\])/g, '$1') : raw);
  }
  return map;
}

function toNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readSection(locator: Record<string, unknown>, general: boolean): Section {
  if (general) return { kind: 'general' };
  const paged = locator.format === 'pdf' || locator.format === 'cbz';
  const index = toNumber(paged ? locator.page : locator.positionOrder);
  if (index === null || index < 0) return { kind: 'unplaced' };
  return paged ? { kind: 'page', index } : { kind: 'chapter', index };
}

function readSortWithin(locator: Record<string, unknown>): number {
  if (locator.format === 'pdf' || locator.format === 'cbz') return toNumber(locator.scrollY) ?? 0;
  if (isObject(locator.anchor)) return toNumber(locator.anchor.start) ?? 0;
  return toNumber(locator.scrollRatio) ?? 0;
}

export function toAnnotation(type: AnnotationType, raw: unknown): Annotation | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || raw.id.trim() === '') return null;
  if (type === 'note' && typeof raw.body !== 'string') return null;
  const text = (value: unknown): string =>
    typeof value === 'string' ? normalizeNewlines(value).trim() : '';
  const rawLocator = type === 'highlight' ? raw.locatorStart : raw.locator;
  const locator = isObject(rawLocator) ? rawLocator : {};
  const general = type === 'note' && raw.scope === 'book';
  return {
    type,
    id: raw.id,
    quote: type === 'bookmark' || general ? '' : text(raw.selectedText),
    body: text(type === 'note' ? raw.body : type === 'highlight' ? raw.note : raw.label),
    color: type === 'highlight' && typeof raw.color === 'string' ? raw.color : null,
    general,
    section: readSection(locator, general),
    sortWithin: readSortWithin(locator),
    createdAt: toNumber(raw.createdAt) ?? 0,
    raw,
  };
}

const SECTION_RANK = { general: 0, chapter: 1, page: 1, unplaced: 2 } as const;

export function compareAnnotations(a: Annotation, b: Annotation): number {
  const rank = SECTION_RANK[a.section.kind] - SECTION_RANK[b.section.kind];
  if (rank !== 0) return rank;
  if ('index' in a.section && 'index' in b.section && a.section.index !== b.section.index) {
    return a.section.index - b.section.index;
  }
  if (!a.general && a.sortWithin !== b.sortWithin) return a.sortWithin - b.sortWithin;
  return a.createdAt - b.createdAt;
}

/** Anotaciones contenidas en los comentarios `<!-- clio:tipo {json} -->`. */
export function readAnnotationBlocks(md: string): { annotations: Annotation[]; damaged: number } {
  const annotations: Annotation[] = [];
  const seen = new Set<string>();
  let closed = 0;
  let damaged = 0;
  for (const match of md.matchAll(BLOCK)) {
    const type = (match[1] ?? '').toLowerCase();
    if (!isAnnotationType(type)) continue;
    closed++;
    let annotation: Annotation | null = null;
    try {
      annotation = toAnnotation(type, JSON.parse(match[2] ?? ''));
    } catch {
      // JSON inválido: cuenta como dañado.
    }
    if (!annotation) damaged++;
    else if (!seen.has(annotation.id)) {
      seen.add(annotation.id);
      annotations.push(annotation);
    }
  }
  const opened = [...md.matchAll(BLOCK_OPENING)].length;
  return { annotations, damaged: damaged + Math.max(0, opened - closed) };
}

export function parseClioExport(source: string): ParseResult {
  const md = normalizeNewlines(source);
  const meta = readFrontmatter(md);
  if (meta?.get('clio') !== 'annotations') return { status: 'not-clio' };
  const version = meta.get('version') ?? '';
  if (version !== '1') return { status: 'unsupported', version };
  const bookId = meta.get('bookId') ?? '';
  if (!bookId) return { status: 'not-clio' };
  const { annotations, damaged } = readAnnotationBlocks(md);
  return {
    status: 'ok',
    data: {
      bookId,
      title: meta.get('bookTitle') || bookId,
      annotations: annotations.sort(compareAnnotations),
      damaged,
    },
  };
}
