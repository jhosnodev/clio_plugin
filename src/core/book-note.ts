/** Formato de la nota de un libro en el vault: cómo se escribe y cómo se localiza cada bloque. */
import { blockAnchor, clioUrl } from './links';
import { readAnnotationBlocks } from './parse-export';
import type { Annotation, AnnotationType, Section } from './types';

export interface NoteLabels {
  readonly highlight: string;
  readonly note: string;
  readonly bookmark: string;
  readonly openInClio: string;
  readonly general: string;
  readonly unplaced: string;
  readonly chapter: (number: number) => string;
  readonly page: (number: number) => string;
  readonly fromClio: string;
}

const CALLOUTS: Record<AnnotationType, string> = {
  highlight: 'quote',
  note: 'note',
  bookmark: 'bookmark',
};

const DATA_LINE = /^\s*<!--\s*clio:(index|highlight|note|bookmark)\b.*-->\s*$/;
const INDEX_LINE = /^\s*<!--\s*clio:index\s+(.*?)\s*-->\s*$/;

/** Bloque de una anotación en la nota; las líneas son índices del array de líneas. */
export interface NoteBlock {
  /** Línea del encabezado del callout. */
  readonly start: number;
  /** Primera línea posterior al callout. */
  readonly contentEnd: number;
  /** Línea del `^clio-…`. */
  readonly anchorLine: number;
  readonly header: string;
  readonly content: string;
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

/** El texto del libro no debe interpretarse como Markdown. */
function escapeQuote(text: string): string {
  return text.replace(/[\\`*[\]#$<]|~~|==|%%/g, (match) => `\\${match}`);
}

/** El cuerpo es Markdown del usuario; solo se evita que abra un comentario. */
function neutralizeBody(text: string): string {
  return text.replace(/<!--/g, '<\\!--').replace(/%%/g, '\\%\\%');
}

function prefixLines(text: string, prefix: string): string[] {
  return text.split('\n').map((line) => `${prefix}${line}`.trimEnd());
}

export function renderHeader(bookId: string, annotation: Annotation, labels: NoteLabels): string {
  const color = annotation.color ? `|${annotation.color.replace(/[^\w-]/g, '')}` : '';
  const title = `${labels[annotation.type]} · ${labels.openInClio}`;
  return `> [!${CALLOUTS[annotation.type]}${color}] [${title}](${clioUrl(bookId, annotation.id)})`;
}

/** Contenido del callout, sin encabezado. Es lo que se compara para saber si se editó. */
export function renderContent(annotation: Annotation): string {
  const lines: string[] = [];
  if (annotation.quote) lines.push(...prefixLines(escapeQuote(annotation.quote), '> > '));
  if (annotation.quote && annotation.body) lines.push('>');
  if (annotation.body) lines.push(...prefixLines(neutralizeBody(annotation.body), '> '));
  return lines.join('\n');
}

export function renderBlock(bookId: string, annotation: Annotation, labels: NoteLabels): string[] {
  const content = renderContent(annotation);
  return [
    renderHeader(bookId, annotation, labels),
    ...(content ? content.split('\n') : []),
    '',
    `^${blockAnchor(annotation.id)}`,
  ];
}

export function renderSection(section: Section, labels: NoteLabels): string {
  switch (section.kind) {
    case 'general':
      return `## ${labels.general}`;
    case 'unplaced':
      return `## ${labels.unplaced}`;
    case 'chapter':
      return `## ${labels.chapter(section.index + 1)}`;
    case 'page':
      return `## ${labels.page(section.index)}`;
  }
}

export function renderEmptyNote(bookId: string, title: string): string {
  const heading = title.replace(/\s+/g, ' ').trim();
  return [
    '---',
    `clio-book-id: ${JSON.stringify(bookId)}`,
    `clio-title: ${JSON.stringify(heading)}`,
    '---',
    '',
    `# ${heading}`,
    '',
  ].join('\n');
}

export function findBlock(lines: readonly string[], annotationId: string): NoteBlock | null {
  const anchor = `^${blockAnchor(annotationId)}`;
  const anchorLine = lines.findIndex((line) => line.trimEnd() === anchor);
  if (anchorLine === -1) return null;
  let contentEnd = anchorLine;
  while (contentEnd > 0 && lines[contentEnd - 1]?.trim() === '') contentEnd--;
  let start = contentEnd;
  while (start > 0 && lines[start - 1]?.startsWith('>')) start--;
  // Dos callouts pegados forman una sola cita: el bloque empieza en el último encabezado.
  for (let i = contentEnd - 1; i > start; i--) {
    if (/^> ?\[!/.test(lines[i] ?? '')) {
      start = i;
      break;
    }
  }
  const hasHeader = start < contentEnd && /^> ?\[!/.test(lines[start] ?? '');
  return {
    start,
    contentEnd,
    anchorLine,
    header: hasHeader ? (lines[start] ?? '') : '',
    content: lines
      .slice(hasHeader ? start + 1 : start, contentEnd)
      .map((line) => line.trimEnd())
      .join('\n'),
  };
}

export interface NoteData {
  /** Última versión importada de cada anotación. */
  readonly base: Map<string, Annotation>;
  /** Todos los IDs importados alguna vez, incluidos los que el usuario borró. */
  readonly index: Set<string>;
}

export function readData(lines: readonly string[]): NoteData {
  const dataLines = lines.filter((line) => DATA_LINE.test(line));
  const { annotations } = readAnnotationBlocks(dataLines.join('\n'));
  const base = new Map(annotations.map((annotation) => [annotation.id, annotation]));
  const index = new Set(base.keys());
  for (const line of dataLines) {
    const json = INDEX_LINE.exec(line)?.[1];
    if (json === undefined) continue;
    try {
      const ids: unknown = JSON.parse(json);
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') index.add(id);
    } catch {
      // Índice dañado: quedan los IDs de los datos.
    }
  }
  return { base, index };
}

/** Reescribe los datos de Clio en el sitio donde estaban, o al final si no había. */
export function writeData(lines: readonly string[], data: NoteData): string[] {
  const first = lines.findIndex((line) => DATA_LINE.test(line));
  const rendered = [
    `<!-- clio:index ${safeJson([...data.index])} -->`,
    ...[...data.base.values()].map((item) => `<!-- clio:${item.type} ${safeJson(item.raw)} -->`),
  ];
  if (first === -1) {
    const body = [...lines];
    while (body.length > 0 && body[body.length - 1]?.trim() === '') body.pop();
    return [...body, '', ...rendered, ''];
  }
  const keep = (line: string): boolean => !DATA_LINE.test(line);
  return [...lines.slice(0, first), ...rendered, ...lines.slice(first).filter(keep)];
}

export function isDataLine(line: string): boolean {
  return DATA_LINE.test(line);
}
