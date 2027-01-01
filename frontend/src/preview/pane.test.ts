// @vitest-environment jsdom
/**
 * The pane is driven the way the app drives it: a real `EditorView` built from
 * `buildExtensions`, a real store holding the document that view is showing,
 * and real keystrokes dispatched into the view. That indirection is the point.
 * `editor/extensions.ts`'s `syncActiveDocument` is what carries an edit from
 * the view into the store, and the pane subscribes to the store -- a test that
 * poked the store directly would pass even if nothing were wired to the editor
 * at all, which is exactly the failure this suite has to be able to see.
 */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { buildExtensions } from '../editor/extensions';
import { store } from '../state/appcontext';
import {
  DEFAULT_OUTLINE_WIDTH,
  EMPTY_STATUS,
  createUntitledDocument,
  type Document,
  DEFAULT_BEHAVIOUR,
} from '../state/document';
import { activateDocument } from '../state/documents';
import { LoadSettings, OpenURL, SaveSettings } from '../../wailsjs/go/app/App';
import { confirmOpenLink } from '../ui/confirmdialog';
import { mountPreview, type PreviewHandle } from './pane';

/**
 * Everything a test mounts, torn down in `afterEach` rather than at the end of
 * each test body. A failing assertion aborts the test before its own
 * `destroy()` line, and a handle that outlives its test keeps its store
 * subscription -- the store being module state shared by the whole file. One
 * real failure would then arrive wearing three unrelated ones. Destroying
 * twice is deliberately harmless.
 *
 * The views matter as much as the handles: `mount()` replaces `document.body`
 * wholesale, so a view that is not destroyed is merely orphaned, and it keeps
 * its DOMObserver, its listeners and its measure loop running against nodes
 * that are no longer in the tree.
 */
const handles: PreviewHandle[] = [];
const views: EditorView[] = [];

/**
 * Lets a test make `renderMarkdown` throw without losing real rendering
 * everywhere else in the file -- the error path has to be provoked, and
 * replacing the renderer wholesale would make every other assertion here about
 * a stub instead of about markdown.
 */
const { renderFailure, languageListeners } = vi.hoisted(() => ({
  renderFailure: { message: null as string | null },
  languageListeners: new Set<() => void>(),
}));

vi.mock('./render', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./render')>();
  return {
    ...actual,
    renderMarkdown: (text: string, ctx: { documentDir: string | null }) => {
      if (renderFailure.message !== null) throw new Error(renderFailure.message);
      return actual.renderMarkdown(text, ctx);
    },
  };
});

/**
 * Only `onLanguageLoaded` is replaced; `highlightCode` stays real, so what
 * render.ts does with a fence is unchanged. A grammar arriving is otherwise
 * only observable by waiting on a real dynamic import to settle, which would
 * make the teardown test depend on chunk-loading timing.
 */
vi.mock('./codehighlight', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./codehighlight')>();
  return {
    ...actual,
    onLanguageLoaded: (callback: () => void) => {
      languageListeners.add(callback);
      return () => languageListeners.delete(callback);
    },
  };
});

/**
 * Diagrams, stubbed so the pane's own behaviour can be tested without Mermaid
 * -- which cannot run under jsdom at all (`mermaid.render` calls `getBBox`).
 *
 * Defaults to an already-resolved render, so every case but one behaves exactly
 * as it did before diagrams existed. `deferDiagrams` lets a single test hold the
 * promise open and decide when the diagram "finishes".
 */
let deferDiagrams: { promise: Promise<void>; resolve: () => void } | null = null;

vi.mock('./diagrams', () => ({
  onDiagramsLoaded: () => () => {},
  renderDiagramsIn: () => deferDiagrams?.promise ?? Promise.resolve(),
}));

/**
 * The real prompt calls `showModal`, which jsdom does not implement, so the
 * dialog itself is tested in `ui/confirmdialog.test.ts` and stubbed here. What
 * this file is for is the wiring: that a click is intercepted at all, that the
 * answer is respected, and that the href handed to the browser is the one in
 * the document.
 */
vi.mock('../ui/confirmdialog', () => ({ confirmOpenLink: vi.fn() }));

vi.mock('../../wailsjs/go/app/App', () => ({
  ConfirmQuit: vi.fn(),
  LoadSettings: vi.fn(),
  // Links leave through Go's shell launch, outside the app's job (export.go).
  OpenURL: vi.fn(() => Promise.resolve()),
  ReadFile: vi.fn(),
  SaveSettings: vi.fn(),
  ShowOpenDialog: vi.fn(),
  ShowSaveDialog: vi.fn(),
  ShowWindow: vi.fn(),
  SystemThemeIsDark: vi.fn(),
  WriteFile: vi.fn(),
}));

function seedStore(documents: Document[], activeId: string, ratio = 0.5, syncScroll = true): void {
  store.setState(() => ({
    documents,
    activeDocumentId: activeId,
    isDark: false,
    closedPaths: [],
    activeFormats: '',
    pinnedToolbarCommands: [],
    previewSplitRatio: ratio,
    syncScroll,
    wordWrap: true,
    editorBehaviour: DEFAULT_BEHAVIOUR,
    defaultViewMode: 'source',
    openedViewMode: 'preview',
    recentViewModes: [],
    defaultEncoding: 'utf-8',
    autosave: false,
    autosaveDelayMs: 2000,
    status: EMPTY_STATUS,
    outlineWidth: DEFAULT_OUTLINE_WIDTH,
    shortcuts: {},
  }));
}

/**
 * A document the pane will render. `viewMode` has to be one the pane shows for
 * -- `'split'` or `'preview'` -- or nothing renders at all.
 */
function splitDoc(
  id: string,
  text: string,
  filePath: string | null = null,
  viewMode: Document['viewMode'] = 'split',
): Document {
  const state = EditorState.create({ doc: text, extensions: buildExtensions(false) });
  return { ...createUntitledDocument(state), id, filePath, viewMode };
}

/** The split container with a real editor in it, the shape main.ts builds. */
function mount(
  text = '# One\n',
  filePath: string | null = null,
  ratio = 0.5,
  syncScroll = true,
  viewMode: Document['viewMode'] = 'split',
) {
  document.body.innerHTML = '<div class="editor-split"><div class="editor-area"></div></div>';
  const split = document.querySelector<HTMLElement>('.editor-split')!;
  const doc = splitDoc('a', text, filePath, viewMode);
  const view = new EditorView({
    state: doc.editorState,
    parent: split.querySelector<HTMLElement>('.editor-area')!,
  });
  views.push(view);
  seedStore([doc], 'a', ratio, syncScroll);
  const handle = mountPreview(split, view);
  handles.push(handle);
  return { split, view, handle };
}

/** Types `text` at the end, the way a keystroke reaches the pane. */
function type(view: EditorView, text: string): void {
  view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
}

function paneOf(split: HTMLElement): HTMLElement {
  return split.querySelector<HTMLElement>('.preview-pane')!;
}

function dividerOf(split: HTMLElement): HTMLElement {
  return split.querySelector<HTMLElement>('.preview-divider')!;
}

/** jsdom measures every rect as zero, so the drag needs a stated geometry. */
function giveWidth(split: HTMLElement, left: number, right: number): void {
  split.getBoundingClientRect = () =>
    ({ left, right, width: right - left, top: 0, bottom: 0, height: 0 }) as DOMRect;
}

