/**
 * Reads the text of an input field and maps text positions back to the DOM.
 * Needed because rich editors (ChatGPT, Claude, Gemini, Gmail) are
 * contenteditable trees, not a single string like a <textarea>.
 */

export type EditableElement = HTMLTextAreaElement | HTMLInputElement | HTMLElement;

interface Segment {
  node: Text;
  start: number; // position of node's first character in the full text
}

export interface TextSnapshot {
  text: string;
  /** Builds a DOM Range for [start, end) — contenteditable only. */
  rangeFor(start: number, end: number): Range | null;
}

const BLOCK = /^(P|DIV|LI|BR|H[1-6]|PRE|BLOCKQUOTE|TR)$/;

function blockParent(node: Node, root: Node): Node {
  let el: Node | null = node.parentNode;
  while (el && el !== root && !(el instanceof HTMLElement && BLOCK.test(el.tagName))) {
    el = el.parentNode;
  }
  return el ?? root;
}

export function isTextField(el: EditableElement): el is HTMLTextAreaElement | HTMLInputElement {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

export function snapshot(el: EditableElement): TextSnapshot {
  if (isTextField(el)) {
    return { text: el.value, rangeFor: () => null };
  }

  // Walk text nodes; put a "\n" between blocks so words never merge.
  const segments: Segment[] = [];
  let text = '';
  let lastBlock: Node | null = null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const block = blockParent(node, el);
    if (lastBlock && block !== lastBlock) text += '\n';
    lastBlock = block;
    segments.push({ node, start: text.length });
    text += node.data;
  }

  function locate(pos: number, preferEnd: boolean): { node: Text; offset: number } | null {
    for (const s of segments) {
      const len = s.node.data.length;
      if (pos >= s.start && (pos < s.start + len || (preferEnd && pos === s.start + len))) {
        return { node: s.node, offset: pos - s.start };
      }
    }
    return null;
  }

  return {
    text,
    rangeFor(start, end) {
      const a = locate(start, false);
      const b = locate(end, true);
      if (!a || !b) return null;
      const range = document.createRange();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      return range;
    },
  };
}
