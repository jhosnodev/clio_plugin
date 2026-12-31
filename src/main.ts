import { Notice, Plugin, TFile } from 'obsidian';

import { findBlock } from './core/book-note';
import { blockAnchor } from './core/links';
import { t } from './i18n';
import { DuplicatedNoteError, Importer, type PendingReview } from './importer';
import { DEFAULT_SETTINGS, type ClioSettings } from './settings';
import { FolderWatcher, scanFolder, type SourceScan } from './source-folder';
import { ReviewModal } from './ui/review-modal';
import { ClioSettingTab } from './ui/settings-tab';

interface ImportOptions {
  /** Lo pidió el usuario: informa también cuando no hay cambios. */
  readonly manual?: boolean;
  readonly bookId?: string;
  readonly restoreDeleted?: boolean;
}

export default class ClioPlugin extends Plugin {
  settings: ClioSettings = { ...DEFAULT_SETTINGS };
  private readonly importer = new Importer(this.app, () => this.settings);
  private readonly watcher = new FolderWatcher(() => void this.runImport());
  /** Cambios sin decidir, por libro. Se recalculan en cada importación. */
  private readonly pending = new Map<string, PendingReview>();
  /** Avisos automáticos ya mostrados, para no repetirlos en cada cambio. */
  private readonly notified = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  async onload(): Promise<void> {
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...((await this.loadData()) as Partial<ClioSettings> | null),
    };
    this.addSettingTab(new ClioSettingTab(this));
    this.addCommand({
      id: 'import',
      name: t('cmdImport'),
      callback: () => void this.runImport({ manual: true }),
    });
    this.addCommand({ id: 'review', name: t('cmdReview'), callback: () => void this.review() });
    this.addCommand({
      id: 'restore-deleted',
      name: t('cmdRestore'),
      callback: () => void this.restoreDeleted(),
    });
    this.registerObsidianProtocolHandler('clio', (params) => {
      const { book, annotation } = params;
      if (!book) return;
      this.app.workspace.onLayoutReady(() => void this.openAnnotation(book, annotation));
    });
    this.app.workspace.onLayoutReady(() => {
      this.restartWatcher();
      if (this.settings.autoImport && this.settings.sourceFolder) void this.runImport();
    });
    // Si la carpeta no existía o el sistema dejó de vigilarla, se recupera al volver.
    this.registerDomEvent(window, 'focus', () => {
      if (!this.settings.autoImport || !this.settings.sourceFolder || this.watcher.active) return;
      this.restartWatcher();
      if (this.watcher.active) void this.runImport();
    });
  }

  onunload(): void {
    this.watcher.stop();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async setSourceFolder(folder: string): Promise<void> {
    this.settings.sourceFolder = folder.trim();
    await this.saveSettings();
    this.restartWatcher();
    // Como petición del usuario, para que sepa si la carpeta sirve.
    if (this.settings.autoImport && this.settings.sourceFolder) {
      await this.runImport({ manual: true });
    }
  }

  restartWatcher(): void {
    this.watcher.stop();
    const { autoImport, sourceFolder } = this.settings;
    if (autoImport && sourceFolder) this.watcher.start(sourceFolder);
  }

  /** Las importaciones van en cola: dos a la vez podrían crear la misma nota dos veces. */
  private runImport(options: ImportOptions = {}): Promise<void> {
    const run = this.queue.then(() => this.importAll(options));
    this.queue = run.catch((error: unknown) => {
      console.error('[clio-reader]', error);
      new Notice(error instanceof Error ? error.message : String(error));
    });
    return this.queue as Promise<void>;
  }

  private notify(message: string, manual: boolean): void {
    if (!manual && this.notified.has(message)) return;
    this.notified.add(message);
    new Notice(message, 8000);
  }

  private async importAll({ manual = false, bookId, restoreDeleted }: ImportOptions): Promise<void> {
    const { sourceFolder } = this.settings;
    if (!sourceFolder) {
      if (manual) new Notice(t('noFolder'));
      return;
    }
    let scan: SourceScan;
    try {
      scan = await scanFolder(sourceFolder);
    } catch (error) {
      console.error('[clio-reader]', error);
      this.notify(t('folderError', { path: sourceFolder }), manual);
      return;
    }
    for (const { file, version } of scan.unsupported) {
      this.notify(t('unsupported', { file, version }), manual);
    }

    const sources = scan.exports.filter(({ data }) => !bookId || data.bookId === bookId);
    let added = 0;
    let updated = 0;
    let failed = false;
    for (const { file, data } of sources) {
      const { title } = data;
      if (data.damaged > 0) this.notify(t('damaged', { count: data.damaged, file }), manual);
      try {
        this.pending.delete(data.bookId);
        const imported = await this.importer.importBook(data, restoreDeleted);
        if (!imported) continue;
        added += imported.result.added;
        updated += imported.result.updated;
        const { conflicts, removedInClio } = imported.result;
        if (conflicts.length + removedInClio.length > 0) {
          this.pending.set(data.bookId, {
            bookId: data.bookId,
            title,
            file: imported.file,
            conflicts,
            removedInClio,
          });
        }
      } catch (error) {
        failed = true;
        console.error('[clio-reader]', error);
        const message =
          error instanceof DuplicatedNoteError
            ? t('duplicated', { title, paths: error.paths.join(', ') })
            : t('importFailed', { title, error: String(error) });
        this.notify(message, manual);
      }
    }

    if (added + updated > 0) new Notice(t('imported', { added, updated }));
    else if (manual && !failed) new Notice(t(sources.length > 0 ? 'upToDate' : 'noExports'));
    this.notifyPending(manual);
  }

  private notifyPending(manual: boolean): void {
    const reviews = [...this.pending.values()];
    const keys = reviews.flatMap((review) => [
      ...review.conflicts.map((c) => `${review.bookId}/${c.id}/${JSON.stringify(c.incoming.raw)}`),
      ...review.removedInClio.map((r) => `${review.bookId}/${r.id}/removed`),
    ]);
    if (keys.length === 0 || (!manual && keys.every((key) => this.notified.has(key)))) return;
    keys.forEach((key) => this.notified.add(key));
    new Notice(t('pending', { count: keys.length }), 10000);
  }

  private async review(): Promise<void> {
    await this.runImport();
    if (this.pending.size === 0) new Notice(t('nothingPending'));
    else new ReviewModal(this.app, this.importer, [...this.pending.values()]).open();
  }

  private async restoreDeleted(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    const bookId = file && file.extension === 'md' ? await this.importer.bookIdOf(file) : null;
    if (!bookId) new Notice(t('notClioNote'));
    else await this.runImport({ manual: true, bookId, restoreDeleted: true });
  }

  /** Destino de `obsidian://clio?book=…&annotation=…`. */
  private async openAnnotation(bookId: string, annotationId?: string): Promise<void> {
    try {
      // Siempre se importa antes: la anotación puede ser más nueva que la nota.
      await this.runImport({ bookId });
      const file: TFile | null = await this.importer.findNote(bookId);
      if (!file) {
        new Notice(t(this.settings.sourceFolder ? 'bookNotFound' : 'noFolder'));
        return;
      }
      const lines = (await this.app.vault.read(file)).split(/\r?\n/);
      const found = annotationId ? findBlock(lines, annotationId) : null;
      if (annotationId && !found) new Notice(t('annotationNotFound'));
      const subpath = annotationId && found ? `#^${blockAnchor(annotationId)}` : '';
      await this.app.workspace.openLinkText(`${file.path}${subpath}`, '', false);
    } catch (error) {
      console.error('[clio-reader]', error);
      new Notice(
        error instanceof DuplicatedNoteError
          ? t('duplicated', { title: bookId, paths: error.paths.join(', ') })
          : String(error),
      );
    }
  }
}
