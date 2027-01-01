// @vitest-environment jsdom
/**
 * The Ctrl+Shift+P half of Task 6, in its own file for the same reason
 * main.toolbarSeed.test.ts is: a bootstrap runs once per module instance, and
 * this one needs a settings file whose `window.previewSplitRatio` is
 * deliberately *not* the compiled-in default, so "the store was seeded from
 * settings" is falsifiable rather than true by coincidence.
 *
 * What this file covers that pane.test.ts cannot: the pane is reached through
 * a dynamic import, so only a real bootstrap proves the toggle actually loads
 * it, wires it to the split container main.ts built, and moves the document's
 * `viewMode` -- including putting back the mode it interrupted.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getEditorView, store } from './state/appcontext';
import { hideInlineMarks } from './editor/livepreview';
import { activeDocument } from './state/documents';
import { COMMAND_EVENT } from './ui/menubar';
import { SaveSettings, ShowWindow } from '../wailsjs/go/app/App';

vi.mock('../wailsjs/runtime/runtime', () => ({
  EventsOn: vi.fn(() => () => {}),
  Quit: vi.fn(),
  WindowMinimise: vi.fn(),
  // ui/filedrop.ts subscribes at module load. A missing export here is a hard
  // mock error rather than a silent fallback, which is how these five files
  // announced themselves the moment main.ts imported it.
  OnFileDrop: vi.fn(),
  OnFileDropOff: vi.fn(),
  // ui/fullscreen.ts reads this at startup. It returns a promise, so a bare
  // vi.fn() would make `await` yield undefined and set the flag to that.
  WindowIsFullscreen: vi.fn(async () => false),
  WindowFullscreen: vi.fn(),
  WindowUnfullscreen: vi.fn(),
  WindowSetBackgroundColour: vi.fn(),
  WindowSetTitle: vi.fn(),
  WindowShow: vi.fn(),
  WindowToggleMaximise: vi.fn(),
}));

vi.mock('../wailsjs/go/app/App', () => ({
  AssetKey: vi.fn(() => Promise.resolve('key')),
  // bootstrap preloads Settings' font list; none keeps the text fields.
  InstalledFonts: vi.fn().mockResolvedValue([]),
  // files/diskwatch.ts tells Go the open paths at mount and on every change,
  // and chains .catch on the result, so this has to resolve.
  SetWatchedFiles: vi.fn(async () => {}),
  // bootstrap asks Go which files this launch was given (files/openwith.ts).
  // Without it the default parameter throws on property access, which happens
  // outside that function's try/catch and lands as an unhandled rejection --
  // the same way OnFileDrop announced itself in the runtime mock above.
  PendingFiles: vi.fn().mockResolvedValue([]),
  ConfirmQuit: vi.fn(),
  ShowWindow: vi.fn(),
  LoadSettings: vi.fn().mockResolvedValue({
    session: { recentFiles: [], openTabs: [], activeTab: -1 },
    appearance: { theme: 'system', accentColor: '#0078d4' },
    toolbar: { visible: true, pinned: ['bold'] },
    // Not 0.5: the compiled-in default is 0.5, so a bootstrap that never read
    // settings at all would pass a 0.5 assertion.
    window: {
      previewSplitRatio: 0.3,
      statusBarVisible: true,
      outlineVisible: false,
      outlineWidth: 240,
    },
    // False for the same reason, the compiled-in default being true (Go's
    // `DefaultSettings`, and state/appcontext.ts's placeholder).
    preview: { syncScroll: false },
    // Likewise false against a compiled-in true, so a bootstrap that never read
    // settings cannot pass by coincidence.
    editor: { wordWrap: false },
    // Go always sends this block, so a mock without it makes bootstrap throw
    // where the real app never can -- and a bootstrap that throws runs its
    // catch path, seeding every setting from the compiled-in defaults instead
    // of from this mock. See main.toolbarSeed.test.ts for the time that bit.
    files: { defaultEncoding: 'utf-8' },
  }),
  ReadFile: vi.fn(),
  RememberOpened: vi.fn(() => Promise.resolve([])),
  RememberTabs: vi.fn(() => Promise.resolve()),
  ForgetRecent: vi.fn(() => Promise.resolve([])),
  ClearRecent: vi.fn(() => Promise.resolve([])),
  ResetSettings: vi.fn(),
  SaveSettings: vi.fn(),
  ShowOpenDialog: vi.fn(),
  ShowSaveDialog: vi.fn(),
  SystemThemeIsDark: vi.fn().mockResolvedValue(false),
  WriteFile: vi.fn(),
}));

function emit(command: string): void {
  document.dispatchEvent(new CustomEvent<string>(COMMAND_EVENT, { detail: command }));
}

/**
 * The toggle is async (it imports the pane), so every case has to wait.
 *
 * The explicit timeout is not padding. `vi.waitFor` defaults to 1000 ms, and
 * what this waits on is a dynamic import of the whole preview chunk --
 * markdown-it, DOMPurify, style-mod and CodeMirror's language data, ~155 kB,
 * transformed on first use. Alone on an idle machine that lands in ~500 ms; in
 * a full-suite run competing with 25 other files it has been measured at
 * 1279 ms, and every `view.preview` case then failed at once with "expected
 * false to be true". A test whose result depends on how busy the machine is
 * reports a load average, not a defect.
 */
