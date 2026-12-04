import type { Resolution } from '../core/types';
import type { LayoutProfile } from '../calibration';
import { DEFAULT_LAYOUT_PROFILES } from '../data/layout-profiles';
import type { KnownCharacterIndex } from '../known';
import { composeLayout } from '../composition';
import { parseIds, scanEmbeddedIds, type TextSegment } from '../parser';
import { resolveUniqueIds, type IdsResolver } from '../runtime/resolve-batch';
import { IDS_GLYPH_CLASS, SKIPPED_TAGS } from './render-constants';
import { renderLayout } from './render-layout';

export type RenderIdsInElementOptions = {
  includeContentEditable?: boolean;
  maxConcurrency?: number;
  knownIndex?: KnownCharacterIndex;
  layoutProfiles?: Readonly<Record<string, LayoutProfile>>;
};

function isContentEditable(element: Element): boolean {
  return element.hasAttribute('contenteditable') && element.getAttribute('contenteditable')?.toLowerCase() !== 'false';
}

function collectTextNodes(node: Node, textNodes: Text[], includeContentEditable: boolean): void {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element;
    if (SKIPPED_TAGS.has(element.tagName) || element.classList.contains(IDS_GLYPH_CLASS)) {
      return;
    }
    if (!includeContentEditable && isContentEditable(element)) {
      return;
    }
  }
  if (node.nodeType === Node.TEXT_NODE) {
    textNodes.push(node as Text);
    return;
  }
  for (const child of Array.from(node.childNodes)) {
    collectTextNodes(child, textNodes, includeContentEditable);
  }
}

function appendSegment(
  fragment: DocumentFragment,
  segment: TextSegment,
  document: Document,
  options: RenderIdsInElementOptions,
): void {
  if (segment.type === 'text' || segment.type === 'invalid') {
    fragment.append(document.createTextNode(segment.type === 'text' ? segment.value : segment.raw));
    return;
  }

  try {
    const known = options.knownIndex?.resolve(segment.source);
    if (known?.kind === 'match') {
      fragment.append(document.createTextNode(known.character));
      return;
    }
    const parsed = parseIds(segment.source);
    if (!parsed.ok) {
      fragment.append(document.createTextNode(segment.raw));
      return;
    }
    fragment.append(renderLayout(composeLayout(parsed.ast, { layoutProfiles: options.layoutProfiles ?? DEFAULT_LAYOUT_PROFILES }), document, segment.source));
  } catch {
    fragment.append(document.createTextNode(segment.raw));
  }
}

function appendResolution(
  fragment: DocumentFragment,
  resolution: Resolution,
  document: Document,
  raw: string,
  layoutProfiles?: Readonly<Record<string, LayoutProfile>>,
): void {
  if (resolution.kind === 'native') {
    fragment.append(document.createTextNode(resolution.text));
    return;
  }
  if (resolution.kind === 'compose') {
    fragment.append(renderLayout(composeLayout(resolution.ast, { layoutProfiles: layoutProfiles ?? DEFAULT_LAYOUT_PROFILES }), document, resolution.sourceIds));
    return;
  }
  fragment.append(document.createTextNode(raw));
}

export function renderIdsInElement(root: HTMLElement, options: RenderIdsInElementOptions = {}): void {
  const textNodes: Text[] = [];
  collectTextNodes(root, textNodes, options.includeContentEditable === true);

  for (const textNode of textNodes) {
    const parent = textNode.parentNode;
    if (parent === null) continue;
    const source = textNode.data;
    if (!source.includes('⟦')) continue;
    const segments = scanEmbeddedIds(source);
    if (!segments.some((segment) => segment.type === 'ids')) continue;

    const fragment = textNode.ownerDocument.createDocumentFragment();
    for (const segment of segments) {
      appendSegment(fragment, segment, textNode.ownerDocument, options);
    }
    parent.replaceChild(fragment, textNode);
  }
}

export async function renderIdsInElementAsync(
  root: HTMLElement,
  resolve: IdsResolver,
  options: RenderIdsInElementOptions = {},
): Promise<void> {
  const textNodes: Text[] = [];
  collectTextNodes(root, textNodes, options.includeContentEditable === true);
  const scannedNodes: { textNode: Text; source: string; segments: TextSegment[] }[] = [];
  for (const textNode of textNodes) {
    const source = textNode.data;
    if (!source.includes('⟦')) continue;
    const segments = scanEmbeddedIds(source);
    if (segments.some((segment) => segment.type === 'ids')) {
      scannedNodes.push({ textNode, source, segments });
    }
  }
  // 既存のbatch一意化へ直接渡し、全出現分の中間配列を作らない。
  function* ids(): IterableIterator<string> {
    for (const { segments } of scannedNodes) {
      for (const segment of segments) {
        if (segment.type === 'ids') yield segment.source;
      }
    }
  }
  const resolutions = await resolveUniqueIds(ids(), resolve, options.maxConcurrency);

  for (const { textNode, source, segments } of scannedNodes) {
    const parent = textNode.parentNode;
    if (parent === null || textNode.data !== source) continue;

    const fragment = textNode.ownerDocument.createDocumentFragment();
    for (const segment of segments) {
      if (segment.type === 'text' || segment.type === 'invalid') {
        fragment.append(textNode.ownerDocument.createTextNode(segment.type === 'text' ? segment.value : segment.raw));
        continue;
      }
      const resolution = resolutions.get(segment.source);
      if (resolution === undefined) {
        fragment.append(textNode.ownerDocument.createTextNode(segment.raw));
      } else {
        appendResolution(fragment, resolution, textNode.ownerDocument, segment.raw, options.layoutProfiles);
      }
    }
    parent.replaceChild(fragment, textNode);
  }
}

export type { IdsResolver } from '../runtime/resolve-batch';
