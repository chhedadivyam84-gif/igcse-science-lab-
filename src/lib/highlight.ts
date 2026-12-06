/**
 * Turning a browser text selection into something storable, and back again.
 *
 * A highlight has to survive a page reload, so it cannot be stored as DOM
 * nodes. It is stored as a character range measured against the plain text of a
 * container, which is stable because lesson bodies are rendered from the same
 * stored markdown on every request.
 *
 * The selected text is stored alongside the range and checked on the way back
 * in. If a lesson is edited the offsets may no longer mean the same thing, and
 * a highlight that has drifted is dropped rather than painted over the wrong
 * words — a wrong highlight is worse than a missing one.
 */

export type StoredHighlight = {
  id: string;
  region: string;
  start: number;
  end: number;
  quote: string;
  colour: string;
};

export const HIGHLIGHT_COLOURS = ['yellow', 'green', 'blue', 'pink'] as const;
export type HighlightColour = (typeof HIGHLIGHT_COLOURS)[number];

/** Every text node inside a container, in document order. */
function textNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    nodes.push(node as Text);
    node = walker.nextNode();
  }
  return nodes;
}

/** Character offset of a point inside the container's plain text. */
function offsetOf(root: HTMLElement, container: Node, offsetInNode: number): number | null {
  let total = 0;
  for (const node of textNodes(root)) {
    if (node === container) return total + offsetInNode;
    total += node.data.length;
  }
  // The point may be an element boundary rather than inside a text node.
  if (container instanceof HTMLElement && root.contains(container)) {
    let seen = 0;
    for (const node of textNodes(root)) {
      if (container.contains(node)) return seen;
      seen += node.data.length;
    }
  }
  return null;
}

/** The current selection as a range inside `root`, or null if unusable. */
export function readSelection(root: HTMLElement): { start: number; end: number; quote: string } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

  const range = selection.getRangeAt(0);
  // Ignore selections that stray outside the highlightable region.
  if (!root.contains(range.commonAncestorContainer)) return null;

  const start = offsetOf(root, range.startContainer, range.startOffset);
  const end = offsetOf(root, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;

  const quote = range.toString();
  if (!quote.trim()) return null;

  return { start, end, quote };
}

/** The container's plain text, as the offsets measure it. */
export function plainText(root: HTMLElement): string {
  return textNodes(root)
    .map((n) => n.data)
    .join('');
}

/** Removes every mark this module has drawn, leaving the text untouched. */
export function clearMarks(root: HTMLElement): void {
  for (const mark of [...root.querySelectorAll('mark[data-highlight-id]')]) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

/**
 * Wraps one stored range in a <mark>, splitting text nodes as needed.
 * Returns false when the range no longer matches the stored quote.
 */
function paint(root: HTMLElement, highlight: StoredHighlight): boolean {
  const text = plainText(root);
  if (text.slice(highlight.start, highlight.end) !== highlight.quote) return false;

  let position = 0;
  const pieces: { node: Text; from: number; to: number }[] = [];

  for (const node of textNodes(root)) {
    const nodeStart = position;
    const nodeEnd = position + node.data.length;
    position = nodeEnd;
    if (nodeEnd <= highlight.start || nodeStart >= highlight.end) continue;
    pieces.push({
      node,
      from: Math.max(0, highlight.start - nodeStart),
      to: Math.min(node.data.length, highlight.end - nodeStart),
    });
  }

  // Later splits first, so earlier offsets stay valid.
  for (const piece of pieces.reverse()) {
    const { node } = piece;
    const tail = piece.to < node.data.length ? node.splitText(piece.to) : null;
    void tail;
    const target = piece.from > 0 ? node.splitText(piece.from) : node;

    const mark = document.createElement('mark');
    mark.dataset.highlightId = highlight.id;
    mark.dataset.colour = highlight.colour;
    mark.className = 'student-highlight';
    mark.setAttribute('role', 'mark');
    target.parentNode?.replaceChild(mark, target);
    mark.appendChild(target);
  }

  return pieces.length > 0;
}

/** Repaints the container from scratch. Returns the ids that no longer fit. */
export function applyHighlights(root: HTMLElement, highlights: StoredHighlight[]): string[] {
  clearMarks(root);
  const stale: string[] = [];
  // Longest first, so a short highlight inside a longer one still shows.
  for (const highlight of [...highlights].sort((a, b) => b.end - b.start - (a.end - a.start))) {
    if (!paint(root, highlight)) stale.push(highlight.id);
  }
  return stale;
}