function waitForPane(present: boolean): Promise<void> {
  return vi.waitFor(
    () => {
      expect(document.querySelector('.preview-pane') !== null).toBe(present);
    },
    { timeout: 10_000 },
  );
}

/**
 * `previousViewMode` is deliberately reset to 'source' rather than to `mode`:
 * a live document whose remembered mode already said 'live' would let a
 * toggle that never records anything still restore correctly, and that is the
 * exact bug the restore test below exists to catch.
 */
function setViewModeOf(id: string, mode: 'source' | 'live' | 'preview'): void {
  store.setState((prev) => ({
    ...prev,
    documents: prev.documents.map((doc) =>
      doc.id === id ? { ...doc, viewMode: mode, previousViewMode: 'source' as const } : doc,
    ),
  }));
}

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  await import('./main');
  await vi.waitFor(() => expect(ShowWindow).toHaveBeenCalled());
});

/**
 * `main.ts` is a module singleton: one bootstrap, one `#app` tree and one
 * cached `previewHandle` for the whole file, so a case that finishes with the
 * pane open changes what the next case starts from. Under
 * `--sequence.shuffle.tests` "the next case" is any of them -- which is how
 * the bootstrap layout assertion below, written when it could rely on running
 * first, failed with the pane's two nodes still in the split row.
 *
 * Closed through the real command rather than by removing the nodes, so the
 * handle and the document's `viewMode` come back to rest too.
 */
afterEach(async () => {
  if (document.querySelector('.preview-pane') !== null) {
    // **Which command depends on the mode, and getting it wrong hangs the
    // suite.** `view.preview` toggles split; from reading mode it switches
    // *to* split rather than closing anything, so `waitForPane(false)` would
    // wait forever and the whole file dies on a hook timeout. That is a
    // ten-second failure with no connection to the test that caused it.
    const mode = activeDocument(store.getState())?.viewMode;
    emit(mode === 'preview' ? 'view.readingMode' : 'view.preview');
    await waitForPane(false);
  }
  // The toggle is sticky now, so it leaves `defaultViewMode` behind in the
  // shared store -- and the early return above means a case that ended in
  // source mode never even ran the toggle that would have reset it. Under
  // `--sequence.shuffle` the next test to open a tab would inherit whatever
  // this one happened to leave, so it is reset explicitly rather than by
  // side effect.
  store.setState((prev) => ({ ...prev, defaultViewMode: 'last', recentViewModes: [] }));
});

