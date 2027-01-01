/**
 * Math in the editor's markdown (design §4.41), by the preview's own rules
 * (`preview/rules/math.ts`), so the two agree on what is an equation and what
 * is a price.
 *
 * Without it `$a_i + b_i$` read as italics and a `+ c` line in a `$$` block as
 * a list. The nodes carry no style; live preview draws them (livedrawn.ts).
 *
 * **An unclosed `$$` is a BlockMath too**, up to the next blank line, and the
 * one without a MathMark. The parser keeps finished blocks when the text after
 * them changes, so if an unclosed one were a paragraph and a list, typing its
 * closing `$$` would not turn them into math.
 */
import type { BlockContext, Element, Line, MarkdownConfig } from '@lezer/markdown';
import { inlineMathEnd, mathBlockOpening } from '../preview/rules/math';

// Lines indented four, which are code, never get here: the parser sees to that.
const opening = (line: Line) => mathBlockOpening(line.text.slice(line.pos));

/** `depth` is on every Line but missing from the types (1.7.2); FencedCode ends at its container by it. */
const inContainer = (cx: BlockContext, line: Line) =>
  (line as Line & { depth: number }).depth >= cx.depth;

export const MathExtension: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath' },
    { name: 'BlockMath', block: true },
    { name: 'MathText' },
    { name: 'MathMark' },
  ],
  parseInline: [
    {
      name: 'InlineMath',
      before: 'Escape',
      parse(cx, next, pos) {
        if (next !== 36 /* $ */) return -1;
        const length = inlineMathEnd(cx.text, pos - cx.offset, cx.text.length);
        if (length === null) return -1;
        const end = cx.offset + length;
        const run = cx.char(pos + 1) === 36 ? 2 : 1;
        return cx.addElement(
          cx.elt('InlineMath', pos, end, [
            cx.elt('MathText', pos + run, end - run),
            cx.elt('MathMark', end - run, end),
          ]),
        );
      },
    },
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      before: 'FencedCode',
      parse(cx, line) {
        const kind = opening(line);
        if (kind === null) return false;

        const from = cx.lineStart + line.pos;
        const parts: Element[] = [];
        if (kind === 'line') {
          const end = from + line.text.slice(line.pos).trimEnd().length;
          parts.push(cx.elt('MathText', from + 2, end - 2), cx.elt('MathMark', end - 2, end));
          cx.nextLine();
        } else {
          while (cx.nextLine() && inContainer(cx, line)) {
            const text = line.text.slice(line.pos).trimEnd();
            if (text === '') break;
            const at = cx.lineStart + line.pos;
            const closing = text === '$$';
            parts.push(
              ...line.markers,
              cx.elt(closing ? 'MathMark' : 'MathText', at, at + text.length),
            );
            if (closing) {
              cx.nextLine();
              break;
            }
          }
        }
        cx.addElement(cx.elt('BlockMath', from, cx.prevLineEnd(), parts));
        return true;
      },
      endLeaf: (_cx, line) => opening(line) !== null,
    },
  ],
};
