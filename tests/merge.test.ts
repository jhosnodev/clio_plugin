import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { findBlock, renderEmptyNote } from '../src/core/book-note';
import { NOTE_LABELS } from '../src/core/labels';
import { blockAnchor, clioUrl } from '../src/core/links';
import { mergeExport, resolveConflict, resolveRemoved, type MergeOptions } from '../src/core/merge';
import { parseClioExport, toAnnotation } from '../src/core/parse-export';
import type { ClioExport } from '../src/core/types';

const fixture = readFileSync(
  new URL('../documentations/example/alice-anotaciones.md', import.meta.url),
  'utf8',
);
const options: MergeOptions = {
  labels: NOTE_LABELS.es,
  knownLabels: Object.values(NOTE_LABELS),
  includeBookmarks: true,
};

function parse(md: string): ClioExport {
  const result = parseClioExport(md);
  if (result.status !== 'ok') throw new Error(result.status);
  return result.data;
}

const alice = parse(fixture);
const imported = mergeExport(renderEmptyNote(alice.bookId, alice.title), alice, options).text;

function change(source: ClioExport, id: string, patch: Record<string, unknown>): ClioExport {
  return {
    ...source,
    annotations: source.annotations.map((item) =>
      item.id === id ? toAnnotation(item.type, { ...item.raw, ...patch })! : item,
    ),
  };
}
const without = (source: ClioExport, ...ids: string[]): ClioExport => ({
  ...source,
  annotations: source.annotations.filter((item) => !ids.includes(item.id)),
});
const count = (text: string, part: string): number => text.split(part).length - 1;
const NOTE = 'alice-nota-04';
const BODY = 'La pregunta central del libro. Vuelve con la Oruga en el capítulo V.';
const edited = imported.replace(`> ${BODY}`, '> Mi versión');