describe('bootstrap', () => {
  it('seeds the split ratio from settings rather than the compiled-in default', () => {
    expect(store.getState().previewSplitRatio).toBeCloseTo(0.3);
  });

  it('seeds word wrap from settings, and applies it to the live view', () => {
    expect(store.getState().wordWrap).toBe(false);
    // The store alone would be a half-wired setting: the editor is constructed
    // before LoadSettings resolves, so bootstrap has to reconfigure the view too.
    expect(getEditorView().contentDOM.className).not.toContain('cm-lineWrapping');
  });

  /**
   * Same reasoning as the ratio above, and the same reason the mock says
   * `false`: the store's placeholder and Go's default are both `true`, so this
   * only passes if bootstrap really read the file.
   */
  it('seeds the scroll-sync setting from settings too', () => {
    expect(store.getState().syncScroll).toBe(false);
  });

  // #app is a flex column, so the editor and the preview need a row of their
  // own -- and the toolbar has to keep landing above that row, not inside it.
  it('wraps the editor in a split row, with the toolbar still above it', () => {
    // `.window-edge` children are the frameless window's resize border
    // (ui/windowedges.ts), fixed to the viewport rather than laid out in the
    // column -- not rows, so not part of this assertion.
    const rows = [...document.querySelector('#app')!.children]
      .map((child) => child.className)
      .filter((name) => !name.startsWith('window-edge'));

    expect(rows).toEqual([
      'menubar',
      'tabbar',
      'toolbar',
      // SPEC §7.4's bar: always a row, hidden until a file changes on disk.
      'disk-bar',
      // The outline sidebar lives *inside* this row, not beside it in `#app` --
      // see main.ts for why the two rows are nested.
      'workspace',
      'statusbar',
    ]);
    const split = document.querySelector('.editor-split')!;
    expect([...split.children].map((c) => c.className)).toEqual(['editor-area']);
  });
});

describe('view.wordWrap', () => {
  /**
   * Toggled back at the end rather than left flipped: `main.ts` is a module
   * singleton, so this is shared state and the bootstrap assertions above read
   * it. Under `--sequence.shuffle.tests` "above" means nothing.
   */
  afterEach(() => {
    if (store.getState().wordWrap) emit('view.wordWrap');
  });

  it('toggles the store, the live view, and the settings file together', async () => {
    expect(store.getState().wordWrap).toBe(false);

    emit('view.wordWrap');

    expect(store.getState().wordWrap).toBe(true);
    // The store on its own would leave the editor unchanged until the next
    // document; the view is what the user is looking at.
    expect(getEditorView().contentDOM.className).toContain('cm-lineWrapping');
    // The last write, not the first: another test's may still be in the queue.
    await vi.waitFor(() => {
      expect(vi.mocked(SaveSettings).mock.lastCall?.[0]).toMatchObject({
        editor: { wordWrap: true },
      });
    });
  });
});

/**
 * The owner's report: "when I open Hashpad and press Ctrl+Shift+P, nothing
 * happens -- the only time I can use macros is when I press inside the editor".
 *
 * `ui/shortcuts.test.ts` covers the router in isolation; this is the wiring, and
 * it is here because this is the file already equipped to open and close the
 * pane (its `afterEach` puts it back). The key is dispatched at `document.body`,
 * which is where focus sits before anything has been clicked -- the exact
 * situation reported. `keyCode` as well as `key` because CodeMirror resolves a
 * shifted binding through it; see the note in `ui/shortcuts.test.ts`.
 */
/**
 * Preview-only mode's layout (design §4.27). Both assertions are about the
 * *editor*, not the pane: the pane covering the row is a CSS consequence of the
 * class, which jsdom cannot see, while whether the editor is reachable is
 * something it can answer exactly.
 *
 * `inert` is the half worth testing hardest. Without it the covered editor keeps
 * its place in the tab order and a screen reader still reads it out -- a defect
 * that is invisible to anyone using a mouse, which is precisely why it needs a
 * test rather than a look.
 */
