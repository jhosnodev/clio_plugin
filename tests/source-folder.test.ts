import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FolderWatcher, scanFolder } from '../src/source-folder';

const exported = (bookId: string, title: string, exportedAt = '2026-01-01', version = 1): string =>
  `---\nclio: annotations\nversion: ${version}\nbookId: ${bookId}\nbookTitle: "${title}"\nexportedAt: ${exportedAt}\n---\n`;

let folder: string;
const write = (name: string, content: string): Promise<void> =>
  writeFile(join(folder, name), content);

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'clio-source-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('scanFolder', () => {
  it('lee los exports e ignora lo demás', async () => {
    await write('a.md', exported('b1', 'Uno'));
    await write('ajeno.md', '# Hola');
    await write('.a.md.tmp', exported('b2', 'Temporal'));
    await write('.oculto.md', exported('b3', 'Oculto'));
    await write('datos.txt', exported('b4', 'Texto'));
    await mkdir(join(folder, 'carpeta.md'));
    const scan = await scanFolder(folder);
    expect(scan.exports.map(({ file, data }) => [file, data.bookId])).toEqual([['a.md', 'b1']]);
    expect(scan.unsupported).toEqual([]);
  });

  it.each([
    ['a.md', 'b.md'],
    ['b.md', 'a.md'],
  ])('usa el export más reciente si hay dos del mismo libro (%s)', async (recent, old) => {
    await write(recent, exported('b1', 'Reciente', '2026-02-02T00:00:00.000Z'));
    await write(old, exported('b1', 'Viejo', '2026-01-01T00:00:00.000Z'));
    const { exports } = await scanFolder(folder);
    expect(exports.map(({ data }) => data.title)).toEqual(['Reciente']);
  });

  it('informa de las versiones no compatibles sin perder el resto', async () => {
    await write('a.md', exported('b1', 'Uno'));
    await write('b.md', exported('b2', 'Dos', '2026-01-01', 2));
    const scan = await scanFolder(folder);
    expect(scan.exports).toHaveLength(1);
    expect(scan.unsupported).toEqual([{ file: 'b.md', version: '2' }]);
  });

  it('falla si la carpeta no existe', async () => {
    await expect(scanFolder(join(folder, 'nada'))).rejects.toThrow('ENOENT');
  });
});

describe('FolderWatcher', () => {
  let onChange: ReturnType<typeof vi.fn<() => void>>;
  let watcher: FolderWatcher;
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    onChange = vi.fn<() => void>();
    watcher = new FolderWatcher(onChange);
  });
  afterEach(() => watcher.stop());

  it('agrupa varios cambios seguidos en un aviso', async () => {
    watcher.start(folder);
    await write('.a.tmp', 'x');
    await rename(join(folder, '.a.tmp'), join(folder, 'a.md'));
    await write('b.md', 'x');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), 3000);
    await wait(700);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('no avisa después de detenerse', async () => {
    watcher.start(folder);
    await write('a.md', 'x');
    await wait(50);
    watcher.stop();
    await wait(700);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('queda inactivo si la carpeta no existe y se puede reintentar', async () => {
    const later = join(folder, 'despues');
    watcher.start(later);
    expect(watcher.active).toBe(false);
    await mkdir(later);
    watcher.start(later);
    expect(watcher.active).toBe(true);
  });

  it('se reactiva si la carpeta se borra y se vuelve a crear', async () => {
    const gone = join(folder, 'sub');
    await mkdir(gone);
    watcher.start(gone);
    await rm(gone, { recursive: true });
    expect(watcher.active).toBe(false);
    await mkdir(gone);
    expect(watcher.active).toBe(false);
    watcher.start(gone);
    expect(watcher.active).toBe(true);
    await writeFile(join(gone, 'a.md'), 'x');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), 3000);
  });
});
