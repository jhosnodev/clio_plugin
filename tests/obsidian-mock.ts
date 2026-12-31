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

  activeFile: TFile | null = null;
  readonly openedLinks: string[] = [];
  readonly workspace = {
    onLayoutReady: (callback: () => void): void => callback(),
    getActiveFile: (): TFile | null => this.activeFile,
    openLinkText: async (link: string): Promise<void> => void this.openedLinks.push(link),
  };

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

/* ---------- Interfaz ---------- */

/** Elemento con los métodos que Obsidian añade a HTMLElement. */
export class FakeEl {
  children: FakeEl[] = [];
  text = '';
  private readonly listeners = new Map<string, () => void>();
  constructor(readonly tag = 'div') {}
  createEl(tag: string, options: { text?: string } = {}): FakeEl {
    const child = new FakeEl(tag);
    child.text = options.text ?? '';
    this.children.push(child);
    return child;
  }
  createDiv(): FakeEl {
    return this.createEl('div');
  }
  setText(text: string): void {
    this.text = text;
  }
  addClass(): void {}
  empty(): void {
    this.children = [];
    this.text = '';
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }
  dispatch(type: string): void {
    this.listeners.get(type)?.();
  }
  get allText(): string {
    return [this.text, ...this.children.map((child) => child.allText)].filter(Boolean).join('\n');
  }
}

export class Notice {
  static shown: string[] = [];
  constructor(message: string) {
    Notice.shown.push(message);
  }
}

export class Component {
  loaded = false;
  load(): void {
    this.loaded = true;
  }
  unload(): void {
    this.loaded = false;
  }
}

export const MarkdownRenderer = {
  render: async (_app: unknown, markdown: string, el: FakeEl): Promise<void> => {
    el.setText(markdown);
  },
};

export class ButtonComponent {
  label = '';
  disabled = false;
  private handler: () => unknown = () => {};
  constructor(container: FakeEl) {
    Object.assign(container.createEl('button'), { component: this });
  }
  setButtonText(label: string): this {
    this.label = label;
    return this;
  }
  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    return this;
  }
  onClick(handler: () => unknown): this {
    this.handler = handler;
    return this;
  }
  async click(): Promise<void> {
    await this.handler();
  }
}

export function buttonsIn(el: FakeEl): ButtonComponent[] {
  const own = (el as FakeEl & { component?: ButtonComponent }).component;
  return [...(own ? [own] : []), ...el.children.flatMap(buttonsIn)];
}

export class Modal {
  static opened: Modal[] = [];
  readonly contentEl = new FakeEl();
  readonly modalEl = new FakeEl();
  title = '';
  isOpen = false;
  constructor(readonly app: unknown) {}
  setTitle(title: string): void {
    this.title = title;
  }
  onOpen(): void {}
  onClose(): void {}
  open(): void {
    this.isOpen = true;
    Modal.opened.push(this);
    this.onOpen();
  }
  close(): void {
    this.isOpen = false;
    this.onClose();
  }
}

class ValueControl<T> {
  value!: T;
  readonly inputEl = new FakeEl('input');
  private handler: (value: T) => unknown = () => {};
  setValue(value: T): this {
    this.value = value;
    return this;
  }
  getValue(): T {
    return this.value;
  }
  onChange(handler: (value: T) => unknown): this {
    this.handler = handler;
    return this;
  }
  /** El usuario cambia el valor. */
  async change(value: T): Promise<void> {
    this.value = value;
    await this.handler(value);
  }
}

export class Setting {
  static all: Setting[] = [];
  name = '';
  text: ValueControl<string> | null = null;
  toggle: ValueControl<boolean> | null = null;
  button: ButtonComponent | null = null;
  constructor(private readonly container: FakeEl) {
    Setting.all.push(this);
  }
  setName(name: string): this {
    this.name = name;
    return this;
  }
  setDesc(): this {
    return this;
  }
  addText(build: (control: ValueControl<string>) => unknown): this {
    build((this.text = new ValueControl<string>()));
    return this;
  }
  addToggle(build: (control: ValueControl<boolean>) => unknown): this {
    build((this.toggle = new ValueControl<boolean>()));
    return this;
  }
  addButton(build: (control: ButtonComponent) => unknown): this {
    build((this.button = new ButtonComponent(this.container)));
    return this;
  }
}

export class PluginSettingTab {
  readonly containerEl = new FakeEl();
  constructor(
    readonly app: unknown,
    _plugin: unknown,
  ) {}
}

export class Plugin {
  readonly commands = new Map<string, () => void>();
  readonly protocols = new Map<string, (params: Record<string, string>) => void>();
  readonly domEvents = new Map<string, () => void>();
  stored: unknown = null;
  constructor(readonly app: FakeApp) {}
  loadData = async (): Promise<unknown> => this.stored;
  saveData = async (data: unknown): Promise<void> => {
    this.stored = structuredClone(data);
  };
  addSettingTab(): void {}
  addCommand(command: { id: string; callback: () => void }): void {
    this.commands.set(command.id, command.callback);
  }
  registerObsidianProtocolHandler(
    action: string,
    handler: (params: Record<string, string>) => void,
  ): void {
    this.protocols.set(action, handler);
  }
  registerDomEvent(_target: unknown, type: string, handler: () => void): void {
    this.domEvents.set(type, handler);
  }
}