describe('preview-only mode layout', () => {
  it('marks the row as reading and makes the editor unreachable, and undoes both', () => {
    const active = activeDocument(store.getState())!;
    const split = document.querySelector('.editor-split')!;
    const area = document.querySelector('.editor-area')!;

    setViewModeOf(active.id, 'preview');

    expect(split.classList.contains('editor-split--reading')).toBe(true);
    expect(area.hasAttribute('inert')).toBe(true);

    // The undo half in the same case on purpose: a `setReadingLayout` that only
    // ever added would pass every assertion above and strand a reader in an
    // app whose editor never comes back.
    setViewModeOf(active.id, 'source');

    expect(split.classList.contains('editor-split--reading')).toBe(false);
    expect(area.hasAttribute('inert')).toBe(false);
  });
});

describe('view.readingMode', () => {
  it('opens the pane in preview-only mode and toggles back to where it came from', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    const split = document.querySelector('.editor-split')!;

    emit('view.readingMode');
    await waitForPane(true);

    expect(activeDocument(store.getState())!.viewMode).toBe('preview');
    expect(split.classList.contains('editor-split--reading')).toBe(true);
    // Nothing in it does anything here; and a rebuild must not bring it back.
    expect(document.querySelector('.toolbar')!.hasAttribute('inert')).toBe(true);
    store.setState((prev) => ({ ...prev, activeFormats: 'bold' }));
    expect(document.querySelector('.toolbar')!.hasAttribute('inert')).toBe(true);

    emit('view.readingMode');
    await waitForPane(false);

    expect(document.querySelector('.toolbar')!.hasAttribute('inert')).toBe(false);
    expect(activeDocument(store.getState())!.viewMode).toBe('source');
    expect(split.classList.contains('editor-split--reading')).toBe(false);
  });

  /**
   * **The asymmetry with `view.preview`, and the reason it exists.** Split is a
   * working layout, so remembering it across launches is a convenience. Reading
   * mode has no editor, so a remembered one would give the startup tab and every
   * File > New a blank page that cannot be typed into.
   *
   * Asserted as "wrote nothing at all" rather than "wrote something else",
   * because the failure being guarded against is a copy-paste of
   * `togglePreview` that persists out of habit -- and that would write a
   * perfectly well-formed value.
   */
  it('records itself as used without touching the preference', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    store.setState((prev) => ({ ...prev, defaultViewMode: 'last', recentViewModes: [] }));

    emit('view.readingMode');
    await waitForPane(true);

    // Recorded, so `openedViewMode: "last"` can put a double-clicked file
    // straight into reading mode.
    //
    // `waitFor`, not a bare read: the record happens after the dynamic import
    // resolves, so the pane can be in the tree a tick before the history is
    // written. Asserting straight after `waitForPane` reads the store between
    // the two.
    await vi.waitFor(() => expect(store.getState().recentViewModes[0]).toBe('preview'));
    // **And the preference is untouched.** This is the asymmetry that keeps a
    // new document out of reading mode: `defaultViewMode` is what File > New
    // consults, and a toggle writing to it would be a setting that refuses to
    // stay set -- which is exactly what the pre-v3 toggle did.
    expect(store.getState().defaultViewMode).toBe('last');

    emit('view.readingMode');
    await waitForPane(false);

    // Leaving records too, so the history's second slot holds the mode behind
    // it -- the fallback a new document falls back *to*.
    expect(store.getState().recentViewModes).toEqual(['source', 'preview']);
  });
});

/**
 * View > Editor. Asked for by the owner: from reading view the only way back to
 * the editor was Preview, which goes to split first and needs a second click.
 */
