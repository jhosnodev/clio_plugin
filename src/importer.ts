import { normalizePath, parseYaml, TFile, type App } from 'obsidian';

import { renderEmptyNote } from './core/book-note';
import { NOTE_LABELS } from './core/labels';
import {
  mergeExport,
  resolveConflict,
  resolveRemoved,
  type Conflict,
  type MergeResult,
  type RemovedInClio,
  type Resolution,
} from './core/merge';
import type { ClioExport } from './core/types';
import { language } from './i18n';
import type { ClioSettings } from './settings';

const BOOK_ID_KEY = 'clio-book-id';

export interface PendingReview {
  readonly bookId: string;
  readonly title: string;
  readonly file: TFile;
  readonly conflicts: readonly Conflict[];
  readonly removedInClio: readonly RemovedInClio[];
}

export class DuplicatedNoteError extends Error {
  constructor(readonly paths: readonly string[]) {
    super(paths.join(', '));
  }
}

function safeFileName(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return name.slice(0, 120).trim() || 'Clio';
}

export class Importer {
  constructor(
    private readonly app: App,
    private readonly settings: () => ClioSettings,
  ) {}

  /** ID de libro de una nota, aunque Obsidian aún no la haya indexado. */
  async bookIdOf(file: TFile): Promise<string | null> {
    const cache = this.app.metadataCache.getFileCache(file);
    let frontmatter: unknown = cache?.frontmatter;
    if (!cache) {
      const content = await this.app.vault.cachedRead(file);
      const yaml = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
      if (!yaml?.includes(BOOK_ID_KEY)) return null;
      try {
        frontmatter = parseYaml(yaml);
      } catch {
        return null;
      }
    }
    if (typeof frontmatter !== 'object' || frontmatter === null) return null;
    const id = (frontmatter as Record<string, unknown>)[BOOK_ID_KEY];
    return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
  }

  async findNote(bookId: string): Promise<TFile | null> {
    const found: TFile[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      if ((await this.bookIdOf(file)) === bookId) found.push(file);
    }
    if (found.length > 1) throw new DuplicatedNoteError(found.map((file) => file.path));
    return found[0] ?? null;
  }

  async importBook(
    source: ClioExport,
    restoreDeleted = false,
  ): Promise<{ file: TFile; result: MergeResult } | null> {
    let file = await this.findNote(source.bookId);
    if (!file) {
      const { includeBookmarks } = this.settings();
      const hasContent = source.annotations.some((a) => includeBookmarks || a.type !== 'bookmark');
      if (!hasContent) return null;
      const result = this.merge(renderEmptyNote(source.bookId, source.title), source, false);
      file = await this.createNote(source, result.text);
      return { file, result };
    }
    // Primero se calcula sin escribir, para no tocar la fecha de notas sin cambios.
    const current = await this.app.vault.read(file);
    let result = this.merge(current, source, restoreDeleted);
    if (result.text !== current) {
      await this.app.vault.process(file, (text) => {
        result = this.merge(text, source, restoreDeleted);
        return result.text;
      });
    }
    return { file, result };
  }

  async applyConflict(
    review: PendingReview,
    conflict: Conflict,
    resolution: Resolution,
  ): Promise<boolean> {
    return this.edit(review.file, (text) =>
      resolveConflict(text, review.bookId, conflict, resolution, NOTE_LABELS[language()]),
    );
  }

  async applyRemoved(
    review: PendingReview,
    removed: RemovedInClio,
    resolution: 'keep' | 'remove',
  ): Promise<boolean> {
    return this.edit(review.file, (text) => resolveRemoved(text, removed, resolution));
  }

  private async edit(file: TFile, change: (text: string) => string | null): Promise<boolean> {
    let applied = false;
    await this.app.vault.process(file, (text) => {
      const next = change(text);
      applied = next !== null;
      return next ?? text;
    });
    return applied;
  }

  private merge(text: string, source: ClioExport, restoreDeleted: boolean): MergeResult {
    return mergeExport(text, source, {
      labels: NOTE_LABELS[language()],
      knownLabels: Object.values(NOTE_LABELS),
      includeBookmarks: this.settings().includeBookmarks,
      restoreDeleted,
    });
  }

  private async createNote(source: ClioExport, text: string): Promise<TFile> {
    const target = this.settings().targetFolder.trim();
    const folder = target ? normalizePath(target) : '';
    if (folder && folder !== '/' && !this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder);
    }
    const base = safeFileName(source.title);
    for (let attempt = 1; ; attempt++) {
      const path = normalizePath(`${folder}/${base}${attempt > 1 ? ` ${attempt}` : ''}.md`);
      if (await this.app.vault.adapter.exists(path)) continue;
      return this.app.vault.create(path, text);
    }
  }
}
