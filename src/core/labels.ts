import type { NoteLabels } from './book-note';

export const NOTE_LABELS: Record<'es' | 'en', NoteLabels> = {
  es: {
    highlight: 'Resaltado',
    note: 'Nota',
    bookmark: 'Marcador',
    openInClio: 'abrir en Clio',
    general: 'Notas generales',
    unplaced: 'Sin ubicación',
    chapter: (number) => `Capítulo ${number}`,
    page: (number) => `Página ${number}`,
    fromClio: 'Versión de Clio:',
  },
  en: {
    highlight: 'Highlight',
    note: 'Note',
    bookmark: 'Bookmark',
    openInClio: 'open in Clio',
    general: 'General notes',
    unplaced: 'No location',
    chapter: (number) => `Chapter ${number}`,
    page: (number) => `Page ${number}`,
    fromClio: 'Clio version:',
  },
};