describe('view.editor', () => {
  /** Opens View and reads whether Editor carries a tick right now. */
  function editorTicked(): string | null {
    const view = document.querySelector<HTMLButtonElement>('#menubar-trigger-view')!;
    view.click();
    const entry = [...document.querySelectorAll('.menu-popup [role="menuitemcheckbox"]')].find(
      (candidate) => candidate.querySelector('.menu-item__label')?.textContent === 'Editor',
    )!;
    const ticked = entry.getAttribute('aria-checked');
    view.click();
    return ticked;
  }

  it('goes from reading view straight to the editor', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    emit('view.readingMode');
    await waitForPane(true);

    emit('view.editor');
    await waitForPane(false);

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
  });

  // Editor is the plain editor, whatever editor mode came before (owner).
  it('goes to the plain editor even from split over live preview', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    emit('view.livePreview');
    emit('view.preview');
    await waitForPane(true);

    emit('view.editor');
    await waitForPane(false);

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
  });

  // It used to do nothing here: live preview has no pane, so it counted as "the
  // editor" already (owner's report).
  it('leaves live preview for the plain editor', () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'live');

    emit('view.editor');

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
    expect(store.getState().recentViewModes[0]).toBe('source');
  });

  // A choice, not a toggle: choosing the editor while in it leaves it there.
  it('does nothing when the editor is already showing', () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    store.setState((prev) => ({ ...prev, recentViewModes: [] }));

    emit('view.editor');

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
    expect(store.getState().recentViewModes).toEqual([]);
  });

  it('is ticked only in the plain editor', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    expect(editorTicked()).toBe('true');

    emit('view.readingMode');
    await waitForPane(true);
    expect(editorTicked()).toBe('false');

    emit('view.editor');
    await waitForPane(false);
    setViewModeOf(active.id, 'live');
    expect(editorTicked()).toBe('false');
  });
});

/**
 * Reading view's line numbers follow the editor's setting. The pane draws them
 * in CSS from attributes the renderer stamps; this is the switch that turns
 * that CSS on, and the stylesheet scopes it to reading view.
 */
describe('line numbers in reading view', () => {
  it('follow View > Line Numbers', () => {
    const split = document.querySelector('.editor-split')!;
    // `Boolean`, because this file's settings mock leaves the field out and the
    // store holds `undefined` until the first toggle writes a real value.
    const before = Boolean(store.getState().editorBehaviour.showLineNumbers);

    emit('view.lineNumbers');
    expect(split.classList.contains('editor-split--line-numbers')).toBe(!before);

    emit('view.lineNumbers');
    expect(split.classList.contains('editor-split--line-numbers')).toBe(before);
  });
});

describe('shortcuts with focus outside the editor', () => {
  it('opens the preview on a real Ctrl+Shift+P pressed on the body', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'P',
        keyCode: 80,
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      } as KeyboardEventInit),
    );
    await waitForPane(true);

    expect(document.querySelector('.editor-split > .preview-pane')).not.toBeNull();
    expect(activeDocument(store.getState())!.viewMode).toBe('split');
  });
});

