/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { renderIdsInElement, renderIdsInElementAsync } from '../../src/renderer/render-document';
import { renderLayout } from '../../src/renderer/render-layout';
import { composeLayout } from '../../src/composition';
import { parseIds } from '../../src/parser';
import * as parser from '../../src/parser';
import * as batch from '../../src/runtime/resolve-batch';

describe('renderLayout', () => {
  it('renders a composition as a one-em inline box with source metadata', () => {
    const parsed = parseIds('⿰木可');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿰木可');
    expect(rendered.tagName).toBe('SPAN');
    expect(rendered.className).toBe('ids-inline-glyph');
    expect(rendered.dataset.ids).toBe('⿰木可');
    expect(rendered.style.display).toBe('inline-block');
    expect(rendered.style.width).toBe('1em');
    expect(rendered.style.height).toBe('1em');
    expect(rendered.querySelectorAll('.ids-part')).toHaveLength(2);
    expect(rendered.getAttribute('role')).toBe('img');
    expect(rendered.getAttribute('aria-label')).toBe('⿰木可');
    expect(rendered.querySelector('.ids-composition')?.getAttribute('aria-hidden')).toBe('true');
    expect(rendered.querySelector('.ids-part .ids-glyph-content')?.textContent).toBe('木');
    expect((rendered.querySelector('.ids-part .ids-glyph-content') as HTMLElement | null)?.style.transform).toBe('scale(0.5, 1)');
  });

  it('preserves nested composition as nested DOM', () => {
    const parsed = parseIds('⿰木⿱日月');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿰木⿱日月');
    expect(rendered.querySelectorAll('.ids-composition')).toHaveLength(2);
    expect(rendered.querySelector('.ids-composition .ids-part')?.textContent).toBe('木');
    expect(rendered.querySelectorAll('.ids-composition .ids-part')).toHaveLength(3);
    expect(Array.from(rendered.querySelectorAll<HTMLElement>('.ids-glyph-content')).map((node) => node.style.transform)).toEqual([
      'scale(0.5, 1)',
      'scale(0.5, 0.5)',
      'scale(0.5, 0.5)',
    ]);
  });

  it('preserves absolute root scale through two nested composition levels', () => {
    const parsed = parseIds('⿳⿰木可⿰日月火');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿳⿰木可⿰日月火');
    expect(Array.from(rendered.querySelectorAll<HTMLElement>('.ids-glyph-content')).map((node) => node.style.transform)).toEqual([
      'scale(0.5, 0.3333333333333333)',
      'scale(0.5, 0.3333333333333333)',
      'scale(0.5, 0.3333333333333333)',
      'scale(0.5, 0.3333333333333333)',
      'scale(1, 0.3333333333333333)',
    ]);
  });

  it('renders trinary composition as three glyph parts', () => {
    const parsed = parseIds('⿲彳圭亍');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿲彳圭亍');

    expect(rendered.querySelectorAll('.ids-part')).toHaveLength(3);
    expect(rendered.textContent).toBe('彳圭亍');
  });

  it('copies the original IDS source instead of the composed part sequence', () => {
    const parsed = parseIds('⿰木可');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿰木可');
    let copied = '';
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', {
      value: { setData: (_type: string, value: string) => { copied = value; } },
    });

    rendered.dispatchEvent(copyEvent);

    expect(copyEvent.defaultPrevented).toBe(true);
    expect(copied).toBe('⟦⿰木可⟧');
  });

  it('copies the source when a browser selection covers one complete glyph', () => {
    const parsed = parseIds('⿰木可');
    if (!parsed.ok) throw new Error(parsed.error.message);

    const rendered = renderLayout(composeLayout(parsed.ast), document, '⿰木可');
    document.body.append(rendered);
    const selection = document.getSelection();
    if (selection === null) throw new Error('Selection is unavailable');
    const range = document.createRange();
    range.selectNodeContents(rendered);
    selection.removeAllRanges();
    selection.addRange(range);

    let copied = '';
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', {
      value: { setData: (_type: string, value: string) => { copied = value; } },
    });
    document.dispatchEvent(copyEvent);

    selection.removeAllRanges();
    rendered.remove();
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(copied).toBe('⟦⿰木可⟧');
  });
});