describe('parseClioExport', () => {
  it('lee el export de ejemplo en orden de lectura', () => {
    expect(alice).toMatchObject({ bookId: 'alice-ejemplo', damaged: 0 });
    expect(alice.annotations).toHaveLength(20);
    expect(alice.annotations.map((a) => a.id)).toEqual(
      [...fixture.matchAll(/<!-- clio:\w+ \{"id":"([^"]+)"/g)].map((m) => m[1]),
    );
  });
  it('acepta BOM y CRLF', () => {
    expect(parse(`\uFEFF${fixture.replace(/\n/g, '\r\n')}`).annotations).toHaveLength(20);
  });
  it('rechaza archivos ajenos y otras versiones', () => {
    expect(parseClioExport('# Hola').status).toBe('not-clio');
    expect(parseClioExport(fixture.replace('version: 1', 'version: 2')).status).toBe('unsupported');
  });
  it('cuenta los bloques dañados y conserva el resto', () => {
    const damaged = parse(fixture.replace('{"id":"alice-nota-01"', '{"id":'));
    expect(damaged.damaged).toBe(1);
    expect(damaged.annotations).toHaveLength(19);
  });
});

describe('primera importación', () => {
  it('crea un bloque enlazable por anotación', () => {
    for (const { id } of alice.annotations) {
      expect(count(imported, `\n^${blockAnchor(id)}\n`)).toBe(1);
      expect(imported).toContain(clioUrl(alice.bookId, id));
    }
    expect(count(imported, '\n## ')).toBe(count(fixture, '\n## '));
    expect(imported.indexOf('## Notas generales')).toBeLessThan(imported.indexOf('## Capítulo 3'));
  });
  it('respeta el ajuste de marcadores y no los da por eliminados', () => {
    const noBookmarks = { ...options, includeBookmarks: false };
    const text = mergeExport(renderEmptyNote('b', 'B'), alice, noBookmarks).text;
    expect(text).not.toContain('alice-marcador-01');
    expect(mergeExport(imported, alice, noBookmarks).removedInClio).toEqual([]);
  });
});

describe('reimportación', () => {
  it('sin cambios devuelve el mismo texto', () => {
    expect(mergeExport(imported, alice, options).text).toBe(imported);
    expect(mergeExport(edited, alice, options).text).toBe(edited);
    const crlf = imported.replace(/\n/g, '\r\n');
    expect(mergeExport(crlf, alice, options).text).toBe(crlf);
  });
  it('actualiza solo el bloque cambiado en Clio', () => {
    const result = mergeExport(imported, change(alice, NOTE, { body: 'Nuevo' }), options);
    expect(result).toMatchObject({ updated: 1, added: 0, conflicts: [] });
    expect(result.text).toBe(
      imported.replace(`> ${BODY}`, '> Nuevo').replace(`"body":"${BODY}"`, '"body":"Nuevo"'),
    );
  });
  it('conserva la edición si en Clio solo cambia la metadata', () => {
    const result = mergeExport(edited, change(alice, NOTE, { updatedAt: 1 }), options);
    expect(result.conflicts).toEqual([]);
    expect(result.text).toContain('> Mi versión');
  });
  it('no recrea lo borrado, salvo al restaurar', () => {
    const lines = imported.split('\n');
    const block = findBlock(lines, NOTE)!;
    lines.splice(block.start, block.anchorLine - block.start + 1);
    const result = mergeExport(lines.join('\n'), alice, options);
    expect(result.added).toBe(0);
    expect(result.text).not.toContain(`^clio-${NOTE}`);
    expect(mergeExport(result.text, alice, options).text).toBe(result.text);
    const restored = mergeExport(result.text, alice, { ...options, restoreDeleted: true });
    expect(restored.added).toBe(1);
    expect(count(restored.text, `^clio-${NOTE}`)).toBe(1);
  });
  it('inserta cada anotación nueva en su sitio', () => {
    for (const { id } of alice.annotations) {
      const partial = mergeExport(renderEmptyNote(alice.bookId, alice.title), without(alice, id), options);
      const result = mergeExport(partial.text, alice, options);
      expect(result.added).toBe(1);
      const visible = (text: string): string => text.slice(0, text.indexOf('<!-- clio:index'));
      expect(visible(result.text)).toBe(visible(imported));
    }
  });
  it('mantiene intacto el texto propio, también tras los datos', () => {
    const own = `${imported.replace('^clio-alice-nota-02\n', '^clio-alice-nota-02\n\nIdea mía [[Identidad]]\n')}\nAl final\n`;
    const result = mergeExport(own, change(alice, NOTE, { body: 'Nuevo' }), options);
    expect(result.text).toBe(
      own.replace(`> ${BODY}`, '> Nuevo').replace(`"body":"${BODY}"`, '"body":"Nuevo"'),
    );
  });
  it('deja el texto propio junto a la anotación que comenta', () => {
    const partial = mergeExport(
      renderEmptyNote(alice.bookId, alice.title),
      without(alice, 'alice-marcador-01', 'alice-nota-03'),
      options,
    ).text.replace('^clio-alice-nota-02\n', '^clio-alice-nota-02\n\nIdea mía\n');
    const text = mergeExport(partial, alice, options).text;
    expect(text).toMatch(/nota-02\n\nIdea mía\n\n## Capítulo 3\n/);
  });
});

describe('conflictos', () => {
  const newer = change(alice, NOTE, { body: 'Desde Clio' });
  const result = mergeExport(edited, newer, options);
  const conflict = result.conflicts[0]!;
  const resolve = (how: 'mine' | 'clio' | 'both'): string =>
    resolveConflict(result.text, alice.bookId, conflict, how, NOTE_LABELS.es)!;

  it('detecta la edición en ambos lados sin sobrescribir', () => {
    expect(result.conflicts.map((c) => c.id)).toEqual([NOTE]);
    expect(result.text).toBe(edited);
  });
  it.each([
    ['mine', ['> Mi versión'], ['> Desde Clio']],
    ['clio', ['> Desde Clio'], ['> Mi versión']],
    ['both', ['> Mi versión', '> Desde Clio'], []],
  ] as const)('%s se aplica y no vuelve a preguntar', (how, present, absent) => {
    const text = resolve(how);
    for (const part of present) expect(text).toContain(part);
    for (const part of absent) expect(text).not.toContain(part);
    const again = mergeExport(text, newer, options);
    expect(again.conflicts).toEqual([]);
    expect(again.text).toBe(text);
  });
  it('vuelve a avisar si Clio cambia otra vez', () => {
    const again = mergeExport(resolve('mine'), change(alice, NOTE, { body: 'Otra' }), options);
    expect(again.conflicts).toHaveLength(1);
  });
  it('no aplica una decisión sobre un texto que ya cambió', () => {
    const moved = edited.replace('Mi versión', 'Otra cosa');
    expect(resolveConflict(moved, alice.bookId, conflict, 'clio', NOTE_LABELS.es)).toBeNull();
  });
  it('trata como conflicto un bloque editado cuyos datos se perdieron', () => {
    const lost = edited.replace(/<!-- clio:note \{"id":"alice-nota-04".*-->\n/, '');
    expect(mergeExport(lost, alice, options).conflicts).toHaveLength(1);
  });
});

describe('eliminadas en Clio', () => {
  const source = without(alice, NOTE);
  const result = mergeExport(imported, source, options);

  it('las conserva y avisa', () => {
    expect(result.text).toBe(imported);
    expect(result.removedInClio.map((r) => r.id)).toEqual([NOTE]);
  });
  it.each(['keep', 'remove'] as const)('%s zanja el aviso', (how) => {
    const text = resolveRemoved(imported, result.removedInClio[0]!, how)!;
    expect(text.includes(`^clio-${NOTE}`)).toBe(how === 'keep');
    const again = mergeExport(text, source, options);
    expect(again.removedInClio).toEqual([]);
    expect(again.text).toBe(text);
  });
  it('no avisa si el export tiene bloques dañados', () => {
    expect(mergeExport(imported, { ...source, damaged: 1 }, options).removedInClio).toEqual([]);
  });
});

describe('texto especial', () => {
  it.each([
    'a\n\n---\n# T\n```js\n<!-- x -->\n```',
    '%% oculto %%',
    '> cita\n^clio-falso',
    '--> <b>',
    '',
  ])('vuelve idéntico al reimportar: %j', (body) => {
    const source = change(alice, NOTE, { body, selectedText: `*[[x]]* #tag $1$ ${body}` });
    const text = mergeExport(renderEmptyNote(alice.bookId, alice.title), source, options).text;
    const again = mergeExport(text, source, options);
    expect(again.text).toBe(text);
    const next = mergeExport(text, change(source, NOTE, { body: 'fin' }), options);
    expect(next.conflicts).toEqual([]);
    expect(next.updated).toBe(1);
  });
  it('genera anclas válidas y distintas para IDs con otros caracteres', () => {
    expect(blockAnchor('a_b')).toMatch(/^clio-[A-Za-z0-9-]+$/);
    expect(blockAnchor('a_b')).not.toBe(blockAnchor('a.b'));
  });
});