describe('view.preview', () => {
  it('opens the pane inside the split row and puts the document in split mode', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');

    emit('view.preview');
    await waitForPane(true);

    expect(document.querySelector('.editor-split > .preview-pane')).not.toBeNull();
    expect(activeDocument(store.getState())!.viewMode).toBe('split');
  });

  /**
   * The content assertion is what pins the *order* inside `togglePreview`:
   * `show()` renders once, immediately, and it only renders when the document
   * is already in split mode -- so showing before setting the mode would leave
   * this pane blank until the user's next keystroke.
   */
  it('renders the document it opened on, at the ratio settings asked for', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    const view = getEditorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# Live\n' } });

    emit('view.preview');
    await waitForPane(true);

    const pane = document.querySelector<HTMLElement>('.preview-pane')!;
    expect(pane.querySelector('h1')?.textContent).toBe('Live');
    expect(parseFloat(pane.style.flexBasis)).toBeCloseTo(30);
  });

  it('closes the pane again and restores source mode', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    emit('view.preview');
    await waitForPane(true);

    emit('view.preview');
    await waitForPane(false);

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
    expect(document.querySelector('.preview-divider')).toBeNull();
  });

  /**
   * The reason `previousViewMode` exists at all. A document opened under
   * `editor.defaultViewMode: "live"` must come back as 'live' -- restoring a
   * hard-coded 'source' would silently downgrade it, and no test that only
   * ever toggles a source document could tell the difference.
   */
  it('returns a live-mode document to live, not to source', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'live');

    emit('view.preview');
    await waitForPane(true);
    expect(activeDocument(store.getState())!.previousViewMode).toBe('live');

    emit('view.preview');
    await waitForPane(false);
    expect(activeDocument(store.getState())!.viewMode).toBe('live');
  });

  /**
   * `viewMode` is per document but the pane is one shared widget, so it has to
   * follow the active tab. The failure this catches is quiet and specific: the
   * pane skips rendering a document that is not in split mode, so a pane left
   * open across a switch would sit there showing the tab you just left.
   */
  it('follows the active tab: gone on a source tab, back on the split one', async () => {
    const first = activeDocument(store.getState())!;
    setViewModeOf(first.id, 'source');
    const view = getEditorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# Split tab\n' } });
    emit('view.preview');
    await waitForPane(true);

    // Put back into source mode by hand. A new tab *inherits* the split now
    // -- that is what `defaultViewMode` is for, and it is asserted below --
    // so `file.new` alone no longer produces the source tab this test needs.
    // What is being tested here is the pane following the tab, not what mode a
    // new tab starts in.
    emit('file.new');
    setViewModeOf(activeDocument(store.getState())!.id, 'source');
    expect(document.querySelector('.preview-pane')).toBeNull();

    emit('tab.previous');

    const pane = document.querySelector<HTMLElement>('.preview-pane')!;
    expect(pane).not.toBeNull();
    expect(pane.querySelector('h1')?.textContent).toBe('Split tab');
  });

  /**
   * **View > Preview is sticky, like every other View toggle.**
   *
   * Reported by the owner: open the preview, then open a document or close the
   * app, and it was gone. Word wrap, line numbers, the status bar and the
   * outline all write their setting the moment they are clicked; the preview
   * was the one that did not, and `editor.defaultViewMode` sat unread on both
   * sides of the bridge.
   *
   * Both destinations are asserted because they answer different questions.
   * The store field is what the *next tab in this session* reads
   * (documentops.ts); `settings.editor.defaultViewMode` is what the next launch
   * reads. An implementation that wrote only the store would fix "open another
   * document" and leave "close the app" broken -- which is half the report.
   */
  it('persists an opened preview to settings and to the store', async () => {
    setViewModeOf(activeDocument(store.getState())!.id, 'source');
    vi.mocked(SaveSettings).mockClear();

    emit('view.preview');
    await waitForPane(true);

    await vi.waitFor(() => {
      expect(vi.mocked(SaveSettings).mock.lastCall?.[0].editor.recentViewModes).toEqual(['split']);
    });
    expect(store.getState().recentViewModes).toEqual(['split']);
  });

  /**
   * The other direction, and not symmetric with the one above: toggling *off*
   * writes the mode it restored, not a hard-coded `'source'`. A live document
   * that had the preview opened over it must persist `'live'`, or the next
   * launch quietly downgrades it -- the same failure `previousViewMode` exists
   * to prevent, one layer out.
   */
  it('persists the restored mode when the preview is closed', async () => {
    setViewModeOf(activeDocument(store.getState())!.id, 'live');
    emit('view.preview');
    await waitForPane(true);

    vi.mocked(SaveSettings).mockClear();
    emit('view.preview');
    await waitForPane(false);

    await vi.waitFor(() => {
      expect(vi.mocked(SaveSettings).mock.lastCall?.[0].editor.recentViewModes[0]).toBe('live');
    });
    expect(store.getState().recentViewModes[0]).toBe('live');
  });

  /**
   * The report's own words: "if I ... open another document the preview
   * disappears". Through the real command, not by calling
   * `makeUntitledDocument` directly -- documentops.test.ts covers the unit, and
   * what this adds is that the store field the toggle wrote is the one the new
   * tab reads, with the pane still on screen at the end of it.
   */
  it('keeps the preview on a tab opened while it is showing', async () => {
    setViewModeOf(activeDocument(store.getState())!.id, 'source');
    emit('view.preview');
    await waitForPane(true);
    // The toggle writes the store field after the pane is mounted, so waiting
    // on the pane alone would race it.
    await vi.waitFor(() => {
      expect(store.getState().recentViewModes).toEqual(['split']);
    });

    emit('file.new');

    expect(activeDocument(store.getState())!.viewMode).toBe('split');
    expect(document.querySelector('.preview-pane')).not.toBeNull();
  });

  // The menu item shipped disabled and was flipped by this task. An
  // aria-disabled item is still focusable but `activateItem` refuses to run
  // its command (ui/menubar.ts), so this is what proves the flip happened.
  it('is reachable from View > Preview', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');

    document.querySelector<HTMLButtonElement>('#menubar-trigger-view')!.click();
    // `[role^="menuitem"]`, not `[role="menuitem"]`: Preview is a toggle and so
    // carries `menuitemcheckbox`, which is what makes a screen reader announce
    // its state. Matching on the label span rather than `textContent`, because
    // the latter now leads with the state indicator when the item is on.
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find(
      (button) => button.querySelector('.menu-item__label')?.textContent === 'Preview',
    )!;
    expect(item.getAttribute('aria-disabled')).toBeNull();

    item.click();
    await waitForPane(true);
  });
});