function rectAt(top: number): DOMRect {
  return { top, bottom: top, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
}

/**
 * States where each `data-source-line` element sits, in document order -- jsdom
 * has no layout engine, so every rect it reports is zero and the pane would
 * otherwise measure every anchor at the same place. Call it after a render: the
 * stubs go on the elements that render produced, and the next one replaces them.
 *
 * `tops` are positions in the pane's *content*, and the stub subtracts the
 * pane's scroll position the way a real rect does -- a bounding rect is a screen
 * position, so scrolling the container moves it. A stub that returned a fixed
 * top would make the pane's measurement look wrong when it is right, since the
 * pane subtracts that same scroll back out.
 *
 * The length assertion is what keeps the fixture honest. It fails the moment a
 * document stops producing the elements a case thinks it is describing.
 */
function giveAnchorTops(pane: HTMLElement, tops: number[]): void {
  pane.getBoundingClientRect = () => rectAt(0);
  const elements = [...pane.querySelectorAll<HTMLElement>('[data-source-line]')];
  expect(elements).toHaveLength(tops.length);
  elements.forEach((element, index) => {
    element.getBoundingClientRect = () => rectAt(tops[index]! - pane.scrollTop);
  });
}

beforeEach(() => {
  renderFailure.message = null;
  languageListeners.clear();
  // A partial app.Settings. The pane only reads and writes `window`, and
  // spelling out the other five blocks would assert nothing -- the double cast
  // is what says "deliberately partial" rather than hiding it behind `any`.
  vi.mocked(LoadSettings).mockResolvedValue({
    window: { previewSplitRatio: 0.5 },
  } as unknown as Awaited<ReturnType<typeof LoadSettings>>);
  vi.mocked(SaveSettings).mockResolvedValue(undefined);
});

afterEach(() => {
  // `splice` first, then tear down: a `destroy()` that throws must not leave
  // the rest of the list queued for the next test's afterEach to trip over.
  const [pending, orphaned] = [handles.splice(0), views.splice(0)];
  for (const handle of pending) handle.destroy();
  for (const view of orphaned) view.destroy();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('mountPreview', () => {
  it('adds nothing to the DOM until shown', () => {
    const { split, handle } = mount();
    expect(split.querySelector('.preview-pane')).toBeNull();
    expect(split.querySelector('.preview-divider')).toBeNull();
    handle.destroy();
  });

  it('inserts the divider and pane after the editor area, in that order', () => {
    const { split, handle } = mount();
    handle.show();
    expect(Array.from(split.children).map((el) => el.className)).toEqual([
      'editor-area',
      'preview-divider',
      'preview-pane',
    ]);
    handle.destroy();
  });

  it('removes both again on hide', () => {
    const { split, handle } = mount();
    handle.show();
    handle.hide();
    expect(Array.from(split.children).map((el) => el.className)).toEqual(['editor-area']);
    handle.destroy();
  });

  it('renders the document when shown', () => {
    const { split, handle } = mount('# Heading\n');
    handle.show();
    expect(paneOf(split).querySelector('h1')?.textContent).toBe('Heading');
    handle.destroy();
  });

  /**
   * The skip is what keeps a background document from paying for a render
   * nobody is looking at, and it is also what `main.ts` relies on to make a
   * toggle cost exactly one render.
   */
  it('renders nothing while the active document is not in split mode', () => {
    const { split, handle } = mount('# Heading\n');
    store.setState((prev) => ({
      ...prev,
      documents: prev.documents.map((doc) => ({ ...doc, viewMode: 'source' as const })),
    }));

    handle.show();

    expect(paneOf(split).innerHTML).toBe('');
    handle.destroy();
  });
});

describe('the divider', () => {
  it('is a keyboard-reachable separator', () => {
    const { split, handle } = mount();
    handle.show();
    const divider = dividerOf(split);
    expect(divider.getAttribute('role')).toBe('separator');
    expect(divider.getAttribute('aria-orientation')).toBe('vertical');
    expect(divider.tabIndex).toBe(0);
    handle.destroy();
  });

  it('sizes the pane from the stored ratio', () => {
    const { split, handle } = mount('# One\n', null, 0.3);
    handle.show();
    expect(parseFloat(paneOf(split).style.flexBasis)).toBeCloseTo(30);
    expect(dividerOf(split).getAttribute('aria-valuenow')).toBe('30');
    handle.destroy();
  });

  /**
   * Dragging is inherently mouse-only, so without these the split has a
   * capability no keyboard user can reach.
   */
  it('grows the pane by 5% on ArrowLeft and shrinks it on ArrowRight', () => {
    const { split, handle } = mount();
    handle.show();
    const divider = dividerOf(split);

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
    expect(store.getState().previewSplitRatio).toBeCloseTo(0.55);
    expect(parseFloat(paneOf(split).style.flexBasis)).toBeCloseTo(55);
    // The whole point of a splitter reporting its position is that it keeps
    // reporting it. Without this the attribute could be set once at show() and
    // frozen for the session with every other assertion here still passing.
    expect(divider.getAttribute('aria-valuenow')).toBe('55');

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(store.getState().previewSplitRatio).toBeCloseTo(0.45);

    handle.destroy();
  });

  it('stops at the far edge rather than collapsing either side', () => {
    const { split, handle } = mount();
    handle.show();
    const divider = dividerOf(split);

    for (let i = 0; i < 20; i += 1) {
      divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
    }

    expect(store.getState().previewSplitRatio).toBeCloseTo(0.85);
    handle.destroy();
  });

  it('leaves an unrelated key alone', () => {
    const { split, handle } = mount();
    handle.show();

    dividerOf(split).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }),
    );

    expect(store.getState().previewSplitRatio).toBeCloseTo(0.5);
    handle.destroy();
  });

  it('resizes on drag, measuring the pane from the right edge', () => {
    const { split, handle } = mount();
    handle.show();
    giveWidth(split, 0, 1000);

    dividerOf(split).dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 700 }));

    expect(store.getState().previewSplitRatio).toBeCloseTo(0.3);
    expect(parseFloat(paneOf(split).style.flexBasis)).toBeCloseTo(30);
    handle.destroy();
  });

  it('stops following the mouse once the button is released', () => {
    const { split, handle } = mount();
    handle.show();
    giveWidth(split, 0, 1000);

    dividerOf(split).dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 700 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200 }));

    expect(store.getState().previewSplitRatio).toBeCloseTo(0.3);
    handle.destroy();
  });

  it('persists the ratio once, after the drag goes quiet', async () => {
    vi.useFakeTimers();
    const { split, handle } = mount();
    handle.show();
    giveWidth(split, 0, 1000);

    dividerOf(split).dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    for (const x of [700, 690, 680]) {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: x }));
    }
    window.dispatchEvent(new MouseEvent('mouseup'));

    await vi.advanceTimersByTimeAsync(299);
    expect(SaveSettings).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2);
    expect(SaveSettings).toHaveBeenCalledTimes(1);
    expect(vi.mocked(SaveSettings).mock.calls[0]![0].window.previewSplitRatio).toBeCloseTo(0.32);

    handle.destroy();
  });
});

/**
 * Preview-only mode (design §4.27). Two modes now put the pane on screen, and
 * every other test in this file mounts a `'split'` document -- so reverting the
 * pane's guards to `viewMode === 'split'` left all fifty test files green when
 * it was measured. That is the gap these two close: without them the predicate
 * is tested and the wiring is not, which in the app is a pane that mounts,
 * sizes itself, and stays blank.
 */
describe('preview-only mode', () => {
  it('renders for a document whose mode is preview rather than split', () => {
    const { split, handle } = mount('# One\n', null, 0.5, true, 'preview');
    handle.show();

    expect(paneOf(split).querySelectorAll('h1')).toHaveLength(1);
    handle.destroy();
  });

  /**
   * The other half of the same guard: a mode that shows no pane must still
   * render nothing. An implementation that asked "is this mode not source?"
   * would pass the case above and quietly start rendering for `'live'`, which
   * is reserved for SPEC §7.1 and renders identically to source until then.
   */
  it('renders nothing for a document in live mode', () => {
    const { split, handle } = mount('# One\n', null, 0.5, true, 'live');
    handle.show();

    expect(paneOf(split).querySelectorAll('h1')).toHaveLength(0);
    handle.destroy();
  });
});

describe('render triggers', () => {
  /**
   * Asserted through real edits rather than by calling an internal helper:
   * what matters is that three keystrokes produce one render.
   */
  it('renders once for a burst of keystrokes, after the quiet period', () => {
    const { split, view, handle } = mount('# One\n');
    handle.show();
    vi.useFakeTimers();
    const pane = paneOf(split);

    type(view, '\n\n## Two\n');
    type(view, '\n## Three\n');
    type(view, '\n## Four\n');

    // Nothing yet: the pane still shows only the initial render.
    expect(pane.querySelectorAll('h2')).toHaveLength(0);

    vi.advanceTimersByTime(149);
    expect(pane.querySelectorAll('h2')).toHaveLength(0);

    vi.advanceTimersByTime(2);
    expect(pane.querySelectorAll('h2')).toHaveLength(3);
    handle.destroy();
  });

  /**
   * A tab switch is not debounced -- there is no burst to absorb, and 150 ms
   * of the outgoing document still on screen would read as a stutter.
   */
  it('renders the incoming document immediately on a tab switch', () => {
    const { split, handle } = mount('# One\n');
    handle.show();
    vi.useFakeTimers();
    store.setState((prev) => ({
      ...prev,
      documents: [...prev.documents, splitDoc('b', '# Two\n')],
    }));

    store.setState((prev) => activateDocument(prev, 'b'));

    expect(paneOf(split).querySelector('h1')?.textContent).toBe('Two');
    handle.destroy();
  });

  it('re-renders when a language grammar finishes loading', () => {
    const { split, view, handle } = mount('# One\n');
    handle.show();
    type(view, '\n## Two\n');

    for (const listener of languageListeners) listener();

    // Immediate, with no timer advanced: the fence it repaints is already on
    // screen unhighlighted.
    expect(paneOf(split).querySelectorAll('h2')).toHaveLength(1);
    handle.destroy();
  });
});

