import type { App, TFile } from 'obsidian';
import { beforeEach, describe, expect, it } from 'vitest';

import { toAnnotation } from '../src/core/parse-export';
import type { ClioExport } from '../src/core/types';
import { DuplicatedNoteError, Importer, type PendingReview } from '../src/importer';
import { DEFAULT_SETTINGS, type ClioSettings } from '../src/settings';
import { FakeApp } from './obsidian-mock';

const book = (body: string, patch: Partial<ClioExport> = {}): ClioExport => ({
  bookId: 'b1',
  title: 'Alicia',
  damaged: 0,
  annotations: [
    toAnnotation('note', { id: 'n1', body, locator: { format: 'epub', positionOrder: 0 } })!,
  ],
  ...patch,
});

describe('Importer', () => {
  let app: FakeApp;
  let settings: ClioSettings;
  let importer: Importer;
  const text = (file: TFile): string => app.files.get(file as never)!;

  beforeEach(() => {
    app = new FakeApp();
    settings = { ...DEFAULT_SETTINGS };
    importer = new Importer(app as unknown as App, () => settings);
  });

  it('crea la nota en la carpeta de destino', async () => {
    const imported = await importer.importBook(book('Hola'));
    expect(app.paths()).toEqual(['Clio/Alicia.md']);
    expect(app.folders).toEqual(new Set(['Clio']));
    expect(text(imported!.file)).toContain('> Hola');
  });

  it('admite la raíz del vault y títulos no válidos como nombre de archivo', async () => {
    settings.targetFolder = '';
    await importer.importBook(book('Hola', { title: '../¿Qué: #1 [a|b]?/' }));
    expect(app.paths()).toEqual(['¿Qué 1 a b.md']);
  });

  it('no pisa un archivo ajeno con el mismo nombre', async () => {
    const own = app.add('Clio/Alicia.md', '# Mía');
    await importer.importBook(book('Hola'));
    expect(app.files.get(own)).toBe('# Mía');
    expect(app.paths()).toEqual(['Clio/Alicia 2.md', 'Clio/Alicia.md']);
  });

  it('no crea notas para libros sin nada que mostrar', async () => {
    settings.includeBookmarks = false;
    const bookmark = toAnnotation('bookmark', { id: 'm1', label: 'x', locator: {} })!;
    expect(await importer.importBook(book('', { annotations: [] }))).toBeNull();
    expect(await importer.importBook(book('', { annotations: [bookmark] }))).toBeNull();
    expect(app.paths()).toEqual([]);
  });

  it('actualiza la nota aunque se haya movido, sin escribir si no hay cambios', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    file.path = 'Otra/Renombrada.md';
    await importer.importBook(book('Hola'));
    expect(app.writes).toBe(1);
    await importer.importBook(book('Nuevo'));
    expect(app.paths()).toEqual(['Otra/Renombrada.md']);
    expect(text(file)).toContain('> Nuevo');
  });

  it('reconoce una nota que Obsidian aún no ha indexado', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    app.unindexed.add(file as never);
    app.unindexed.add(app.add('rota.md', '---\nclio-book-id\n---\n'));
    await importer.importBook(book('Nuevo'));
    expect(app.paths()).toEqual(['Clio/Alicia.md', 'rota.md']);
  });

  it('reconoce un ID que YAML interpreta como número', async () => {
    const file = app.add('n.md', '---\nclio-book-id: 123\n---\n');
    expect(await importer.findNote('123')).toBe(file);
  });

  it('no escribe si dos notas tienen el mismo libro', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    app.add('copia.md', text(file));
    app.writes = 0;
    const error = await importer.importBook(book('Nuevo')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DuplicatedNoteError);
    expect((error as DuplicatedNoteError).paths).toEqual(['Clio/Alicia.md', 'copia.md']);
    expect(app.writes).toBe(0);
  });

  it('respeta una edición hecha entre la lectura y la escritura', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    app.beforeProcess = (target) =>
      app.files.set(target, app.files.get(target)!.replace('> Hola', '> Recién escrito'));
    const imported = await importer.importBook(book('Nuevo'));
    expect(text(file)).toContain('> Recién escrito');
    expect(text(file)).not.toContain('> Nuevo');
    expect(imported!.result.conflicts).toHaveLength(1);
  });

  it('restaura las anotaciones borradas solo si se pide', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    app.files.set(file as never, text(file).replace(/> \[!note\][\s\S]*\^clio-n1\n/, ''));
    await importer.importBook(book('Hola'));
    expect(text(file)).not.toContain('^clio-n1');
    await importer.importBook(book('Hola'), true);
    expect(text(file)).toContain('^clio-n1');
  });

  it('aplica una decisión, y no toca la nota si cambió mientras tanto', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    const edit = (from: string, to: string): void =>
      void app.files.set(file as never, text(file).replace(from, to));
    edit('> Hola', '> Mía');
    const { result } = (await importer.importBook(book('Nuevo')))!;
    const review: PendingReview = { bookId: 'b1', title: 'Alicia', file, ...result };
    const conflict = result.conflicts[0]!;

    edit('> Mía', '> Mía otra vez');
    const before = text(file);
    expect(await importer.applyConflict(review, conflict, 'clio')).toBe(false);
    expect(text(file)).toBe(before);

    edit('> Mía otra vez', '> Mía');
    expect(await importer.applyConflict(review, conflict, 'clio')).toBe(true);
    expect(text(file)).toContain('> Nuevo');
  });

  it('quita una anotación eliminada en Clio solo al confirmarlo', async () => {
    const { file } = (await importer.importBook(book('Hola')))!;
    const { result } = (await importer.importBook(book('', { annotations: [] })))!;
    expect(text(file)).toContain('^clio-n1');
    const review: PendingReview = { bookId: 'b1', title: 'Alicia', file, ...result };
    expect(await importer.applyRemoved(review, result.removedInClio[0]!, 'remove')).toBe(true);
    expect(text(file)).not.toContain('clio-n1');
  });
});