/**
 * Live preview (SPEC §7.1, checkpoint K.1). In this file rather than beside
 * `livepreview.test.ts` because the question is different: that one asks
 * whether the right ranges are computed, this one asks whether the *app* ever
 * turns the thing on. Nothing between the View menu and the compartment is
 * covered by either the unit tests or the browser harness.
 *
 * `view.plugin(hideInlineMarks)` is the assertion that reaches all the way
 * through -- a ViewPlugin instance exists only if the compartment actually
 * holds the extension, so it fails if the menu id, the switch case, the
 * subscription or `applyViewMode` is wrong. It says nothing about what is
 * drawn; jsdom has no layout, which is what the harness page is for.
 */
describe('view.livePreview', () => {
  afterEach(() => {
    const active = activeDocument(store.getState());
    // Restored explicitly, not by a second toggle: a case that failed halfway
    // leaves an unknown mode behind, and under `--sequence.shuffle` the next
    // file to read this document would inherit it.
    if (active !== null && active.viewMode === 'live') setViewModeOf(active.id, 'source');
  });

  it('puts the document in live mode and hands the editor the extension', () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');
    expect(getEditorView()!.plugin(hideInlineMarks)).toBeNull();

    emit('view.livePreview');

    expect(activeDocument(store.getState())!.viewMode).toBe('live');
    expect(getEditorView()!.plugin(hideInlineMarks)).not.toBeNull();
  });

  it('toggles back to source and takes the extension away again', () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'live');

    emit('view.livePreview');

    expect(activeDocument(store.getState())!.viewMode).toBe('source');
    expect(getEditorView()!.plugin(hideInlineMarks)).toBeNull();
  });

  /**
   * **Live mode is not a pane, and this is the line that says so.** Both other
   * view modes reach `showsPreview` and mount the lazy chunk; this one must
   * not, or every live-mode document pays markdown-it's download for a pane it
   * never shows. A `showsPreview` that grew a `|| mode === 'live'` would fail
   * here and nowhere else.
   */
  it('mounts no preview pane', async () => {
    const active = activeDocument(store.getState())!;
    setViewModeOf(active.id, 'source');

    emit('view.livePreview');
    // A tick, so a pane mounted through the lazy import would have arrived.
    await Promise.resolve();

    expect(document.querySelector('.preview-pane')).toBeNull();
  });
});