describe('a renderer that throws', () => {
  it('replaces the content with the message rather than leaving a stale render', () => {
    const { split, view, handle } = mount('# Heading\n');
    handle.show();
    expect(paneOf(split).querySelector('h1')).not.toBeNull();
    vi.useFakeTimers();

    renderFailure.message = 'parser exploded';
    type(view, 'more\n');
    vi.advanceTimersByTime(200);

    const pane = paneOf(split);
    expect(pane.querySelector('.preview-error')?.textContent).toBe('parser exploded');
    expect(pane.querySelector('h1')).toBeNull();
    handle.destroy();
  });
});

describe('local images', () => {
  // The folder rides in the URL rather than being published to Go ahead of the
  // render, which is what makes this assertion worth making here: it is the
  // whole chain -- the active document's `filePath`, through `documentDirOf`,
  // into the `dir=` the handler will resolve against -- in one string.
  it('resolves them against the active document’s folder', () => {
    const { split, handle } = mount('![a](pic.png)\n', 'C:\\notes\\post.md');
    handle.show();

    expect(paneOf(split).querySelector('img')?.getAttribute('src')).toBe(
      '/__hashpad/asset?dir=C%3A%5Cnotes&path=pic.png&key=',
    );
    handle.destroy();
  });

  /**
   * `documentDirOf` answers `''` for a document with no folder; `RenderContext`
   * spells that `null`. Without the mapping every local image in a *saved*
   * document would show this placeholder instead.
   */
  it('shows the placeholder when the document has never been saved', () => {
    const { split, handle } = mount('![a](pic.png)\n', null);
    handle.show();

    const pane = paneOf(split);
    expect(pane.querySelector('img')).toBeNull();
    expect(pane.querySelector('.preview-image-placeholder')?.textContent).toContain(
      'Local image unavailable',
    );
    handle.destroy();
  });
});

/**
 * What jsdom can and cannot say about this. CodeMirror's *height map* works
 * here -- it estimates line heights rather than measuring them -- so
 * `lineBlockAt`/`lineBlockAtHeight` return real numbers and the editor half of
 * the mapping is genuinely exercised. Nothing else about layout is: every rect
 * is zero and `documentTop` is zero at any scroll position, so the pane's
 * anchor tops and the editor's screen geometry are both stated by the helpers
 * above. What that buys is the arithmetic and the wiring; what it cannot show is
 * that the numbers a real browser reports are the ones assumed here. Only a real
 * build can (see docs/testing.md).
 */
