import { ButtonComponent, Component, MarkdownRenderer, Modal, Notice, type App } from 'obsidian';

import { renderContent } from '../core/book-note';
import type { Conflict, RemovedInClio, Resolution } from '../core/merge';
import { t } from '../i18n';
import type { Importer, PendingReview } from '../importer';

type Item =
  | { readonly kind: 'conflict'; readonly review: PendingReview; readonly conflict: Conflict }
  | { readonly kind: 'removed'; readonly review: PendingReview; readonly removed: RemovedInClio };

/** Recorre los cambios pendientes de uno en uno; cerrar equivale a decidir después. */
export class ReviewModal extends Modal {
  private readonly items: readonly Item[];
  private readonly component = new Component();
  private position = 0;

  constructor(
    app: App,
    private readonly importer: Importer,
    reviews: readonly PendingReview[],
  ) {
    super(app);
    this.items = reviews.flatMap((review): Item[] => [
      ...review.conflicts.map((conflict): Item => ({ kind: 'conflict', review, conflict })),
      ...review.removedInClio.map((removed): Item => ({ kind: 'removed', review, removed })),
    ]);
  }

  onOpen(): void {
    this.component.load();
    this.modalEl.addClass('clio-review');
    this.show();
  }

  onClose(): void {
    this.component.unload();
    this.contentEl.empty();
  }

  private show(): void {
    const item = this.items[this.position];
    if (!item) {
      this.close();
      return;
    }
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(t(item.kind === 'conflict' ? 'conflictTitle' : 'removedTitle'));
    contentEl.createEl('p', {
      cls: 'clio-review-meta',
      text: `${item.review.title} · ${this.position + 1}/${this.items.length}`,
    });

    if (item.kind === 'conflict') {
      const { review, conflict } = item;
      this.preview(t('mine'), conflict.mine, review.file.path);
      this.preview(t('theirs'), renderContent(conflict.incoming), review.file.path);
      const resolve = (how: Resolution) => () => this.importer.applyConflict(review, conflict, how);
      this.buttons([
        [t('keepMine'), resolve('mine')],
        [t('useClio'), resolve('clio')],
        [t('keepBoth'), resolve('both')],
      ]);
    } else {
      const { review, removed } = item;
      contentEl.createEl('p', { text: t('removedDesc') });
      this.preview(t('mine'), removed.mine, review.file.path);
      this.buttons([
        [t('keepHere'), () => this.importer.applyRemoved(review, removed, 'keep')],
        [t('removeHere'), () => this.importer.applyRemoved(review, removed, 'remove')],
      ]);
    }
  }

  private preview(title: string, content: string, path: string): void {
    this.contentEl.createEl('h4', { text: title });
    const box = this.contentEl.createDiv({ cls: 'clio-review-preview' });
    const markdown = content.replace(/^> ?/gm, '').trim();
    if (markdown) void MarkdownRenderer.render(this.app, markdown, box, path, this.component);
    else box.setText(t('empty'));
  }

  private buttons(actions: ReadonlyArray<readonly [string, () => Promise<boolean>]>): void {
    const row = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const all: ButtonComponent[] = [];
    for (const [label, action] of actions) {
      all.push(
        new ButtonComponent(row).setButtonText(label).onClick(async () => {
          all.forEach((button) => button.setDisabled(true));
          try {
            if (!(await action())) new Notice(t('noteChanged'));
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          }
          this.next();
        }),
      );
    }
    all.push(new ButtonComponent(row).setButtonText(t('later')).onClick(() => this.next()));
  }

  private next(): void {
    this.position++;
    this.show();
  }
}
