/** Lo mínimo de la API de Obsidian que usa el importador, sobre un vault en memoria. */
export class TFile {
  extension = 'md';
  constructor(public path: string) {}
}

export const getLanguage = (): string => 'es';

export const normalizePath = (path: string): string =>
  path.replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/';

export function parseYaml(yaml: string): Record<string, unknown> {
  const entries = yaml.split('\n').map((line): [string, unknown] => {
    const colon = line.indexOf(':');
    if (colon === -1) throw new Error('YAML inválido');
    const raw = line.slice(colon + 1).trim();
    const literal = raw.startsWith('"') || /^\d+$/.test(raw);
    return [line.slice(0, colon).trim(), literal ? JSON.parse(raw) : raw];
  });
  return Object.fromEntries(entries);
}

export class FakeApp {
  readonly files = new Map<TFile, string>();
  readonly folders = new Set<string>();
  /** Notas que Obsidian todavía no ha indexado. */
  readonly unindexed = new Set<TFile>();
  writes = 0;
  /** Simula una edición del usuario justo antes de escribir. */
  beforeProcess: ((file: TFile) => void) | null = null;

  add(path: string, content: string): TFile {
    const file = new TFile(path);
    this.files.set(file, content);
    return file;
  }

  paths(): string[] {
    return [...this.files.keys()].map((file) => file.path).sort();
  }

  readonly metadataCache = {
    getFileCache: (file: TFile) => {
      if (this.unindexed.has(file)) return null;
      const yaml = /^---\n([\s\S]*?)\n---/.exec(this.files.get(file) ?? '')?.[1];
      return yaml === undefined ? {} : { frontmatter: parseYaml(yaml) };
    },
  };

  readonly vault = {
    getMarkdownFiles: () => [...this.files.keys()],
    getAbstractFileByPath: (path: string) => (this.folders.has(path) ? { path } : null),
    createFolder: async (path: string) => void this.folders.add(path),
    read: async (file: TFile) => this.files.get(file) ?? '',
    cachedRead: async (file: TFile) => this.files.get(file) ?? '',
    create: async (path: string, text: string) => {
      this.writes++;
      return this.add(path, text);
    },
    process: async (file: TFile, change: (text: string) => string) => {
      this.beforeProcess?.(file);
      const text = change(this.files.get(file) ?? '');
      this.files.set(file, text);
      this.writes++;
      return text;
    },
    adapter: { exists: async (path: string) => this.paths().includes(path) },
  };
}
