/** Actualiza la nota de un libro con un export de Clio sin pisar lo que escribió el usuario. */
import {
  findBlock,
  isDataLine,
  readData,
  renderBlock,
  renderContent,
  renderHeader,
  renderSection,
  writeData,
  type NoteLabels,
} from './book-note';
import { compareAnnotations } from './parse-export';
import type { Annotation, ClioExport, Section } from './types';

export interface Conflict {
  readonly id: string;
  /** Contenido del callout en el vault, tal cual. */
  readonly mine: string;
  readonly incoming: Annotation;
}

export interface RemovedInClio {
  readonly id: string;
  readonly mine: string;
}

export interface MergeOptions {
  readonly labels: NoteLabels;
  /** Etiquetas de todos los idiomas, para reconocer encabezados generados antes. */
  readonly knownLabels: readonly NoteLabels[];
  readonly includeBookmarks: boolean;
  /** Vuelve a crear las anotaciones que el usuario borró de la nota. */
  readonly restoreDeleted?: boolean;
}

export interface MergeResult {
  readonly text: string;
  readonly added: number;
  readonly updated: number;
  readonly conflicts: readonly Conflict[];
  readonly removedInClio: readonly RemovedInClio[];
}

export type Resolution = 'mine' | 'clio' | 'both';

function splitText(text: string): { lines: string[]; join: (lines: readonly string[]) => string } {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { lines: text.split(/\r?\n/), join: (lines) => lines.join(eol) };
}

function sameJson(a: Annotation | undefined, b: Annotation): boolean {
  return a !== undefined && a.type === b.type && JSON.stringify(a.raw) === JSON.stringify(b.raw);
}

function sameSection(a: Section, b: Section): boolean {
  return a.kind === b.kind && ('index' in a ? a.index : -1) === ('index' in b ? b.index : -1);
}

function replaceContent(lines: string[], id: string, header: string | null, content: string): void {
  const block = findBlock(lines, id);
  if (!block) return;
  const newLines = content ? content.split('\n') : [];
  const newHeader = header ?? block.header;
  lines.splice(
    block.start,
    block.contentEnd - block.start,
    ...(newHeader ? [newHeader] : []),
    ...newLines,
  );
}

/** Líneas que son encabezados Markdown, sin contar las de bloques de código ni el frontmatter. */
function headingLines(lines: readonly string[]): Set<number> {
  const headings = new Set<number>();
  let fence: string | null = null;
  let first = 0;
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
    if (end !== -1) first = end + 1;
  }
  for (let i = first; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else if (fence === null && /^#{1,6}\s/.test(line)) {
      headings.add(i);
    }
  }
  return headings;
}

function insertAt(lines: string[], at: number, inserted: readonly string[]): void {
  const before = at > 0 && lines[at - 1]?.trim() !== '' ? [''] : [];
  const after = at < lines.length && lines[at]?.trim() !== '' ? [''] : [];
  lines.splice(at, 0, ...before, ...inserted, ...after);
}