describe('scroll sync', () => {
  /**
   * Line 1 renders to *two* elements -- markdown-it stamps the blockquote and
   * the paragraph inside it with the same line -- and line 3 is the second
   * paragraph. Line 2 is blank and has no element of its own.
   */
  const NESTED = '> quoted\n\npara\n';
  /** In document order: the blockquote, its paragraph, the second paragraph. */
  const TOPS = [0, 12, 600];
  /** Where the editor's scroller sits down the window, once the chrome is above it. */
  const SCROLLER_TOP = 100;
  /** An arbitrary position the editor is already at, so "it moved" isn't enough. */
  const PRIOR_SCROLL = 37;

  function blockTopOf(view: EditorView, line: number): number {
    return view.lineBlockAt(view.state.doc.line(line).from).top;
  }

  /**
   * Gives the editor's scroller the geometry a real one has, and takes it away
   * again: `documentTop` is where the document's origin sits on screen, which is
   * the scroller's own screen top less how far it has been scrolled. jsdom
   * reports both as zero, and zero is exactly the arrangement in which mixing
   * scroll coordinates with screen ones happens to give the right answer -- so a
   * test that left them at zero could not tell the two conversions apart.
   *
   * Removed again immediately: CodeMirror's own measure phase runs on an
   * animation frame and must not be handed this fiction.
   */
  function placeScroller(view: EditorView, scrolledBy: number): () => void {
    view.scrollDOM.scrollTop = scrolledBy;
    view.scrollDOM.getBoundingClientRect = () => rectAt(SCROLLER_TOP);
    Object.defineProperty(view, 'documentTop', {
      value: SCROLLER_TOP - scrolledBy,
      configurable: true,
    });
    return () => {
      Reflect.deleteProperty(view.scrollDOM, 'getBoundingClientRect');
      Reflect.deleteProperty(view, 'documentTop');
    };
  }

  function scrollEditorToLine(view: EditorView, line: number): void {
    const restore = placeScroller(view, blockTopOf(view, line));
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restore();
  }

  function scrollPaneTo(view: EditorView, pane: HTMLElement, top: number): void {
    const restore = placeScroller(view, PRIOR_SCROLL);
    pane.scrollTop = top;
    pane.dispatchEvent(new Event('scroll'));
    restore();
  }

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  }

  function mountSynced(syncScroll = true) {
    const mounted = mount(NESTED, null, 0.5, syncScroll);
    mounted.handle.show();
    giveAnchorTops(paneOf(mounted.split), TOPS);
    return mounted;
  }

  it('scrolls the preview to where the editor’s top line rendered', () => {
    const { split, view } = mountSynced();

    scrollEditorToLine(view, 3);

    expect(paneOf(split).scrollTop).toBe(600);
  });

  /**
   * Two things at once, both of which have exactly one right answer. Line 2 has
   * no element, so its position is interpolated between the anchors at lines 1
   * and 3 -- 300, not the 375 a proportional mapping of 4 source lines onto
   * 600px would give. And the anchor for line 1 is the blockquote at 0, not the
   * paragraph nested inside it at 12: keeping both would put this at 306.
   */
  it('interpolates a line with no element of its own', () => {
    const { split, view } = mountSynced();

    scrollEditorToLine(view, 2);

    expect(paneOf(split).scrollTop).toBeCloseTo(300);
  });

  it('scrolls the editor to the line the preview is showing', () => {
    const { split, view } = mountSynced();

    scrollPaneTo(view, paneOf(split), 300);

    // Halfway down the anchored range is line 2, and the editor lands on it
    // regardless of where it happened to be scrolled to before.
    expect(view.scrollDOM.scrollTop).toBe(blockTopOf(view, 2));
  });

  /**
   * The anchors describe the last render, and typing leaves that up to a
   * debounce behind the view -- so between a deletion and the render that
   * follows it, the anchors name lines the editor's document no longer has.
   * `doc.line` throws for a line that isn't there, and an uncaught throw in a
   * scroll handler takes the sync down with it.
   */
  it('clamps to the document when the anchors outlive the lines they name', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);
    vi.useFakeTimers();

    // A real edit that shortens the document, with its render still queued: the
    // pane is still showing -- and still measuring -- the four-line version.
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'x' } });
    scrollPaneTo(view, pane, 600);

    // The anchors say "line 3" and the document has one line, so the honest
    // answer is the *end* of what remains, not the top of it. The fractional
    // mapping lands at the bottom of line 1; the earlier whole-line version
    // snapped to `blockTopOf(view, 1)`, i.e. it threw the editor back to the top
    // of the document whenever the preview was scrolled past stale content --
    // a visible jump in the wrong direction.
    //
    // What actually has to hold is that it stays inside the document and does
    // not throw: `doc.line()` raises for anything outside it, and this runs in a
    // scroll handler where a throw takes the sync down with it.
    const lastLine = view.state.doc.lines;
    const bottom = view.lineBlockAt(view.state.doc.line(lastLine).from);
    expect(view.scrollDOM.scrollTop).toBeGreaterThanOrEqual(blockTopOf(view, 1));
    expect(view.scrollDOM.scrollTop).toBeLessThanOrEqual(bottom.top + bottom.height);
    expect(view.scrollDOM.scrollTop).toBe(bottom.top + bottom.height);
  });

  /**
   * A render can produce no anchors at all: markdown-it's `html_block` renderer
   * emits the block verbatim and drops the attribute the source-line rule set on
   * it, so a document of raw HTML has scrollable height and nothing to map
   * against.
   *
   * With no mapping the sync stands aside, in **both** directions. It has to be
   * both: `offsetForLine` and `lineForOffset` each answer 0 for an empty list, so
   * acting on that would send the pane to the top on every editor scroll and the
   * editor to line 1 on every preview scroll -- the two of them fighting over the
   * top of a document neither can map. An earlier version of this test asserted
   * that yanking-to-line-1 behaviour as if it were the requirement; the clamp it
   * was really pinning (`Math.max(estimate, 1)`, which stops `doc.line(0)`
   * throwing inside a scroll handler) is now covered by the mutation table
   * instead, since this path no longer reaches it.
   */
  it('leaves both scrollers alone when the render produced no anchors at all', () => {
    const mounted = mount('<div>plain</div>\n');
    mounted.handle.show();
    const pane = paneOf(mounted.split);
    giveAnchorTops(pane, []);

    // `PRIOR_SCROLL` is where `scrollPaneTo`'s own geometry setup leaves the
    // editor, so finding it still there is what "the handler did not touch it"
    // looks like. Reading a baseline before the call would read 0 and prove
    // nothing about the handler.
    scrollPaneTo(mounted.view, pane, 300);
    expect(mounted.view.scrollDOM.scrollTop).toBe(PRIOR_SCROLL);

    // Line 2, not 3: this fixture is a two-line document, and `blockTopOf`
    // throws for a line it does not have before the handler is even reached.
    scrollEditorToLine(mounted.view, 2);
    expect(pane.scrollTop).toBe(300);
  });

  /**
   * The ways the mapping goes stale *without* a render, and so without anything
   * else clearing the measurement cache. Each one leaves the anchor list
   * describing a layout that no longer exists, and the pane then scrolls to the
   * wrong place until the next keystroke happens to re-render.
   *
   * All three are asserted the same way: measure once, then change the world,
   * then hand over *different* geometry and check the sync uses the new numbers.
   * Re-stubbing alone proves nothing — a stale cache would keep answering 600
   * whatever the DOM now says.
   */
  describe('invalidating the measurement cache', () => {
    /**
     * Measures the anchors, then re-stubs them 100px higher and re-syncs.
     *
     * The `nextFrame()` is not incidental: the first sync leaves the loop guard
     * set until its animation frame runs, so a second sync in the same tick is
     * suppressed as an echo and the pane would hold 600 whether the cache was
     * cleared or not. Without the wait these tests fail against correct code.
     */
    async function expectRemeasured(
      mounted: ReturnType<typeof mountSynced>,
      // Async-capable: a diagram finishing is a settled promise rather than an
      // event, so that case needs a turn before the anchors are gone. The four
      // synchronous callers return `undefined`, which `await` passes straight
      // through.
      disturb: () => void | Promise<void>,
    ): Promise<void> {
      const pane = paneOf(mounted.split);
      scrollEditorToLine(mounted.view, 3);
      expect(pane.scrollTop).toBe(600);
      await nextFrame();

      await disturb();
      giveAnchorTops(pane, [0, 12, 500]);
      scrollEditorToLine(mounted.view, 3);

      expect(pane.scrollTop).toBe(500);
    }

    // Narrowing the pane rewraps its text and rescales its images. A drag never
    // renders: the pane's subscription selects the active `Document` and a ratio
    // write hands back the same object, so the store does not notify.
    it('re-measures after the divider moves', async () => {
      const mounted = mountSynced();
      await expectRemeasured(mounted, () => {
        dividerOf(mounted.split).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }),
        );
      });
    });

    it('re-measures after the window resizes', async () => {
      const mounted = mountSynced();
      await expectRemeasured(mounted, () => {
        window.dispatchEvent(new Event('resize'));
      });
    });

    /**
     * An image reserves no height until it decodes — `rules/images.ts` emits no
     * `width`/`height` — so everything below one shifts when it arrives. That is
     * the headline case for this whole feature, not an edge case: a tall image is
     * the reason the sync is line-anchored rather than proportional.
     *
     * `load` does not bubble from an `<img>`, so the listener is on the capture
     * phase; dispatching a bubbling event here would pass even without it.
     */
    it('re-measures when an image finishes loading', async () => {
      const mounted = mountSynced();
      await expectRemeasured(mounted, () => {
        const image = document.createElement('img');
        paneOf(mounted.split).append(image);
        image.dispatchEvent(new Event('load'));
      });
    });

    /**
     * **The fifth way, and the only one with no event behind it.**
     *
     * A diagram is placeholder text until Mermaid finishes with it, and then it
     * is a picture — a height change of the same order as the tall image above,
     * arriving hundreds of milliseconds after the render that created it. An
     * `<img>` announces itself with `load`; **inserting an `<svg>` announces
     * nothing at all**, so the promise settling is the only signal there is.
     *
     * Without this, opening a document with a diagram and scrolling straight
     * away measures the placeholders and keeps that mapping until the next
     * keystroke. Found by asking whether the checkpoint was finished rather
     * than by any check, which is why it has one now.
     */
    it('re-measures when a diagram finishes drawing', async () => {
      let settle!: () => void;
      deferDiagrams = {
        promise: new Promise<void>((resolve) => {
          settle = resolve;
        }),
        resolve: () => {
          settle();
        },
      };

      const mounted = mountSynced();
      await expectRemeasured(mounted, async () => {
        deferDiagrams!.resolve();
        // One turn, so the `.finally` that clears the anchors has run.
        await Promise.resolve();
      });

      deferDiagrams = null;
    });

    /**
     * The fourth way, and the only one where the *editor* is what moved.
     *
     * The anchor list is not purely a description of the preview: `endpoints`
     * reads `view.contentHeight` to work out the last source line that can sit at
     * the top of the editor's viewport, and every measured anchor past that line
     * is then discarded. So an editor reflow invalidates the list, and none of
     * the three above notices one.
     *
     * Word wrap toggling is the reason this test exists -- it switches the editor
     * between one visual line per source line and many, which is the largest
     * `contentHeight` change the app can produce -- but zoom does it too, and so
     * does CodeMirror simply replacing its own estimate for the unrendered tail
     * with real geometry, which needs no user action at all.
     *
     * Asserted through the shared helper rather than through `endpoints`: jsdom
     * reports every scroll dimension as 0, so `endpoints` returns nothing here
     * and only the cache contract is observable. What the helper pins is exactly
     * the fix -- that a changed editor height re-reads the DOM.
     */
    it('re-measures after the editor reflows', async () => {
      const mounted = mountSynced();
      onTestFinished(() => {
        Reflect.deleteProperty(mounted.view, 'contentHeight');
      });

      await expectRemeasured(mounted, () => {
        Object.defineProperty(mounted.view, 'contentHeight', {
          value: mounted.view.contentHeight + 500,
          configurable: true,
        });
      });
    });
  });

  /**
   * The bug the owner reported: "the side in focus is smooth, the other one is
   * really choppy and jumps a lot, and not to the same text".
   *
   * A wheel or a drag fires several scroll events per frame. The first guard was
   * a single boolean that blocked *any* sync until the next animation frame, so
   * it let one event through and dropped the rest -- the follower moved at best
   * once a frame, from whichever source position happened to land after a frame
   * boundary, which is precisely a lurch to the wrong place rather than a track.
   *
   * No `nextFrame()` between these two on purpose: that is the whole point.
   */
  it('follows every scroll in a burst, not just the first of each frame', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    scrollEditorToLine(view, 3);
    expect(pane.scrollTop).toBe(600);

    scrollEditorToLine(view, 1);
    expect(pane.scrollTop).toBe(0);

    scrollEditorToLine(view, 3);
    expect(pane.scrollTop).toBe(600);
  });

  /** The same, in the other direction -- the symptom was symmetric. */
  it('follows a burst of preview scrolls too', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    scrollPaneTo(view, pane, 600);
    const atLine3 = view.scrollDOM.scrollTop;

    scrollPaneTo(view, pane, 0);
    expect(view.scrollDOM.scrollTop).not.toBe(atLine3);
  });

  /**
   * The other half of the owner's report: "when I scroll to about a third of the
   * way and then scroll one more pixel, the preview jumps all the way down and
   * won't budge until I scroll back".
   *
   * `lineBlockAtHeight` answers a *block*, so mapping through a whole line
   * number made every scroll position inside one line produce the identical
   * answer -- no movement at all -- and crossing the boundary move the preview by
   * that line's entire rendered height in one step. Both symptoms, one cause.
   *
   * Scrolling by a fraction of a line here must move the preview by the
   * corresponding fraction, not by nothing and not by everything.
   */
  it('moves the preview for a scroll of less than one line', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    const top = blockTopOf(view, 1);
    const lineHeight = blockTopOf(view, 3) - top;
    expect(lineHeight, 'fixture must span more than one block').toBeGreaterThan(0);

    const restoreA = placeScroller(view, top);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restoreA();
    const before = pane.scrollTop;

    // A quarter of the way into the first block -- well short of a line.
    const restoreB = placeScroller(view, top + lineHeight / 4);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restoreB();

    expect(pane.scrollTop).toBeGreaterThan(before);
    // And it is a *fraction* of the way, not a jump to the next anchor.
    expect(pane.scrollTop).toBeLessThan(600);
  });

  /**
   * The dead zones at the two ends, which is what "it jumps all the way down and
   * won't budge until I scroll back" actually was.
   *
   * Measured anchors are element *tops*, so the last one is the last block's
   * top, while the editor stops scrolling a screenful before its own last line.
   * Each side therefore had a range at the end where its scroll position kept
   * moving and the mapped value did not. Scroll into one and the follower pins;
   * back out and it releases.
   *
   * This needs a document long enough for the editor to genuinely scroll --
   * `lineBlockAtHeight` clamps to the document, so a three-line fixture reports
   * the same block for every height past its end and would pass vacuously.
   * jsdom estimates 14px a line, so 40 paragraphs is roughly 1100px of content
   * against a 200px viewport.
   */
  it('keeps moving the preview through the tail of a long document', () => {
    const NL = String.fromCharCode(10);
    const paragraphs = Array.from({ length: 40 }, (_, i) => 'para ' + i).join(NL + NL);
    const mounted = mount(paragraphs + NL);
    mounted.handle.show();
    const pane = paneOf(mounted.split);
    const view = mounted.view;

    // One anchor per paragraph, 50px apart in the rendered pane.
    const tops = Array.from({ length: 40 }, (_, i) => i * 50);
    giveAnchorTops(pane, tops);

    const PANE_VIEWPORT = 400;
    Object.defineProperty(pane, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(pane, 'clientHeight', { value: PANE_VIEWPORT, configurable: true });
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 200, configurable: true });
    // The scroller's own scroll range, which is what `endpoints` measures --
    // deliberately *not* `view.contentHeight`. That was the bug: contentHeight is
    // CodeMirror's estimate for unrendered lines, and pinning the pane's end to
    // an estimate put the saturation anchor on a line the editor could not
    // reach. jsdom reports scrollHeight as 0, so it has to be stubbed here, and
    // stubbing it consistently with clientHeight is what makes this fixture
    // model the relationship the real scroller has.
    Object.defineProperty(view.scrollDOM, 'scrollHeight', {
      value: view.contentHeight,
      configurable: true,
    });

    const editorMax = view.contentHeight - 200;
    expect(editorMax, 'fixture must give the editor room to scroll').toBeGreaterThan(200);

    const scrollEditorTo = (y: number): number => {
      const restore = placeScroller(view, y);
      view.scrollDOM.dispatchEvent(new Event('scroll'));
      restore();
      return pane.scrollTop;
    };

    // Three positions across the last third, where the last measured anchor
    // (1950) is already behind us and the old mapping had nothing left to say.
    const a = scrollEditorTo(editorMax * 0.7);
    const b = scrollEditorTo(editorMax * 0.85);
    const c = scrollEditorTo(editorMax);

    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    // And the end of the editor is the end of the pane, not a screenful short.
    expect(c).toBe(2400 - PANE_VIEWPORT);

    // **No test distinguishes which of the two anchor lists the scroll path
    // uses**, and that is measured: swapping `anchorOffsets` for `lineOffsets`
    // here leaves the suite green. In this fixture the two answer within about
    // 20px of each other just before the end, and forcing them apart means a
    // fixture built around the difference rather than around the behaviour.
    // Left as it is: the names and their doc comments are what keep the two
    // apart, the reported bug (the *caret* using the scroll list) is pinned, and
    // the end itself is clamped live regardless of either list.
  });

  /**
   * The saturation anchor comes from the **scroller's measured range**, not from
   * `view.contentHeight`.
   *
   * `contentHeight` is CodeMirror's estimate for lines outside the rendered
   * viewport, and when it overestimates, the anchor names a line the editor can
   * never scroll to. Every measured anchor past that line is discarded, so
   * whatever sits in the gap becomes unreachable in the pane -- the owner
   * reported a tall image at the end of a document leaving the preview 2311px
   * short of its own bottom, and only when scrolled gradually, because a single
   * jump rebuilt the anchors at a moment the estimate happened to be right.
   *
   * The fixture makes the two disagree on purpose: the scroller can reach less
   * than `contentHeight` claims. Stubbing them equal -- which the test above does
   * -- cannot tell the two implementations apart.
   *
   * Verified for real in `frontend/harness/scrollsync.html`; jsdom reports every
   * scroll dimension as 0, so all of this geometry is stubbed and only the
   * arithmetic is under test here.
   */
  it('pins the pane to its end using the scroller range, not the height estimate', () => {
    const NL = String.fromCharCode(10);
    const paragraphs = Array.from({ length: 40 }, (_, i) => 'para ' + i).join(NL + NL);
    const mounted = mount(paragraphs + NL);
    mounted.handle.show();
    const pane = paneOf(mounted.split);
    const view = mounted.view;

    giveAnchorTops(
      pane,
      Array.from({ length: 40 }, (_, i) => i * 50),
    );

    const PANE_VIEWPORT = 400;
    Object.defineProperty(pane, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(pane, 'clientHeight', { value: PANE_VIEWPORT, configurable: true });
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 200, configurable: true });

    // The editor can reach 300px *less* than `contentHeight` implies. Reading the
    // estimate instead would put the saturation anchor 300px of document past
    // anything the editor can show.
    const OVERESTIMATE = 300;
    Object.defineProperty(view.scrollDOM, 'scrollHeight', {
      value: view.contentHeight - OVERESTIMATE,
      configurable: true,
    });

    const editorMax = view.contentHeight - OVERESTIMATE - 200;
    expect(editorMax, 'fixture must give the editor room to scroll').toBeGreaterThan(200);

    const scrollTo = (y: number): number => {
      const restore = placeScroller(view, y);
      view.scrollDOM.dispatchEvent(new Event('scroll'));
      restore();
      return pane.scrollTop;
    };

    // Saturating *early* is the mirror of the reported bug -- the pane pins at
    // its end while the editor still has room, which is the dead zone commit
    // 989b954 removed. Both halves are asserted, because an anchor placed too
    // early still satisfies "reaches the end" on its own.
    // 50px, not 200: the fixture's scroller sits 100px down the page, so a slip
    // that measured the far end from the wrong origin shifts saturation by that
    // much, and a probe further back than 100px cannot see it. Deterministic --
    // every dimension in this fixture is stubbed.
    expect(scrollTo(editorMax - 50)).toBeLessThan(2400 - PANE_VIEWPORT);
    expect(scrollTo(editorMax)).toBe(2400 - PANE_VIEWPORT);
  });

  /**
   * **The editor's end is the pane's end, decided live rather than looked up.**
   *
   * `endpoints` places an anchor meant to do this, and it is only as good as the
   * moment it was measured. The anchor list is cached on `view.contentHeight`,
   * which says nothing about the *pane* -- so a pane that grows without firing
   * `load` or `resize` leaves the cached endpoint pointing at a `paneMax` that no
   * longer exists, and the pane stops short of its own end.
   *
   * That is the owner's bug (a tall image at the end, 2311px unreachable) and it
   * came back the moment `alignToCaret` gave the cache a second chance to be
   * built at an awkward moment. Fixing the anchor's *input* was necessary and not
   * sufficient; reading both maxima at the moment of the scroll is what makes the
   * end unconditional.
   *
   * The fixture grows the pane behind the cache's back on purpose. An earlier
   * version simply scrolled to the end with consistent numbers, and could not
   * fail: the cached endpoint anchor reached `paneMax` on its own, so deleting
   * the live clamp changed nothing.
   */
  it('puts the pane at its end even when the cached anchors disagree', () => {
    const NL = String.fromCharCode(10);
    const mounted = mount(Array.from({ length: 8 }, (_, i) => 'para ' + i).join(NL + NL) + NL);
    mounted.handle.show();
    const pane = paneOf(mounted.split);
    const view = mounted.view;

    giveAnchorTops(
      pane,
      Array.from({ length: 8 }, (_, i) => i * 20),
    );
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(pane, 'clientHeight', { value: 400, configurable: true });

    // Measured while the pane is short -- the state a list built before a tall
    // image decoded is in.
    Object.defineProperty(pane, 'scrollHeight', { value: 2000, configurable: true });
    const settle = placeScroller(view, 500);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    settle();

    // The image arrives. No `load` here, and `contentHeight` is unchanged, so
    // nothing invalidates the cache: the endpoint anchor still says 1600.
    Object.defineProperty(pane, 'scrollHeight', { value: 5000, configurable: true });

    const restore = placeScroller(view, 1000);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restore();

    expect(pane.scrollTop).toBe(5000 - 400);
  });

  /**
   * Caret -> preview, the hybrid the owner asked for: the caret's line lands at
   * the same height in the pane as it occupies in the editor.
   *
   * An *addition* to scroll sync, never a replacement -- design §4.17 rejected
   * driving the whole mapping from the caret, because the caret does not move
   * when you use the wheel, so the other pane would freeze during ordinary
   * scrolling. The two gestures keep separate mappings and the last one wins.
   *
   * The store update is explicit here because `mount` builds its view from a
   * plain `EditorState`, without the update listener that publishes the caret
   * line in the real app (`editor/extensions.ts`'s `publishStatus`). Dispatching
   * the selection alone would move the caret and notify nobody.
   */
  describe('caret alignment', () => {
    const CARET_WITHIN_VIEWPORT = 120;

    /**
     * The view is built with the real `buildExtensions`, so its update listener
     * publishes the caret line to the store exactly as the app does -- moving the
     * selection is the whole trigger, and nothing needs to be published by hand.
     * The first version of this suite did publish by hand, and got a false
     * failure for it: the dispatch had already run the alignment, before the
     * geometry stubs were in place.
     */
    function mountWithCaret(syncScroll = true) {
      const NL = String.fromCharCode(10);
      const mounted = mount(
        Array.from({ length: 8 }, (_, i) => 'para ' + i).join(NL + NL) + NL,
        null,
        0.5,
        syncScroll,
      );
      mounted.handle.show();
      const pane = paneOf(mounted.split);
      // Anchors 100px apart, so the expected position is arithmetic rather than
      // whatever jsdom's zero-height layout would report.
      giveAnchorTops(
        pane,
        Array.from({ length: 8 }, (_, i) => i * 100),
      );
      Object.defineProperty(pane, 'scrollHeight', { value: 5000, configurable: true });
      Object.defineProperty(pane, 'clientHeight', { value: 400, configurable: true });

      // Where the caret sits inside the editor's viewport. jsdom reports every
      // rect as zero, so both ends of that subtraction are stubbed -- and before
      // any dispatch, because the dispatch is what runs the alignment.
      mounted.view.coordsAtPos = () => rectAt(SCROLLER_TOP + CARET_WITHIN_VIEWPORT);
      mounted.view.scrollDOM.getBoundingClientRect = () => rectAt(SCROLLER_TOP);

      return { ...mounted, pane };
    }

    function caretToLine(view: EditorView, line: number): void {
      view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
    }

    it('puts the caret’s line at the same height in the pane', () => {
      const { view, pane } = mountWithCaret();

      // Line 5 is the third paragraph -- blank lines between -- so the third
      // anchor, at 200.
      caretToLine(view, 5);

      expect(pane.scrollTop).toBe(200 - CARET_WITHIN_VIEWPORT);
    });

    /**
     * Near the top of a document the caret can sit lower in the editor's
     * viewport than its line sits in the pane -- matching the two would mean
     * scrolling the pane above its own top, which is not a place. Seen in the
     * harness: with the caret on line 21 the pane wanted -51 and correctly
     * stayed at 0.
     *
     * The clamp is not cosmetic. `writeTo` skips an assignment that changes
     * nothing by comparing against `scrollTop`, and an out-of-range value never
     * equals the clamped `scrollTop` a browser produces -- so writing one arms
     * the echo guard for an echo that never arrives, and the guard then eats the
     * user's next real scroll.
     *
     * **No test distinguishes the clamp**, and that is measured rather than
     * assumed: removing it leaves this suite green. jsdom clamps `scrollTop`
     * itself, so the position lands at 0 either way, and its scroll-event
     * behaviour on a clamped assignment does not reproduce the echo-guard
     * consequence either -- an assertion on that was tried and was equally
     * green. The clamp stays because the reasoning above is about a real
     * browser; this test pins the intent, not the mechanism.
     */
    it('does not try to scroll the pane above its top', () => {
      const { view, pane } = mountWithCaret();

      // Line 1 is the first anchor, at 0, while the caret sits 120px down the
      // editor's viewport -- so matching them would need a scroll of -120.
      caretToLine(view, 1);

      expect(pane.scrollTop).toBe(0);
    });

    /**
     * **A line in the last screenful is where it is, not at the bottom.**
     *
     * The scroll mapping deliberately discards every anchor past the last line
     * that can sit at the top of the editor and substitutes one saying
     * `paneMax` -- that is what makes the two ends agree. Asking that list
     * "where is line 15?" therefore answers "the very bottom", which is right
     * for a scroll and wrong for a caret.
     *
     * Reported by the owner: with a tall image at the end, clicking a line near
     * the bottom nudged the preview slightly *upward* from the end and landed on
     * the wrong text -- `paneMax` minus the caret's height in the viewport. The
     * caret reads its own list of raw measured positions now.
     *
     * The editor's scroll range is deliberately tiny, so the last line it can
     * put at the top of its viewport is well before the end of the document and
     * the two lists genuinely disagree about line 15. A first version left the
     * range large, `endLine` landed past the last anchor, both lists agreed, and
     * the test could not fail -- which mutation testing said before this comment
     * did.
     */
    it('aligns to where a line really is, past the scroll mapping’s end', () => {
      const { view, pane } = mountWithCaret();
      Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 300, configurable: true });
      // Pins `documentTop` against the stubbed rect, so the far-end height is
      // arithmetic rather than whatever jsdom left on the view.
      placeScroller(view, 0);

      // Line 15 is the eighth paragraph -- the last anchor, measured at 700 --
      // and it is past anything the editor can scroll to the top.
      caretToLine(view, 15);

      expect(pane.scrollTop).toBe(700 - CARET_WITHIN_VIEWPORT);
    });

    /** It is scroll sync, so the setting that turns scroll sync off turns it off. */
    it('does nothing when sync scroll is off', () => {
      const { view, pane } = mountWithCaret(false);
      pane.scrollTop = 0;

      caretToLine(view, 5);

      expect(pane.scrollTop).toBe(0);
    });

    /**
     * Moving along a line changes the column and the counts, never the line, and
     * re-aligning for that would be work with no visible result. The store
     * compares the selected value, so this must not even notify.
     */
    it('ignores a move within the same line', () => {
      const { view, pane } = mountWithCaret();
      caretToLine(view, 5);
      const settled = pane.scrollTop;
      pane.scrollTop = settled + 37;

      const line = view.state.doc.line(5);
      view.dispatch({ selection: { anchor: line.from + 2 } });

      expect(pane.scrollTop).toBe(settled + 37);
    });

    /**
     * A background document must not move a pane nobody is looking at. The pane
     * outlives a tab switch, so "the pane exists" is not the same question as
     * "this document is the one being previewed".
     */
    it('does nothing for a document that is not in split view', () => {
      const { view, pane } = mountWithCaret();
      caretToLine(view, 5);
      const settled = pane.scrollTop;

      store.setState((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) => ({ ...doc, viewMode: 'source' as const })),
      }));
      caretToLine(view, 7);

      expect(pane.scrollTop).toBe(settled);
    });

    /**
     * The caret is an *addition* to scroll sync, so it must not have taken the
     * wheel's job: a scroll changes neither the document nor the selection, so
     * the caret subscription cannot fire for one, and the top-line mapping is
     * what answers.
     */
    it('leaves plain scrolling to the top-line mapping', () => {
      const { view, pane } = mountWithCaret();
      caretToLine(view, 5);

      const restore = placeScroller(view, 0);
      view.scrollDOM.dispatchEvent(new Event('scroll'));
      restore();

      // Line 1 sits at anchor 0, and scrolling put the editor at its top -- so
      // the pane follows the *top line*, not the caret still sitting on line 5.
      expect(pane.scrollTop).toBe(0);
    });
  });

  /**
   * A height that lands outside the block CodeMirror hands back must still map
   * to a position *inside* that block.
   *
   * This is reachable in the real editor two ways: past the end of the document,
   * and -- the one that matters -- inside an estimated **gap block**. CodeMirror
   * measures only the rendered viewport; beyond it the height map answers with a
   * single block standing in for dozens of lines. `height` then sits outside the
   * block that comes back, the ratio stops being a fraction (measured at 40.9 on
   * a three-line document), and the mapped line is one the document never had.
   * Worse, it moves discontinuously, because the estimate being divided by is
   * replaced with real geometry as the viewport renders. That is the jump.
   *
   * `lineBlockAtHeight` is stubbed because jsdom's height map has no gap blocks
   * to produce naturally -- and a first version of this test scrolled to an
   * absurd height instead, which proved nothing: `offsetForLine` clamps at the
   * last anchor, so a nonsense line and a merely large one give the same answer.
   * That version passed with the clamp removed.
   */
  it('keeps the mapped position inside the block, even for an estimated one', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    // A block covering line 1 only, ten pixels tall -- the shape of a measured
    // line -- but queried at a height far outside it, the shape of a gap.
    const line1 = view.state.doc.line(1);
    view.lineBlockAtHeight = () =>
      ({ from: line1.from, to: line1.to, top: 0, height: 10, bottom: 10 }) as ReturnType<
        typeof view.lineBlockAtHeight
      >;

    const restore = placeScroller(view, 1000);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restore();

    // Clamped, the position is the end of line 1's block, which is early in the
    // pane. Unclamped it is line 101, which `offsetForLine` pins to the last
    // anchor at 600 -- the far end of the document, from a scroll that never
    // left the first line.
    expect(pane.scrollTop).toBeLessThan(600);
  });

  /**
   * Clicking a link used to navigate the webview off the app entirely. The chrome
   * is HTML, so the window became a browser showing someone else's page with no
   * menu bar and no way back -- and it was a network request besides, which SPEC
   * §2.1 says this app does not make.
   *
   * `preventDefault` is asserted separately from what happens next, because it
   * is what has to be true for *every* anchor. Whether the link then opens is a
   * decision; not navigating is not.
   */
  describe('links', () => {
    function clickLink(pane: HTMLElement, href: string): MouseEvent {
      pane.innerHTML = `<p><a href="${href}">go</a></p>`;
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      pane.querySelector('a')!.dispatchEvent(event);
      return event;
    }

    it('opens an external link in the OS browser once confirmed', async () => {
      vi.mocked(confirmOpenLink).mockResolvedValue(true);
      const { split, handle } = mount();
      handle.show();

      const event = clickLink(paneOf(split), 'https://example.com/a?b=1');
      await vi.waitFor(() => expect(OpenURL).toHaveBeenCalled());

      expect(event.defaultPrevented).toBe(true);
      expect(confirmOpenLink).toHaveBeenCalledWith('https://example.com/a?b=1');
      expect(OpenURL).toHaveBeenCalledWith('https://example.com/a?b=1');
    });

    it('opens nothing when the prompt is declined', async () => {
      vi.mocked(confirmOpenLink).mockResolvedValue(false);
      const { split, handle } = mount();
      handle.show();

      clickLink(paneOf(split), 'https://example.com/');
      await vi.waitFor(() => expect(confirmOpenLink).toHaveBeenCalled());

      expect(OpenURL).not.toHaveBeenCalled();
    });

    /**
     * A footnote reference is exactly this shape, so preventing the default
     * without handling it would break a shipped feature.
     */
    it('scrolls to an in-document fragment instead of leaving', () => {
      const { split, handle } = mount();
      handle.show();
      const pane = paneOf(split);
      pane.innerHTML = '<p><a href="#fn1">1</a></p><section id="fn1">note</section>';
      const target = pane.querySelector<HTMLElement>('#fn1')!;
      const scrolled = vi.fn();
      target.scrollIntoView = scrolled;

      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      pane.querySelector('a')!.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(scrolled).toHaveBeenCalled();
      expect(confirmOpenLink).not.toHaveBeenCalled();
    });

    // A relative href has nowhere sensible to go, and navigating is the one
    // outcome that must not happen -- so it is swallowed rather than followed.
    it('swallows a link it cannot open, rather than navigating', () => {
      const { split, handle } = mount();
      handle.show();

      const event = clickLink(paneOf(split), 'notes/other.md');

      expect(event.defaultPrevented).toBe(true);
      expect(confirmOpenLink).not.toHaveBeenCalled();
      expect(OpenURL).not.toHaveBeenCalled();
    });

    it('catches a click on an element inside the link', () => {
      vi.mocked(confirmOpenLink).mockResolvedValue(false);
      const { split, handle } = mount();
      handle.show();
      const pane = paneOf(split);
      pane.innerHTML = '<p><a href="https://example.com/"><em>go</em></a></p>';

      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      pane.querySelector('em')!.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(confirmOpenLink).toHaveBeenCalledWith('https://example.com/');
    });
  });

  it('leaves the preview alone when sync is off', () => {
    const { split, view } = mountSynced(false);

    scrollEditorToLine(view, 3);

    expect(paneOf(split).scrollTop).toBe(0);
  });

  it('leaves the editor alone when sync is off', () => {
    const { split, view } = mountSynced(false);

    scrollPaneTo(view, paneOf(split), 300);

    expect(view.scrollDOM.scrollTop).toBe(PRIOR_SCROLL);
  });

  /**
   * The echo has to be simulated: jsdom stores a `scrollTop` assignment and
   * fires nothing, where a browser dispatches `scroll` asynchronously afterwards.
   * Without the guard that echo maps the editor's position straight back into the
   * pane, which is the oscillation this exists to stop -- and it is visible here
   * because the pane would land at 0 rather than staying where it was put.
   */
  it('ignores the echo of a scroll it caused itself', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    scrollPaneTo(view, pane, 300);
    view.scrollDOM.dispatchEvent(new Event('scroll'));

    expect(pane.scrollTop).toBe(300);
  });

  /**
   * **The echo arrives a frame late, and by then the editor has moved on.**
   * This is the split- and reading-view choppiness the owner reported, and the
   * test above could not see it because it delivers the echo immediately.
   *
   * A browser fires scroll events *before* animation-frame callbacks in the
   * same frame. Sync runs inside a scroll event, so the guard it armed was
   * released by its own `requestAnimationFrame` in that same frame -- and the
   * pane's echo, dispatched in the next frame's scroll steps, found nothing to
   * stop it. It was taken as the user scrolling the pane and mapped back into
   * the editor; meanwhile the wheel animation had carried the editor further,
   * so the mapping pulled it backwards. Once per frame, all the way down:
   * filmed in the real app at 52 frames against the direction of travel in a
   * 40-tick scroll, and half the distance covered.
   */
  it('ignores its own echo even when it arrives after the next frame', async () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    scrollEditorToLine(view, 3);
    expect(pane.scrollTop).toBe(600);
    await nextFrame();

    // The wheel animation has carried the editor on before the echo lands.
    const movedOn = blockTopOf(view, 3) + 50;
    const restore = placeScroller(view, movedOn);
    pane.dispatchEvent(new Event('scroll'));
    const editorTop = view.scrollDOM.scrollTop;
    restore();

    expect(editorTop).toBe(movedOn);
  });

  /**
   * **The side the user is scrolling leads; the other only follows.** A
   * follower's position is a frame stale by definition while the leader moves,
   * so letting it sync back can only ever pull the leader backwards.
   *
   * Not hypothetical, and not an echo: in reading view the editor keeps its
   * full layout behind the pane, so CodeMirror goes on drawing and correcting
   * its height estimates while it follows -- and a correction moves its
   * `scrollTop` to a position sync never wrote. Filmed in the real app
   * scrolling up through not-yet-drawn text: the pane stepped backwards on 5
   * frames after the echo fix, 25 px at worst.
   */
  it('does not let the follower move the side the user is scrolling', () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);

    pane.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    scrollPaneTo(view, pane, 300);
    const editorAt = view.scrollDOM.scrollTop;

    // CodeMirror moves the editor on its own, to a position sync never wrote.
    const restore = placeScroller(view, editorAt + 40);
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    restore();

    expect(pane.scrollTop).toBe(300);
  });

  it('is listening again on the next frame', async () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);
    scrollPaneTo(view, pane, 300);

    await nextFrame();
    scrollEditorToLine(view, 3);

    expect(pane.scrollTop).toBe(600);
  });

  /**
   * The guard's flag is closure state that outlives the pane, so a `hide()` that
   * cancelled its frame without also clearing the flag would leave the sync
   * permanently dead from the next `show()` on -- with nothing in the DOM to say
   * so.
   */
  it('survives a hide and show with the guard still set', () => {
    const { split, view, handle } = mountSynced();
    scrollPaneTo(view, paneOf(split), 300);

    handle.hide();
    handle.show();
    giveAnchorTops(paneOf(split), TOPS);
    scrollEditorToLine(view, 3);

    expect(paneOf(split).scrollTop).toBe(600);
  });

  /**
   * Re-measured after every render, not once. A render replaces the pane's
   * contents outright, so an anchor list left over from the previous one
   * describes elements that are no longer in the tree -- it sends the pane to a
   * position that was right a keystroke ago, with nothing to report.
   */
  it('re-measures after a render', async () => {
    const { split, view } = mountSynced();
    const pane = paneOf(split);
    scrollEditorToLine(view, 3);
    expect(pane.scrollTop).toBe(600);

    // A grammar arriving is the cheapest immediate re-render to reach, and the
    // elements it produces are new objects -- the stubbed geometry with them.
    for (const listener of languageListeners) listener();
    giveAnchorTops(pane, [0, 12, 900]);

    // The loop guard is still holding from the scroll above; a real second
    // gesture is always at least a frame later.
    await nextFrame();
    scrollEditorToLine(view, 3);

    expect(pane.scrollTop).toBe(900);
  });

  it('releases the editor’s scroll listener on hide', () => {
    const { view, handle } = mountSynced();
    const removed = vi.spyOn(view.scrollDOM, 'removeEventListener');

    handle.hide();

    expect(removed).toHaveBeenCalledWith('scroll', expect.any(Function));
  });

  /**
   * Asserted on the call rather than on an effect, and deliberately: after
   * `hide()` every handler bails on the null pane anyway, so a listener left
   * behind is a retained closure rather than a wrong number on screen. Same hole
   * and same reasoning as 'releases its store subscription' below.
   */
  it('releases the pane’s scroll listener on hide', () => {
    const { split, handle } = mountSynced();
    const removed = vi.spyOn(paneOf(split), 'removeEventListener');

    handle.hide();

    expect(removed).toHaveBeenCalledWith('scroll', expect.any(Function));
  });
});

