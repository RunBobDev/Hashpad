/**
 * Equations and diagrams drawn in live preview (design §4.41), by the reading
 * view's own renderers. Which text becomes one, and when it is text again, is
 * livepreview.ts's business, like every other mark's.
 *
 * The renderers are imported on first use: this file is in the start-up bundle,
 * and `preview/math.ts` brings KaTeX's stylesheet with it.
 */
import { EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { MATH_DISPLAY_CLASS } from '../preview/rules/math';
import { DIAGRAM_CLASS } from '../preview/rules/mermaid';

// Kept once loaded, so a redraw is done before the next paint and the source
// does not flash.
let math: typeof import('../preview/math') | undefined;
let diagrams: typeof import('../preview/diagrams') | undefined;

const isBlock = (kind: string) => kind === MATH_DISPLAY_CLASS || kind === DIAGRAM_CLASS;

function placeholder(kind: string, source: string): HTMLElement {
  const node = document.createElement(isBlock(kind) ? 'div' : 'span');
  node.className = kind;
  node.textContent = source;
  return node;
}

function caretInView(view: EditorView): boolean {
  const caret = view.coordsAtPos(view.state.selection.main.head);
  const { top, bottom } = view.scrollDOM.getBoundingClientRect();
  return caret !== null && caret.top >= top && caret.bottom <= bottom;
}

/**
 * Runs `change`, which puts a picture in place of its source, and brings the
 * caret back if that pushed it off the screen: Ctrl+End scrolls to the last line
 * before the diagrams above it have their height.
 */
function keepingCaret(view: EditorView, change: () => void): void {
  const before = caretInView(view);
  change();
  // The line's height changed after CodeMirror measured it, as with an image.
  view.requestMeasure();
  if (before && !caretInView(view)) {
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
  }
}

async function draw(view: EditorView, box: HTMLElement, kind: string, source: string) {
  box.replaceChildren(placeholder(kind, source));
  try {
    if (kind === DIAGRAM_CLASS) {
      diagrams ??= await import('../preview/diagrams');
      const { loadDiagrams, renderDiagramsIn } = diagrams;
      await loadDiagrams();
      const dark = view.state.facet(EditorView.darkTheme);
      // Off screen first, into the renderer's cache, so that the picture goes
      // in at once below and `keepingCaret` sees only its effect.
      const ahead = document.createElement('div');
      ahead.append(placeholder(kind, source));
      await renderDiagramsIn(ahead, dark);
      let done: Promise<void> | undefined;
      keepingCaret(view, () => {
        done = renderDiagramsIn(box, dark);
      });
      // A mistake is not cached, so its message goes in only now.
      await done;
    } else {
      math ??= await import('../preview/math');
      const { loadMath, renderMathIn } = math;
      await loadMath();
      if (isBlock(kind)) keepingCaret(view, () => renderMathIn(box));
      else renderMathIn(box);
    }
    view.requestMeasure();
  } catch {
    // The source is still there, which is what the reading view shows too.
  }
}

export class DrawnWidget extends WidgetType {
  /**
   * `kind` is the class the renderer looks for. `width` is a CSS width, or ''
   * for an equation that flows with the sentence.
   */
  constructor(
    readonly kind: string,
    readonly source: string,
    readonly width: string,
  ) {
    super();
  }

  eq(other: DrawnWidget): boolean {
    return other.kind === this.kind && other.source === this.source && other.width === this.width;
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('span');
    box.className = this.width === '' ? 'cm-live-drawn' : 'cm-live-drawn cm-live-drawn-box';
    box.style.width = this.width;
    if (this.kind === DIAGRAM_CLASS) box.dataset.diagram = this.source;
    void draw(view, box, this.kind, this.source);
    return box;
  }

  // A click goes to the editor, which puts the cursor in and shows the text.
  ignoreEvent(): boolean {
    return false;
  }
}

/** Mermaid bakes its colours into the picture, so a theme change draws it again (as pane.ts does). */
export const diagramsFollowTheme = ViewPlugin.define((view) => {
  const observer = new MutationObserver(() => {
    for (const box of view.contentDOM.querySelectorAll<HTMLElement>('[data-diagram]')) {
      void draw(view, box, DIAGRAM_CLASS, box.dataset.diagram!);
    }
  });
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme', 'data-dark-style'],
  });
  return { destroy: () => observer.disconnect() };
});
