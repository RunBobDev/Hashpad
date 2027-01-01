// @vitest-environment jsdom
/**
 * The editor's math grammar (design §4.41): it has to find the equations the
 * reading view finds, and keep finding them while the text is being typed.
 */
import { describe, expect, it } from 'vitest';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { renderMarkdown } from '../preview/render';
import { testState } from './testdoc';

const lines = (...each: string[]): string => each.join('\n') + '\n';
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Every closed equation in the editor's tree, as `inline:x` or `block:x`. */
function inEditor(state: EditorState): string[] {
  const found: string[] = [];
  syntaxTree(state).iterate({
    enter: ({ name, node }) => {
      if (name !== 'InlineMath' && name !== 'BlockMath') return;
      if (node.getChild('MathMark') === null) return;
      const text = node
        .getChildren('MathText')
        .map(({ from, to }) => state.doc.sliceString(from, to))
        .join(' ');
      found.push(`${name === 'InlineMath' ? 'inline' : 'block'}:${squash(text)}`);
    },
  });
  return found;
}

function inReadingView(doc: string): string[] {
  const root = document.createElement('div');
  root.innerHTML = renderMarkdown(doc, { documentDir: null });
  return [...root.querySelectorAll('.preview-math, .preview-math-display')].map(
    (node) => `${node.tagName === 'DIV' ? 'block' : 'inline'}:${squash(node.textContent)}`,
  );
}

const CASES: [string, string, string[]][] = [
  ['in a sentence', 'Take $x$ and $a_i + b_i$.', ['inline:x', 'inline:a_i + b_i']],
  ['prices', 'I paid $5 and $10.', []],
  ['prices, then an equation', 'From $5 to $10, so $x$ and $y$.', ['inline:x', 'inline:y']],
  ['escaped', 'Not \\$x$ math.', []],
  ['in code', 'Type `$x$` here.', []],
  ['display in a sentence', 'So $$a$$ and $$b$$ hold.', ['inline:a', 'inline:b']],
  ['two displays alone on a line', '$$a$$ and $$b$$', ['inline:a', 'inline:b']],
  ['one-line block', '$$ x = 1 $$', ['block:x = 1']],
  ['block', lines('$$', 'x', '+ c', '$$', 'After $y$'), ['block:x + c', 'inline:y']],
  ['block right under a sentence', lines('So', '$$', 'x', '$$'), ['block:x']],
  ['block never closed', lines('$$', 'x', '', 'Then $y$'), ['inline:y']],
  ['block in a list item', lines('- a', '', '  $$', '  x', '  $$', '- b'), ['block:x']],
  ['block after the bullet', lines('- $$', '  x', '  $$'), ['block:x']],
  ['block in a quote', lines('> $$', '> x', '> y', '> $$'), ['block:x y']],
  ['block the quote ends inside', lines('> $$', '> x', '$$'), []],
  ['indented four, which is code', lines('    $$', '    x', '    $$'), []],
  ['indented four under a sentence', lines('So', '    $$', '    x', '    $$'), []],
  ['block the list item ends inside', lines('- $$', '  x', '$$'), []],
  ['in a table', lines('| a | b |', '|---|---|', '| $x$ | 2 |'), ['inline:x']],
];

describe('the editor finds the equations the reading view finds', () => {
  it.each(CASES)('%s', (_name, doc, expected) => {
    expect(inReadingView(doc)).toEqual(expected);
    expect(inEditor(testState(doc))).toEqual(expected);
  });
});

describe('math in the editor is not markdown', () => {
  it('has no emphasis and no list inside it', () => {
    const state = testState(lines('$a_i b_i$', '', '$$', 'x', '+ c', '$$'));
    const names = new Set<string>();
    syntaxTree(state).iterate({ enter: ({ name }) => void names.add(name) });

    expect(names.has('Emphasis')).toBe(false);
    expect(names.has('BulletList')).toBe(false);
  });

  it('becomes math when the closing $$ is typed', () => {
    const open = testState(lines('$$', 'x', '+ c', ''));
    expect(inEditor(open)).toEqual([]);

    const at = open.doc.line(4).from;
    expect(inEditor(open.update({ changes: { from: at, insert: '$$' } }).state)).toEqual([
      'block:x + c',
    ]);
  });
});
