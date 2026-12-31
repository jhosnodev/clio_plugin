import type { App } from 'obsidian';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { toAnnotation } from '../src/core/parse-export';
import type { Importer, PendingReview } from '../src/importer';
import type ClioPlugin from '../src/main';
import { DEFAULT_SETTINGS } from '../src/settings';
import { ReviewModal } from '../src/ui/review-modal';
import { ClioSettingTab } from '../src/ui/settings-tab';
import { buttonsIn, Notice, Setting, type ButtonComponent, type Modal } from './obsidian-mock';

describe('ReviewModal', () => {
  const conflict = (id: string, mine: string) => ({
    id,
    mine,
    incoming: toAnnotation('note', { id, body: `Clio ${id}`, locator: {} })!,
  });
  const review = {
    bookId: 'b1',
    title: 'Alicia',
    file: { path: 'Clio/Alicia.md' },
    conflicts: [conflict('n1', '> > cita\n>\n> mía'), conflict('n2', '')],
    removedInClio: [{ id: 'n3', mine: '> vieja' }],
  } as unknown as PendingReview;

  const applyConflict = vi.fn<Importer['applyConflict']>();
  const applyRemoved = vi.fn<Importer['applyRemoved']>();
  let modal: Modal;
  const content = (): string => modal.contentEl.allText;
  const button = (label: string): ButtonComponent =>
    buttonsIn(modal.contentEl).find((item) => item.label === label)!;

  beforeEach(() => {
    Notice.shown = [];
    applyConflict.mockReset().mockResolvedValue(true);
    applyRemoved.mockReset().mockResolvedValue(true);
    const importer = { applyConflict, applyRemoved } as unknown as Importer;
    modal = new ReviewModal({} as App, importer, [review]) as unknown as Modal;
    modal.open();
  });

  it('muestra las dos versiones sin la marca del callout', () => {
    expect(modal.title).toBe('Editada en Obsidian y en Clio');
    expect(content()).toContain('Alicia · 1/3');
    expect(content()).toContain('> cita\n\nmía');
    expect(content()).toContain('Clio n1');
  });

  it.each([
    ['Mantener la mía', 'mine'],
    ['Usar la de Clio', 'clio'],
    ['Conservar ambas', 'both'],
  ])('%s aplica la decisión y pasa al siguiente', async (label, resolution) => {
    await button(label).click();
    expect(applyConflict).toHaveBeenCalledExactlyOnceWith(review, review.conflicts[0], resolution);
    expect(content()).toContain('Alicia · 2/3');
    expect(content()).toContain('(vacía)');
  });

  it('decidir después no aplica nada, y al terminar se cierra', async () => {
    for (let i = 0; i < 3; i++) await button('Decidir después').click();
    expect(applyConflict).not.toHaveBeenCalled();
    expect(applyRemoved).not.toHaveBeenCalled();
    expect(modal.isOpen).toBe(false);
  });

  it.each([
    ['Conservar en Obsidian', 'keep'],
    ['Quitar de la nota', 'remove'],
  ])('en una eliminada en Clio, %s', async (label, resolution) => {
    await button('Decidir después').click();
    await button('Decidir después').click();
    expect(modal.title).toBe('Eliminada en Clio');
    await button(label).click();
    expect(applyRemoved).toHaveBeenCalledExactlyOnceWith(
      review,
      review.removedInClio[0],
      resolution,
    );
  });

  it('avisa si la nota cambió o falló la escritura, y sigue', async () => {
    applyConflict.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('disco lleno'));
    await button('Usar la de Clio').click();
    await button('Usar la de Clio').click();
    expect(Notice.shown[0]).toContain('La nota cambió');
    expect(Notice.shown[1]).toBe('disco lleno');
    expect(content()).toContain('Alicia · 3/3');
  });

  it('bloquea los botones mientras escribe', async () => {
    let finish = (_applied: boolean): void => {};
    applyConflict.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const shown = buttonsIn(modal.contentEl);
    const click = shown[0]!.click();
    expect(shown.every((item) => item.disabled)).toBe(true);
    finish(true);
    await click;
  });
});

describe('ClioSettingTab', () => {
  const createPlugin = () => ({
    app: {},
    settings: { ...DEFAULT_SETTINGS, sourceFolder: '/antes' },
    saveSettings: vi.fn(async () => {}),
    setSourceFolder: vi.fn(async (_folder: string) => {}),
    restartWatcher: vi.fn(),
  });
  let plugin: ReturnType<typeof createPlugin>;
  const display = (): void => {
    Setting.all = [];
    new ClioSettingTab(plugin as unknown as ClioPlugin).display();
  };
  const setting = (name: string): Setting => Setting.all.find((item) => item.name === name)!;
  const SOURCE = 'Carpeta de exportación de Clio';

  beforeEach(() => {
    plugin = createPlugin();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('aplica la ruta escrita al terminar, no en cada tecla', async () => {
    display();
    const text = setting(SOURCE).text!;
    await text.change('/nue');
    await text.change('/nueva');
    expect(plugin.setSourceFolder).not.toHaveBeenCalled();
    text.inputEl.dispatch('change');
    expect(plugin.setSourceFolder).toHaveBeenCalledExactlyOnceWith('/nueva');
  });

  it('guarda el resto de ajustes', async () => {
    display();
    await setting('Carpeta de destino').text!.change(' Libros ');
    await setting('Incluir marcadores').toggle!.change(false);
    await setting('Importar automáticamente').toggle!.change(false);
    expect(plugin.settings).toMatchObject({
      targetFolder: 'Libros',
      includeBookmarks: false,
      autoImport: false,
    });
    expect(plugin.saveSettings).toHaveBeenCalledTimes(3);
    expect(plugin.restartWatcher).toHaveBeenCalledOnce();
  });

  it('usa el selector del sistema si está disponible', async () => {
    const showOpenDialog = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/elegida'] });
    vi.stubGlobal('window', { require: () => ({ remote: { dialog: { showOpenDialog } } }) });
    display();
    await setting(SOURCE).button!.click();
    expect(plugin.setSourceFolder).not.toHaveBeenCalled();
    await setting(SOURCE).button!.click();
    expect(plugin.setSourceFolder).toHaveBeenCalledExactlyOnceWith('/elegida');
    expect(setting(SOURCE).text!.value).toBe('/elegida');
  });

  it('sin selector del sistema se puede escribir la ruta', () => {
    vi.stubGlobal('window', {});
    display();
    expect(setting(SOURCE).button).toBeNull();
    expect(setting(SOURCE).text).not.toBeNull();
  });
});