describe('destroy', () => {
  it('stops rendering on further edits', () => {
    vi.useFakeTimers();
    const { split, view, handle } = mount('# One\n');
    handle.show();
    const pane = paneOf(split);
    handle.destroy();

    type(view, '\n\n## Two\n');
    vi.advanceTimersByTime(500);

    expect(pane.querySelectorAll('h2')).toHaveLength(0);
  });

  /**
   * Asserted on the subscription rather than on the pixels, and that is the
   * whole point of it. `hide()` nulls the pane and every render path bails on
   * a null pane, so a `destroy()` that skipped this call would leak a live
   * subscription for the rest of the session while looking, from the DOM,
   * exactly like a correct one -- mutation-tested, and the two behavioural
   * teardown tests below both stayed green with the call removed.
   */
  it('releases its store subscription', () => {
    const subscribe = store.subscribe.bind(store);
    const released = vi.fn();
    const spy = vi
      .spyOn(store, 'subscribe')
      .mockImplementation(<T>(selector: (s: never) => T, listener: (value: T) => void) => {
        const stop = subscribe(selector as never, listener);
        return () => {
          released();
          stop();
        };
      });

    const { handle } = mount();
    spy.mockRestore();
    handle.show();
    expect(released).not.toHaveBeenCalled();

    handle.destroy();

    // Three: the render subscription, the caret one added for the hybrid, and
    // the theme one L.2 needed -- Mermaid bakes its colours into the SVG, so a
    // light/dark flip is a re-render rather than a restyle. The count is the
    // assertion: releasing two of three would otherwise look exactly like
    // releasing all three. It went from two to three because the new
    // subscription *is* released -- had it not been, this would still read two.
    expect(released).toHaveBeenCalledTimes(3);
  });

  /** Same hole, same reasoning: the mocked `onLanguageLoaded` is the witness. */
  it('releases its language-load subscription', () => {
    const { handle } = mount();
    handle.show();
    expect(languageListeners.size).toBe(1);

    handle.destroy();

    expect(languageListeners.size).toBe(0);
  });

  it('stops re-rendering when a grammar arrives afterwards', () => {
    const { split, view, handle } = mount('# One\n');
    handle.show();
    const pane = paneOf(split);
    type(view, '\n## Two\n');
    handle.destroy();

    for (const listener of languageListeners) listener();

    expect(pane.querySelectorAll('h2')).toHaveLength(0);
  });

  /**
   * A pending render is not merely inert -- `hide()` nulls the pane, so the
   * callback would find nothing to do -- it is a timer nobody will ever clear.
   * The count is the only place that difference is visible.
   */
  it('leaves no pending render timer', () => {
    const { split, view, handle } = mount('# One\n');
    handle.show();
    vi.useFakeTimers();
    const before = vi.getTimerCount();

    type(view, '\n## Two\n');
    expect(vi.getTimerCount()).toBe(before + 1);

    handle.destroy();
    expect(vi.getTimerCount()).toBe(before);
    expect(split.querySelector('.preview-pane')).toBeNull();
  });

  /**
   * The handle stays subscribed across a `hide()`, so without the null-pane
   * guard in `scheduleRender` every keystroke in a hidden preview would arm a
   * 150 ms timer whose only job is to call `render()` and have it bail on the
   * same null pane. Invisible through the DOM -- the timer count is the only
   * place it shows.
   */
  it('arms no render timer for edits made while hidden', () => {
    const { view, handle } = mount('# One\n');
    handle.show();
    handle.hide();
    vi.useFakeTimers();
    const before = vi.getTimerCount();

    type(view, '\n## Two\n');

    expect(vi.getTimerCount()).toBe(before);
  });

  /**
   * An immediate render (a tab switch, a grammar arriving) must also cancel
   * whatever the debounce had queued. Without this a keystroke followed by a
   * tab switch renders the incoming document twice: once now, once when the
   * outgoing document's timer fires.
   */
  it('cancels a queued render when one happens immediately', () => {
    const { view, handle } = mount('# One\n');
    handle.show();
    vi.useFakeTimers();
    const before = vi.getTimerCount();

    type(view, '\n## Two\n');
    expect(vi.getTimerCount()).toBe(before + 1);

    // A grammar arriving is the cheapest immediate-render trigger to reach.
    for (const listener of languageListeners) listener();

    expect(vi.getTimerCount()).toBe(before);
  });

  /**
   * Removing the focused element drops focus to `<body>`, so the next Tab
   * restarts from the top of the window instead of from where the user was.
   */
  it('returns focus to the editor when the focused divider is removed', () => {
    const { split, handle } = mount('# One\n');
    handle.show();
    const divider = dividerOf(split);
    divider.focus();
    expect(document.activeElement).toBe(divider);

    handle.hide();

    expect(document.activeElement).toBe(split.querySelector('.cm-content'));
  });

  it('drops a pending ratio write rather than leaving the timer armed', async () => {
    const { split, handle } = mount();
    handle.show();
    giveWidth(split, 0, 1000);
    vi.useFakeTimers();

    dividerOf(split).dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 700 }));
    const armed = vi.getTimerCount();
    handle.destroy();

    expect(vi.getTimerCount()).toBe(armed - 1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(SaveSettings).not.toHaveBeenCalled();
  });

  it('releases a drag that was still in progress', () => {
    const { split, handle } = mount();
    handle.show();
    giveWidth(split, 0, 1000);

    dividerOf(split).dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    handle.destroy();
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200 }));

    expect(store.getState().previewSplitRatio).toBeCloseTo(0.5);
  });
});

/**
 * OLED black changes Mermaid's pie colours (diagrams.ts), and Mermaid bakes its
 * colours into the SVG -- so, like a theme flip, a dark-style change is a
 * re-render. The style lives on `<html>` rather than in the store.
 */
describe('the dark style', () => {
  afterEach(() => {
    delete document.documentElement.dataset.darkStyle;
  });

  it('re-renders the pane when it changes', async () => {
    const { split, handle } = mount('# One\n');
    handle.show();
    const pane = paneOf(split);
    pane.append(document.createElement('hr'));

    document.documentElement.dataset.darkStyle = 'oled';
    await Promise.resolve();

    expect(pane.querySelector('hr')).toBeNull();
    expect(pane.querySelector('h1')?.textContent).toBe('One');
    handle.destroy();
  });

  it('stops watching once destroyed', () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const { handle } = mount('# One\n');
    handle.show();
    disconnect.mockClear();

    handle.destroy();

    expect(disconnect).toHaveBeenCalled();
    disconnect.mockRestore();
  });
});
