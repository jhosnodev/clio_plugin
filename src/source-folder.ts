import { statSync, watch, type FSWatcher } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parseClioExport } from './core/parse-export';
import type { ClioExport } from './core/types';

const DEBOUNCE_MS = 500;

export interface SourceFile {
  readonly file: string;
  readonly data: ClioExport;
}

export interface SourceScan {
  readonly exports: readonly SourceFile[];
  readonly unsupported: ReadonlyArray<{ readonly file: string; readonly version: string }>;
}

/** Lee los exports de Clio de una carpeta; los archivos ajenos se ignoran. */
export async function scanFolder(folder: string): Promise<SourceScan> {
  const entries = await readdir(folder, { withFileTypes: true });
  const newest = new Map<string, SourceFile & { readonly exportedAt: string }>();
  const unsupported: Array<{ file: string; version: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.') || !entry.name.endsWith('.md')) continue;
    let content: string;
    try {
      content = await readFile(join(folder, entry.name), 'utf8');
    } catch (error) {
      // Clio pudo renombrarlo entre la lista y la lectura; llegará otro aviso de cambio.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const result = parseClioExport(content);
    if (result.status === 'unsupported') {
      unsupported.push({ file: entry.name, version: result.version });
    } else if (result.status === 'ok') {
      // Dos exports del mismo libro (p. ej. uno manual): vale el más reciente.
      const exportedAt = /^exportedAt: (.*)$/m.exec(content)?.[1] ?? '';
      const known = newest.get(result.data.bookId);
      if (!known || known.exportedAt < exportedAt) {
        newest.set(result.data.bookId, { file: entry.name, data: result.data, exportedAt });
      }
    }
  }
  return { exports: [...newest.values()], unsupported };
}

/** Identidad de una carpeta: cambia si se borra y se vuelve a crear en la misma ruta. */
function folderIdentity(folder: string): string | null {
  try {
    const { dev, ino, birthtimeMs } = statSync(folder);
    return `${dev}:${ino}:${birthtimeMs}`;
  } catch {
    return null;
  }
}

/** Avisa, con debounce, cuando cambia algo en la carpeta. */
export class FolderWatcher {
  private watcher: FSWatcher | null = null;
  private folder = '';
  private identity: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onChange: () => void) {}

  start(folder: string): void {
    this.stop();
    this.folder = folder;
    this.identity = folderIdentity(folder);
    try {
      this.watcher = watch(folder, { persistent: false }, () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(this.onChange, DEBOUNCE_MS);
      });
      this.watcher.on('error', () => this.stop());
    } catch {
      // La carpeta no existe todavía: se reintenta al volver a la ventana.
      this.stop();
    }
  }

  /** El sistema no siempre avisa de que la carpeta vigilada ya no es la misma. */
  get active(): boolean {
    return (
      this.watcher !== null &&
      this.identity !== null &&
      folderIdentity(this.folder) === this.identity
    );
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
  }
}
