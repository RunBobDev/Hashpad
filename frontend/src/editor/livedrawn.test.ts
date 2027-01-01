// @vitest-environment jsdom
/**
 * Equations and diagrams in live preview (design §4.41): the finished thing
 * while the cursor is elsewhere, its text while the cursor is on any line of it.
 * Mermaid cannot draw in jsdom, so its renderer is a stand-in here; the real one
 * was checked in the built app (docs/testing.md).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { renderMarkdown } from '../preview/render';
import { DrawnWidget } from './livedrawn';
import { inlineMarkDecorations, livePreview } from './livepreview';
import { testState } from './testdoc';

const renderDiagramsIn = vi.hoisted(() =>
  vi.fn((_root: HTMLElement, _dark: boolean) => Promise.resolve()),
);
vi.mock('../preview/diagrams', () => ({
  loadDiagrams: () => Promise.resolve(),
  renderDiagramsIn,
}));

const lines = (...each: string[]): string => each.join('\n') + '\n';

/** What is drawn, as [replaced text, class, source, width], and the lines hidden under it. */
function drawn(doc: string, caret = 0) {
  const state = testState(doc, caret);
  const widgets: [string, string, string, string][] = [];
  const hidden: number[] = [];
  inlineMarkDecorations(state, [{ from: 0, to: state.doc.length }]).between(
    0,
    state.doc.length,
    (from, to, { spec }) => {
      const { widget } = spec as { widget?: unknown };
      if (widget instanceof DrawnWidget) {
        widgets.push([doc.slice(from, to), widget.kind, widget.source, widget.width]);
      } else if ((spec as { class?: string }).class === 'cm-live-hidden-line') {
        hidden.push(state.doc.lineAt(from).number);
      }
    },
  );
  return { widgets, hidden };
}

const MERMAID = ['```mermaid', 'flowchart LR', '  A --> B', '```'];

describe('equations', () => {
  it('draws one in a sentence, and not the price beside it', () => {
    expect(drawn(lines('Top', '', 'For $5 and $10, $x_1$.')).widgets).toEqual([
      ['$x_1$', 'preview-math', 'x_1', ''],
    ]);
  });

  it('draws a block in its first line and hides the others', () => {
    expect(drawn(lines('Top', '', '$$', 'x', '+ c', '$$', 'After'))).toEqual({
      widgets: [['$$', 'preview-math-display', 'x\n+ c', '100%']],
      hidden: [4, 5, 6],
    });
  });

  it.each([1, 2, 3, 4])('is text with the cursor on its line %i', (line) => {
    const doc = lines('$$', 'x', '+ c', '$$', 'After');
    const caret = testState(doc).doc.line(line).from;

    expect(drawn(doc, caret)).toEqual({ widgets: [], hidden: [] });
  });

  it('keeps the > it starts after, and leaves the others out of the source', () => {
    expect(drawn(lines('Top', '', '> $$', '> x', '> $$'))).toEqual({
      widgets: [['$$', 'preview-math-display', 'x', 'calc(100% - 3em)']],
      hidden: [4, 5],
    });
  });

  it('takes the width of its source in a table, so the columns stay lined up', () => {
    const { widgets } = drawn(lines('Top', '', '| a | b |', '|---|---|', '| $x$ | 2 |'));
    expect(widgets).toEqual([['$x$', 'preview-math', 'x', '3ch']]);
  });

  it('leaves text what is not finished or cannot be drawn', () => {
    expect(drawn(lines('Top', '', '$$', 'x', 'y')).widgets).toEqual([]);
    expect(drawn(lines('Top', '', '$$', '$$')).widgets).toEqual([]);
    expect(drawn(lines('Top', '', 'So $a', '+ b$ holds')).widgets).toEqual([]);
  });
});

describe('diagrams', () => {
  it('draws a mermaid fence from the text the reading view draws it from', () => {
    const doc = lines('Top', '', ...MERMAID, 'After');
    const page = document.createElement('div');
    page.innerHTML = renderMarkdown(doc, { documentDir: null });

    expect(drawn(doc)).toEqual({
      widgets: [
        [
          '```mermaid',
          'preview-mermaid',
          page.querySelector('.preview-mermaid')!.textContent,
          '100%',
        ],
      ],
      hidden: [4, 5, 6],
    });
  });

  it('leaves other code, and a fence not closed yet, as text', () => {
    expect(drawn(lines('Top', '', '```js', 'let a;', '```')).widgets).toEqual([]);
    expect(drawn(lines('Top', '', '```mermaid', 'flowchart LR', '', 'Rest')).widgets).toEqual([]);
  });
});

describe('in the editor', () => {
  let view: EditorView;
  const open = (doc: string) => {
    view = new EditorView({ state: testState(doc, 0, 0, [livePreview]), parent: document.body });
    return view.contentDOM;
  };
  afterEach(() => view.destroy());

  it('typesets the equation, and shows a mistake rather than failing', async () => {
    const content = open(lines('Top', '', '$x^2$ and $\\frac{1}{$'));

    await vi.waitFor(() => expect(content.querySelectorAll('.katex')).toHaveLength(1));
    expect(content.querySelector('.katex-error')?.textContent).toBe('\\frac{1}{');
  });

  it('draws a diagram again in the new colours when the theme changes', async () => {
    const content = open(lines('Top', '', ...MERMAID));
    // Each is drawn off screen first, then put in the page.
    const inPage = () => renderDiagramsIn.mock.calls.filter(([root]) => root.isConnected).length;
    await vi.waitFor(() => expect(inPage()).toBe(1));

    document.documentElement.dataset.theme = 'dark';
    await vi.waitFor(() => expect(inPage()).toBe(2));
    document.documentElement.dataset.darkStyle = 'oled';
    await vi.waitFor(() => expect(inPage()).toBe(3));
    expect(content.querySelectorAll('.preview-mermaid')).toHaveLength(1);
  });
});