describe('renderIdsInElement', () => {
  it('replaces multiple embedded IDS expressions while preserving surrounding text', () => {
    const root = document.createElement('p');
    root.textContent = 'A⟦⿰木可⟧B⟦⿱日月⟧C';

    renderIdsInElement(root);

    expect(root.childNodes[0]?.textContent).toBe('A');
    expect(root.childNodes[2]?.textContent).toBe('B');
    expect(root.childNodes[4]?.textContent).toBe('C');
    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(2);
    expect(root.querySelector('[data-ids="⿰木可"]')).toBeTruthy();
  });

  it('does not scan script, style, or textarea contents', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>A⟦⿰木可⟧B</p><script>⟦⿰木可⟧</script><style>⟦⿰木可⟧</style><textarea>⟦⿰木可⟧</textarea>';

    renderIdsInElement(root);

    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(1);
    expect(root.querySelector('script')?.textContent).toBe('⟦⿰木可⟧');
    expect(root.querySelector('style')?.textContent).toBe('⟦⿰木可⟧');
    expect(root.querySelector('textarea')?.value).toBe('⟦⿰木可⟧');
  });

  it('keeps invalid IDS source visible without losing surrounding text', () => {
    const root = document.createElement('p');
    root.textContent = 'A⟦⿰木⟧B';

    renderIdsInElement(root);

    expect(root.textContent).toBe('A⟦⿰木⟧B');
    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(0);
  });

  it('keeps the raw source when one IDS renderer fails', () => {
    const root = document.createElement('p');
    root.textContent = 'A⟦⿰木可⟧B';
    const createElement = document.createElement.bind(document);
    let spanCount = 0;
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'span' && ++spanCount === 2) {
        throw new Error('simulated renderer failure');
      }
      return createElement(tagName);
    });

    try {
      renderIdsInElement(root);
    } finally {
      createElementSpy.mockRestore();
    }

    expect(root.textContent).toBe('A⟦⿰木可⟧B');
    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(0);
  });

  it('does not process contenteditable content by default', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div contenteditable="true">⟦⿰木可⟧</div>';

    renderIdsInElement(root);

    expect(root.textContent).toBe('⟦⿰木可⟧');
    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(0);
  });

  it('can opt into contenteditable processing explicitly', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div contenteditable="true">⟦⿰木可⟧</div>';

    renderIdsInElement(root, { includeContentEditable: true });

    expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(1);
  });
});

describe('ordinary text bypasses IDS scanning', () => {
  it.each([false, true])('scans only marked text, preserving identity and fallback (async=%s)', async (useAsync) => {
    const root = document.createElement('div');
    const ordinary = Array.from({ length: 1000 }, (_, i) => document.createTextNode('通常本文 ' + i + ' ⟧'));
    const malformed = document.createTextNode('⟦⿰木⟧');
    const unsupported = document.createTextNode('⟦⿾木可⟧');
    const valid = document.createTextNode('A⟦⿰木可⟧B');
    root.append(...ordinary, malformed, unsupported, valid);
    const scan = vi.spyOn(parser, 'scanEmbeddedIds');
    const resolve = vi.fn(async (ids: string) => ({ kind: 'native' as const, text: '字', sourceIds: ids }));
    try {
      if (useAsync) await renderIdsInElementAsync(root, resolve);
      else renderIdsInElement(root);
      expect(scan.mock.calls.map(([source]) => source)).toEqual([malformed.data, unsupported.data, valid.data]);
      expect(ordinary.every((node, index) => root.childNodes[index] === node)).toBe(true);
      expect(root.childNodes[1000]).toBe(malformed);
      if (useAsync) {
        expect(resolve.mock.calls.map(([ids]) => ids)).toEqual(['⿾木可', '⿰木可']);
        expect(root.textContent?.endsWith('⟦⿰木⟧字A字B')).toBe(true);
      } else {
        expect(root.textContent?.endsWith('⟦⿰木⟧⟦⿾木可⟧A木可B')).toBe(true);
        expect(root.querySelectorAll('.ids-inline-glyph')).toHaveLength(1);
        expect(resolve).not.toHaveBeenCalled();
      }
    } finally {
      scan.mockRestore();
    }
  });
});

describe('async IDS resolution streams occurrences into the existing batch', () => {
  it('avoids a flattened duplicate source array and retains render order and fallback', async () => {
    const root = document.createElement('div');
    for (let i = 0; i < 128; i++) {
      const paragraph = document.createElement('p');
      paragraph.textContent = 'A⟦⿰木可⟧B⟦⿱日月⟧C⟦⿰木可⟧D';
      root.append(paragraph);
    }
    const originalParagraphs = Array.from(root.children);
    const resolve = vi.fn(async (ids: string) => {
      if (ids === '⿱日月') throw new Error('provider failure');
      return { kind: 'native' as const, text: '柯', sourceIds: ids };
    });
    const resolveBatch = vi.spyOn(batch, 'resolveUniqueIds');
    try {
      await renderIdsInElementAsync(root, resolve, { maxConcurrency: 1 });
      expect(resolveBatch).toHaveBeenCalledTimes(1);
      const input = resolveBatch.mock.calls[0]?.[0];
      expect(Array.isArray(input)).toBe(false);
      expect(typeof input?.[Symbol.iterator]).toBe('function');
      expect(resolve.mock.calls.map(([ids]) => ids)).toEqual(['⿰木可', '⿱日月']);
      expect(Array.from(root.children)).toEqual(originalParagraphs);
      expect(originalParagraphs.every(p => p.textContent === 'A柯B⟦⿱日月⟧C柯D')).toBe(true);
    } finally {
      resolveBatch.mockRestore();
    }
  });
});
