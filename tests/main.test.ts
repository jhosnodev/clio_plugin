import type { App, PluginManifest } from 'obsidian';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ClioPlugin from '../src/main';
import { buttonsIn, FakeApp, Modal, Notice, Plugin, TFile } from './obsidian-mock';

vi.stubGlobal('window', {});

interface TestNote {
  readonly id: string;
  readonly body: string;
}

const exported = (bookId: string, notes: readonly TestNote[], version = 1): string =>
  [
    `---\nclio: annotations\nversion: ${version}\nbookId: ${bookId}\nbookTitle: "Libro ${bookId}"\n---`,
    ...notes.map(
      (note) =>
        `<!-- clio:note ${JSON.stringify({ ...note, locator: { format: 'epub', positionOrder: 0 } })} -->`,
    ),
  ].join('\n');

describe('ClioPlugin', () => {
  let root: string;
  let folder: string;
  let app: FakeApp;
  let plugin: ClioPlugin;
  let mock: Plugin;

  const save = (bookId: string, ...notes: TestNote[]): Promise<void> =>
    writeFile(join(folder, `${bookId}.md`), exported(bookId, notes));
  const start = async (settings: object = {}): Promise<void> => {
    mock.stored = { sourceFolder: folder, autoImport: false, ...settings };
    await plugin.onload();
  };
  /** Espera a que termine la cola de importaciones. */
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await (plugin as unknown as { queue: Promise<unknown> }).queue;
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const run = async (command: string): Promise<void> => {
    mock.commands.get(command)!();
    await settle();
  };
  const follow = async (params: Record<string, string>): Promise<void> => {
    mock.protocols.get('clio')!(params);
    await settle();
  };
  const noteOf = (bookId: string): TFile =>
    [...app.files.keys()].find((file) => file.path === `Clio/Libro ${bookId}.md`)!;
  const edit = (file: TFile, from: string | RegExp, to: string): void =>
    void app.files.set(file, app.files.get(file)!.replace(from, to));
  const notices = (): string[] => Notice.shown.splice(0);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'clio-main-'));
    folder = join(root, 'export');
    await mkdir(folder);
    app = new FakeApp();
    plugin = new ClioPlugin(app as unknown as App, {} as PluginManifest);
    mock = plugin as unknown as Plugin;
    Notice.shown = [];
    Modal.opened = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    plugin.onunload();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  describe('importación', () => {
    it('importa al abrir Obsidian si es automática', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await start({ autoImport: true });
      await settle();
      expect(app.paths()).toEqual(['Clio/Libro b1.md']);
      expect(notices()).toEqual(['Clio: 1 nuevas, 0 actualizadas.']);
    });

    it('en modo manual espera al comando', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await start();
      await settle();
      expect(app.paths()).toEqual([]);
      await run('import');
      await run('import');
      expect(notices()).toEqual(['Clio: 1 nuevas, 0 actualizadas.', 'Clio: todo está al día.']);
    });

    it('importa cuando Clio cambia la carpeta', async () => {
      await start({ autoImport: true });
      await settle();
      await save('b1', { id: 'n1', body: 'Hola' });
      await vi.waitFor(() => expect(app.paths()).toEqual(['Clio/Libro b1.md']), 3000);
    });

    it('se recupera al volver a la ventana si la carpeta se recreó', async () => {
      await start({ autoImport: true });
      await settle();
      await rm(folder, { recursive: true });
      await mkdir(folder);
      await save('b1', { id: 'n1', body: 'Hola' });
      mock.domEvents.get('focus')!();
      await settle();
      expect(app.paths()).toEqual(['Clio/Libro b1.md']);
    });

    it('dos importaciones a la vez no crean la nota dos veces', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await start();
      mock.commands.get('import')!();
      await run('import');
      expect(app.paths()).toEqual(['Clio/Libro b1.md']);
    });

    it('un libro con problemas no impide importar los demás', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await save('b2', { id: 'n2', body: 'Hola' });
      app.add('a.md', '---\nclio-book-id: b1\n---\n');
      app.add('b.md', '---\nclio-book-id: b1\n---\n');
      await start();
      await run('import');
      expect(app.paths()).toEqual(['Clio/Libro b2.md', 'a.md', 'b.md']);
      expect(notices()[0]).toMatch(/mismo clio-book-id \(Libro b1\).*a\.md, b\.md/);
    });

    it('avisa de versiones no compatibles y de anotaciones dañadas', async () => {
      await writeFile(join(folder, 'v2.md'), exported('b2', [], 2));
      await writeFile(join(folder, 'mal.md'), `${exported('b1', [])}\n<!-- clio:note {mal} -->`);
      await start();
      await run('import');
      expect(notices().slice(0, 2)).toEqual([
        'Clio: v2.md usa una versión de formato no compatible (2).',
        'Clio: 1 anotaciones dañadas en mal.md; se han omitido.',
      ]);
    });
  });

  describe('carpeta', () => {
    it('sin configurar solo avisa si el usuario importa', async () => {
      await start({ sourceFolder: '', autoImport: true });
      await settle();
      expect(notices()).toEqual([]);
      await run('import');
      expect(notices()[0]).toContain('Elige la carpeta');
    });

    it('si no se puede leer avisa una vez en automático y siempre en manual', async () => {
      await rm(folder, { recursive: true });
      await start({ autoImport: true });
      await settle();
      expect(notices()).toHaveLength(1);
      await follow({ book: 'b1' });
      expect(notices().filter((text) => text.includes('No se puede leer'))).toEqual([]);
      await run('import');
      expect(notices()[0]).toContain('No se puede leer');
    });

    it('al elegirla la guarda, importa y dice si no sirve', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await start({ sourceFolder: '', autoImport: true });
      await plugin.setSourceFolder(` ${folder} `);
      expect(mock.stored).toMatchObject({ sourceFolder: folder });
      expect(app.paths()).toEqual(['Clio/Libro b1.md']);
      notices();
      await plugin.setSourceFolder(join(root, 'nada'));
      expect(notices()[0]).toContain('No se puede leer');
    });
  });

  describe('cambios pendientes', () => {
    beforeEach(async () => {
      await save('b1', { id: 'n1', body: 'Hola' }, { id: 'n2', body: 'Adiós' });
      await start();
      await run('import');
      edit(noteOf('b1'), '> Hola', '> Mía');
      await save('b1', { id: 'n1', body: 'Nuevo' });
      notices();
    });

    it('avisa una sola vez de los mismos cambios al importar solo', async () => {
      const pending = (): string[] => notices().filter((text) => text.includes('2 cambios'));
      await follow({ book: 'b1' });
      expect(pending()).toHaveLength(1);
      await follow({ book: 'b1' });
      expect(pending()).toHaveLength(0);
      await run('import');
      expect(pending()).toHaveLength(1);
    });

    it('la revisión aplica las decisiones y después no queda nada', async () => {
      await run('review');
      const modal = Modal.opened[0]!;
      const click = (label: string): Promise<void> =>
        buttonsIn(modal.contentEl)
          .find((button) => button.label === label)!
          .click();
      await click('Usar la de Clio');
      await click('Quitar de la nota');
      expect(modal.isOpen).toBe(false);
      const text = app.files.get(noteOf('b1'))!;
      expect(text).toContain('> Nuevo');
      expect(text).not.toContain('Adiós');
      notices();
      await run('review');
      expect(Modal.opened).toHaveLength(1);
      expect(notices()).toEqual(['Clio: no hay conflictos pendientes.']);
    });
  });

  describe('restaurar', () => {
    it('recupera lo borrado de la nota abierta, sin tocar otros libros', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await save('b2', { id: 'n2', body: 'Hola' });
      await start();
      await run('import');
      for (const id of ['b1', 'b2']) edit(noteOf(id), /> \[!note\][\s\S]*?\^clio-n\d\n/, '');
      await run('import');
      expect(app.files.get(noteOf('b1'))).not.toContain('^clio-n1');
      app.activeFile = noteOf('b1');
      await run('restore-deleted');
      expect(app.files.get(noteOf('b1'))).toContain('^clio-n1');
      expect(app.files.get(noteOf('b2'))).not.toContain('^clio-n2');
    });

    it('avisa si la nota abierta no es de Clio o no hay ninguna', async () => {
      await start();
      await run('restore-deleted');
      app.activeFile = app.add('otra.md', '# Hola');
      await run('restore-deleted');
      expect(notices()).toEqual(Array(2).fill('Esta nota no es de un libro de Clio.'));
    });
  });

  describe('obsidian://clio', () => {
    it('importa el libro si hace falta y abre el bloque', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await save('b2', { id: 'n2', body: 'Hola' });
      await start();
      await follow({ book: 'b1', annotation: 'n1' });
      expect(app.openedLinks).toEqual(['Clio/Libro b1.md#^clio-n1']);
      expect(app.paths()).toEqual(['Clio/Libro b1.md']);
    });

    it('abre la nota aunque falte la anotación', async () => {
      await save('b1', { id: 'n1', body: 'Hola' });
      await start();
      await follow({ book: 'b1', annotation: 'nada' });
      expect(app.openedLinks).toEqual(['Clio/Libro b1.md']);
      expect(notices()).toContain('Clio: la anotación no está en la nota del libro.');
    });

    it('avisa si no encuentra el libro e ignora enlaces sin libro', async () => {
      await start();
      await follow({ annotation: 'n1' });
      expect(notices()).toEqual([]);
      await follow({ book: 'zzz' });
      expect(app.openedLinks).toEqual([]);
      expect(notices()[0]).toContain('no está en el vault');
    });
  });
});
