/** Codifica también los paréntesis, que romperían un enlace Markdown. */
function encode(value: string): string {
  return encodeURIComponent(value).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

export function clioUrl(bookId: string, annotationId: string): string {
  return `clio://open?book=${encode(bookId)}&annotation=${encode(annotationId)}`;
}

function shortHash(value: string): string {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) hash = ((hash * 33) ^ value.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/**
 * ID de bloque de una anotación. Obsidian solo admite letras, números y guiones;
 * si hay que sustituir algo se añade un hash para que dos IDs no coincidan.
 */
export function blockAnchor(annotationId: string): string {
  const safe = annotationId.replace(/[^A-Za-z0-9-]/g, '-');
  return safe === annotationId ? `clio-${safe}` : `clio-${safe}-${shortHash(annotationId)}`;
}