function insertAnnotation(
  lines: string[],
  annotation: Annotation,
  ordered: readonly Annotation[],
  bookId: string,
  labels: NoteLabels,
): void {
  const position = ordered.indexOf(annotation);
  const located = (item: Annotation) => {
    const block = findBlock(lines, item.id);
    return block ? { item, block } : null;
  };
  let previous: ReturnType<typeof located> = null;
  for (let i = position - 1; i >= 0 && !previous; i--) previous = located(ordered[i]!);
  let next: ReturnType<typeof located> = null;
  for (let i = position + 1; i < ordered.length && !next; i++) next = located(ordered[i]!);

  const block = renderBlock(bookId, annotation, labels);
  const samePrevious = previous && sameSection(previous.item.section, annotation.section);
  if (!samePrevious && next && sameSection(next.item.section, annotation.section)) {
    insertAt(lines, next.block.start, block);
    return;
  }

  const headings = headingLines(lines);
  const content = samePrevious ? block : [renderSection(annotation.section, labels), '', ...block];
  if (previous) {
    // Lo que el usuario escribió debajo de la anotación anterior se queda con ella.
    const starts = new Set(ordered.map((item) => findBlock(lines, item.id)?.start));
    let at = previous.block.anchorLine + 1;
    while (at < lines.length) {
      if (headings.has(at) || isDataLine(lines[at] ?? '')) break;
      if (samePrevious && starts.has(at)) break;
      at++;
    }
    insertAt(lines, at, content);
    return;
  }
  if (next) {
    let at = next.block.start;
    for (let i = at - 1; i >= 0; i--) {
      if (headings.has(i)) {
        if (/^##\s/.test(lines[i] ?? '')) at = i;
        break;
      }
    }
    insertAt(lines, at, content);
    return;
  }
  const data = lines.findIndex(isDataLine);
  insertAt(lines, data === -1 ? lines.length : data, content);
}

export function mergeExport(text: string, source: ClioExport, options: MergeOptions): MergeResult {
  const { lines, join } = splitText(text);
  const { base, index } = readData(lines);
  const { labels, knownLabels, includeBookmarks, restoreDeleted } = options;
  const conflicts: Conflict[] = [];
  const removedInClio: RemovedInClio[] = [];
  const incomingIds = new Set(source.annotations.map((item) => item.id));
  const ordered = [...source.annotations].sort(compareAnnotations);
  let added = 0;
  let updated = 0;
  let changed = false;

  for (const incoming of ordered) {
    const block = findBlock(lines, incoming.id);
    const previous = base.get(incoming.id);

    if (!block) {
      const wasDeleted = index.has(incoming.id) && !restoreDeleted;
      if (wasDeleted) {
        if (base.delete(incoming.id)) changed = true;
        continue;
      }
      if (incoming.type === 'bookmark' && !includeBookmarks) continue;
      insertAnnotation(lines, incoming, ordered, source.bookId, labels);
      base.set(incoming.id, incoming);
      index.add(incoming.id);
      added++;
      changed = true;
      continue;
    }

    if (sameJson(previous, incoming)) continue;

    const incomingContent = renderContent(incoming);
    const baseContent = previous ? renderContent(previous) : null;
    const editedByUser = block.content !== baseContent;
    if (editedByUser && block.content !== incomingContent && baseContent !== incomingContent) {
      conflicts.push({ id: incoming.id, mine: block.content, incoming });
      continue;
    }

    const headerIsOurs =
      previous !== undefined &&
      knownLabels.some((known) => renderHeader(source.bookId, previous, known) === block.header);
    const header = headerIsOurs ? renderHeader(source.bookId, incoming, labels) : null;
    const content = editedByUser ? block.content : incomingContent;
    if (content !== block.content) updated++;
    replaceContent(lines, incoming.id, header, content);
    base.set(incoming.id, incoming);
    index.add(incoming.id);
    changed = true;
  }

  // Con bloques dañados no se sabe si una anotación falta o no se pudo leer.
  if (source.damaged === 0) {
    for (const id of [...base.keys()]) {
      if (incomingIds.has(id)) continue;
      const block = findBlock(lines, id);
      if (block) {
        removedInClio.push({ id, mine: block.content });
      } else {
        base.delete(id);
        changed = true;
      }
    }
  }

  return {
    text: changed ? join(writeData(lines, { base, index })) : text,
    added,
    updated,
    conflicts,
    removedInClio,
  };
}

/** Aplica la decisión del usuario. Devuelve `null` si la nota cambió desde que se mostró. */
export function resolveConflict(
  text: string,
  bookId: string,
  conflict: Conflict,
  resolution: Resolution,
  labels: NoteLabels,
): string | null {
  const { lines, join } = splitText(text);
  const block = findBlock(lines, conflict.id);
  if (!block || block.content !== conflict.mine) return null;
  const { base, index } = readData(lines);
  const theirs = renderContent(conflict.incoming);
  if (resolution === 'clio') {
    replaceContent(lines, conflict.id, renderHeader(bookId, conflict.incoming, labels), theirs);
  } else if (resolution === 'both') {
    const both = [conflict.mine, '>', `> **${labels.fromClio}**`, '>', theirs];
    replaceContent(lines, conflict.id, null, both.filter((part) => part !== '').join('\n'));
  }
  base.set(conflict.id, conflict.incoming);
  index.add(conflict.id);
  return join(writeData(lines, { base, index }));
}

/**
 * Anotación eliminada en Clio: `remove` la quita de la nota; `keep` la deja como
 * texto del usuario y Clio deja de seguirla.
 */
export function resolveRemoved(
  text: string,
  removed: RemovedInClio,
  resolution: 'keep' | 'remove',
): string | null {
  const { lines, join } = splitText(text);
  const block = findBlock(lines, removed.id);
  if (!block || block.content !== removed.mine) return null;
  const { base, index } = readData(lines);
  if (resolution === 'remove') {
    let end = block.anchorLine + 1;
    if (lines[end]?.trim() === '') end++;
    lines.splice(block.start, end - block.start);
  }
  base.delete(removed.id);
  index.delete(removed.id);
  return join(writeData(lines, { base, index }));
}
