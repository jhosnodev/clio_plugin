export type AnnotationType = 'highlight' | 'note' | 'bookmark';

export interface Annotation {
  readonly type: AnnotationType;
  readonly id: string;
  /** Cita literal del libro; vacía si no hay. */
  readonly quote: string;
  /** Texto del usuario: cuerpo de la nota, comentario del resaltado o etiqueta del marcador. */
  readonly body: string;
  readonly color: string | null;
  readonly general: boolean;
  readonly section: Section;
  readonly sortWithin: number;
  readonly createdAt: number;
  /** Objeto JSON completo tal como lo exportó Clio. */
  readonly raw: Readonly<Record<string, unknown>>;
}

export type Section =
  | { readonly kind: 'general' }
  | { readonly kind: 'chapter' | 'page'; readonly index: number }
  | { readonly kind: 'unplaced' };

export interface ClioExport {
  readonly bookId: string;
  readonly title: string;
  readonly annotations: readonly Annotation[];
  /** Bloques dañados o inválidos que se descartaron. */
  readonly damaged: number;
}
