import { EditorState } from '@codemirror/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setEditorView, store } from '../state/appcontext';
import type { EditorView } from '@codemirror/view';
import {
  DEFAULT_OUTLINE_WIDTH,
  EMPTY_STATUS,
  createUntitledDocument,
  isDirty,
  type Document,
  DEFAULT_BEHAVIOUR,
} from '../state/document';
import { confirmOverwrite, showNotice, type SaveChoice } from '../ui/confirmdialog';
import {
  displayName,
  markSaved,
  openFiles,
  openPaths,
  resolveDocumentsBeforeQuit,
  saveDocument,
  saveDocumentAs,
  windowTitle,
} from './fileops';
import {
  ReadFile,
  RememberOpened,
  ShowOpenDialog,
  ShowSaveDialog,
  WriteFile,
} from '../../wailsjs/go/app/App';
import { findOpenFile, openDocumentInNewTab } from './documentops';

vi.mock('../../wailsjs/go/app/App', () => ({
  ConfirmQuit: vi.fn(),
  LoadSettings: vi.fn(),
  ReadFile: vi.fn(),
  RememberOpened: vi.fn(() => Promise.resolve([])),
  SaveSettings: vi.fn(),
  ShowOpenDialog: vi.fn(),
  ShowSaveDialog: vi.fn(),
  WriteFile: vi.fn(),
}));

// Only the exports fileops.ts imports. Mocked so these tests are about
// "were the right paths read and handed on", not about the tab machinery --
// which documentops.test.ts already covers.
vi.mock('./documentops', () => ({
  documentDirOf: (path: string | null) => (path === null ? '' : 'the folder'),
  findOpenFile: vi.fn(),
  openDocumentInNewTab: vi.fn(),
}));

// The overwrite prompt is a real <dialog>, and jsdom cannot showModal() one --
// this file does not even run under jsdom. confirmdialog.test.ts drives it.
vi.mock('../ui/confirmdialog', () => ({ confirmOverwrite: vi.fn(), showNotice: vi.fn() }));

function docWith(overrides: Partial<Document>): Document {
  const base = createUntitledDocument(EditorState.create({ doc: 'hello' }));
  return { ...base, ...overrides };
}

/** A document whose editorState has diverged from savedDoc -- isDirty(doc) is true. */
function dirtyDoc(overrides: Partial<Document> = {}): Document {
  const original = EditorState.create({ doc: 'hello' });
  const changed = original.update({ changes: { from: 5, insert: '!' } }).state;
  return docWith({ editorState: changed, savedDoc: original.doc, ...overrides });
}

/** A document whose editorState matches savedDoc -- isDirty(doc) is false. */
function cleanDoc(overrides: Partial<Document> = {}): Document {
  const state = EditorState.create({ doc: 'hello' });
  return docWith({ editorState: state, savedDoc: state.doc, ...overrides });
}

describe('displayName', () => {
  it('is Untitled for a never-saved document', () => {
    expect(displayName(docWith({}))).toBe('Untitled');
  });

  it('is the basename of a Windows path', () => {
    expect(displayName(docWith({ filePath: 'C:\\notes\\todo.md' }))).toBe('todo.md');
  });

  it('is the basename of a POSIX path', () => {
    expect(displayName(docWith({ filePath: '/home/user/notes/todo.md' }))).toBe('todo.md');
  });

  it('handles a bare filename with no directory', () => {
    expect(displayName(docWith({ filePath: 'todo.md' }))).toBe('todo.md');
  });
});

describe('windowTitle', () => {
  it('names the app when nothing is open', () => {
    expect(windowTitle(null)).toBe('Hashpad');
  });

  it('shows a clean document without a marker', () => {
    const state = EditorState.create({ doc: 'hello' });
    const doc = docWith({ editorState: state, savedDoc: state.doc, filePath: 'a.md' });
    expect(windowTitle(doc)).toBe('a.md — Hashpad');
  });

  it('marks a dirty document', () => {
    const doc = docWith({
      editorState: EditorState.create({ doc: 'changed' }),
      savedDoc: EditorState.create({ doc: 'original' }).doc,
      filePath: 'a.md',
    });
    expect(windowTitle(doc)).toBe('• a.md — Hashpad');
  });

  it('shows the • marker exactly when isDirty is true', () => {
    const clean = docWith({
      editorState: EditorState.create({ doc: 'same' }),
      savedDoc: EditorState.create({ doc: 'same' }).doc,
      filePath: 'a.md',
    });
    const dirty = docWith({
      editorState: EditorState.create({ doc: 'changed' }),
      savedDoc: EditorState.create({ doc: 'original' }).doc,
      filePath: 'a.md',
    });

    expect(isDirty(clean)).toBe(false);
    expect(windowTitle(clean).startsWith('• ')).toBe(isDirty(clean));

    expect(isDirty(dirty)).toBe(true);
    expect(windowTitle(dirty).startsWith('• ')).toBe(isDirty(dirty));
  });
});

/**
 * These three cover the two data-loss failure modes a code review found:
 * nothing ever wrote the live `EditorView`'s state back into the store, so a
 * never-saved document's `editorState`/`savedDoc` never diverged (permanently
 * clean, dirty-discard prompts never fired) and, separately, a saved
 * document's `editorState` stayed frozen while `savedDoc` advanced
 * (permanently dirty, the title's `•` never cleared). `editor/extensions.ts`
 * fixes the first by syncing `editorState` on every doc change; `markSaved`
 * (exercised directly here, without the DOM- and IPC-bound `saveActive`)
 * fixes the second.
 */
describe('dirty tracking', () => {
  it('is dirty when editorState has diverged from savedDoc', () => {
    const original = EditorState.create({ doc: 'hello' });
    const changed = original.update({ changes: { from: 5, insert: '!' } }).state;
    const doc = docWith({ editorState: changed, savedDoc: original.doc });

    expect(isDirty(doc)).toBe(true);
  });

  it('is not dirty when editorState equals savedDoc', () => {
    const state = EditorState.create({ doc: 'hello' });
    const doc = docWith({ editorState: state, savedDoc: state.doc });

    expect(isDirty(doc)).toBe(false);
  });

  it('becomes clean after markSaved records the live text as saved (regression: stuck-dirty after save)', () => {
    const original = EditorState.create({ doc: 'hello' });
    const changed = original.update({ changes: { from: 5, insert: '!' } }).state;
    const doc = docWith({ editorState: changed, savedDoc: original.doc });
    expect(isDirty(doc)).toBe(true); // sanity: starts dirty, same as a real unsaved edit

    store.setState((prev) => ({ ...prev, documents: [doc], activeDocumentId: doc.id }));
    markSaved(doc.id, changed.doc, doc.encoding, doc.lineEnding);

    const saved = store.getState().documents.find((d) => d.id === doc.id);
    expect(saved).toBeDefined();
    expect(isDirty(saved!)).toBe(false);
  });

  /**
   * The metadata half of the same regression, and the reason `isDirty` grew
   * past comparing text. Changing the line ending is a real change to what a
   * save writes, so the document has to *become* dirty -- otherwise Ctrl+S has
   * nothing to do, the close prompt never asks, and the choice the user made in
   * the status bar quietly disappears when the tab closes.
   */
  it('is dirty after the line ending changes, and clean once that is saved', () => {
    const state = EditorState.create({ doc: 'hello' });
    const doc = docWith({ editorState: state, savedDoc: state.doc, lineEnding: 'crlf' });
    expect(isDirty(doc)).toBe(false);

    const switched = { ...doc, lineEnding: 'lf' as const };
    expect(isDirty(switched)).toBe(true);

    store.setState((prev) => ({ ...prev, documents: [switched], activeDocumentId: switched.id }));
    markSaved(switched.id, state.doc, switched.encoding, switched.lineEnding);

    expect(isDirty(store.getState().documents[0]!)).toBe(false);
  });

  /** The same for the encoding, which is the other half of what gets written. */
  it('is dirty after the encoding changes', () => {
    const state = EditorState.create({ doc: 'hello' });
    const doc = docWith({ editorState: state, savedDoc: state.doc, encoding: 'utf-8' });

    expect(isDirty(doc)).toBe(false);
    expect(isDirty({ ...doc, encoding: 'utf-8-bom' })).toBe(true);
  });

  /**
   * `markSaved` takes the values it was handed rather than re-reading the
   * document, and this is the case that needs it: the user changes the encoding
   * again while a write is in flight. The document must stay dirty, because the
   * file on disk has the *old* encoding -- recording the current one would
   * leave it looking clean while holding a setting the file does not have.
   */
  it('records the encoding it was given, not the one the document now holds', () => {
    const state = EditorState.create({ doc: 'hello' });
    const doc = docWith({ editorState: state, savedDoc: state.doc, encoding: 'utf-8' });
    store.setState((prev) => ({ ...prev, documents: [doc], activeDocumentId: doc.id }));

    // The write went out as utf-8; the user picked UTF-16 LE before it landed.
    store.setState((prev) => ({
      ...prev,
      documents: prev.documents.map((d) => ({ ...d, encoding: 'utf-16le' as const })),
    }));
    markSaved(doc.id, state.doc, 'utf-8', doc.lineEnding);

    expect(store.getState().documents[0]!.savedEncoding).toBe('utf-8');
    expect(isDirty(store.getState().documents[0]!)).toBe(true);
  });
});

/**
 * This is the highest-risk logic in Checkpoint B: a Cancel anywhere in the
 * list must abort the entire quit, and a Save that silently failed (or was
 * itself cancelled, e.g. Save As) must be treated the same as Cancel -- never
 * as permission to proceed as though the file were written. Both `prompt` and
 * `save` are plain stubs here; no DOM and no IPC are involved, which is the
 * whole reason the sequence was pulled out of the `app:close-requested`
 * handler into a pure function.
 */
describe('resolveDocumentsBeforeQuit', () => {
  it('resolves true without prompting when every document is clean', async () => {
    const docs = [cleanDoc({ filePath: 'a.md' }), cleanDoc({ filePath: 'b.md' })];
    const prompt = vi.fn<(name: string) => Promise<SaveChoice>>();
    const save = vi.fn<(doc: Document) => Promise<boolean>>();

    const result = await resolveDocumentsBeforeQuit(docs, prompt, save);

    expect(result).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('resolves true and saves once when the one dirty document is saved', async () => {
    const doc = dirtyDoc({ filePath: 'a.md' });
    const prompt = vi.fn<(name: string) => Promise<SaveChoice>>().mockResolvedValue('save');
    const save = vi.fn<(doc: Document) => Promise<boolean>>().mockResolvedValue(true);

    const result = await resolveDocumentsBeforeQuit([doc], prompt, save);

    expect(result).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(doc);
  });

  it("does not save when the user picks Don't Save", async () => {
    const doc = dirtyDoc({ filePath: 'a.md' });
    const prompt = vi.fn<(name: string) => Promise<SaveChoice>>().mockResolvedValue('dontsave');
    const save = vi.fn<(doc: Document) => Promise<boolean>>();

    const result = await resolveDocumentsBeforeQuit([doc], prompt, save);

    expect(result).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('resolves false and prompts no further documents when the user picks Cancel', async () => {
    const doc = dirtyDoc({ filePath: 'a.md' });
    const prompt = vi.fn<(name: string) => Promise<SaveChoice>>().mockResolvedValue('cancel');
    const save = vi.fn<(doc: Document) => Promise<boolean>>();

    const result = await resolveDocumentsBeforeQuit([doc], prompt, save);

    expect(result).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('stops at the second of three dirty documents when it is cancelled, never prompting the third', async () => {
    const docs = [
      dirtyDoc({ filePath: 'a.md' }),
      dirtyDoc({ filePath: 'b.md' }),
      dirtyDoc({ filePath: 'c.md' }),
    ];
    const prompt = vi
      .fn<(name: string) => Promise<SaveChoice>>()
      .mockResolvedValueOnce('dontsave')
      .mockResolvedValueOnce('cancel')
      .mockResolvedValueOnce('dontsave'); // would prove the third was (wrongly) reached
    const save = vi.fn<(doc: Document) => Promise<boolean>>();

    const result = await resolveDocumentsBeforeQuit(docs, prompt, save);

    expect(result).toBe(false);
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(prompt).toHaveBeenNthCalledWith(1, 'a.md');
    expect(prompt).toHaveBeenNthCalledWith(2, 'b.md');
  });

  it('resolves false when Save is chosen but the save fails or is cancelled (e.g. a cancelled Save As)', async () => {
    const doc = dirtyDoc({ filePath: 'a.md' });
    const prompt = vi.fn<(name: string) => Promise<SaveChoice>>().mockResolvedValue('save');
    const save = vi.fn<(doc: Document) => Promise<boolean>>().mockResolvedValue(false);

    const result = await resolveDocumentsBeforeQuit([doc], prompt, save);

    expect(result).toBe(false);
  });

  it('prompts documents in array order', async () => {
    const docs = [dirtyDoc({ filePath: 'a.md' }), dirtyDoc({ filePath: 'b.md' })];
    const seen: string[] = [];
    const prompt = vi
      .fn<(name: string) => Promise<SaveChoice>>()
      .mockImplementation(async (name) => {
        seen.push(name);
        return 'dontsave';
      });
    const save = vi.fn<(doc: Document) => Promise<boolean>>();

    await resolveDocumentsBeforeQuit(docs, prompt, save);

    expect(seen).toEqual(['a.md', 'b.md']);
  });
});

/**
 * Save As can move a document to a different folder, and the stored `filePath`
 * is the only record of that: `preview/pane.ts` derives the `dir=` on every
 * relative image URL from it on each render (design §5.7). Writing it to the
 * wrong document, or not at all, leaves every image in the preview 404ing —
 * silently, because a broken image looks the same as one that was never there.
 */
describe('save-as records the new path on the document it saved', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(WriteFile).mockResolvedValue(undefined as never);
    // `currentText` reads the live view's document for the *active* tab, so
    // one has to exist. A stub rather than a real EditorView keeps this file
    // in the node environment: the whole rest of it tests pure functions, and
    // opting the file into jsdom to satisfy one field would slow every one of
    // them. `.state.doc` is all `currentText` touches.
    const stub = { state: { doc: EditorState.create({ doc: 'hello' }).doc } };
    setEditorView(stub as unknown as EditorView);
  });

  function seed(activeId: string | null, docs: Document[]): void {
    store.setState(() => ({
      documents: docs,
      activeDocumentId: activeId,
      isDark: false,
      closedPaths: [],
      activeFormats: '',
      pinnedToolbarCommands: [],
      previewSplitRatio: 0.5,
      syncScroll: true,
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

  function pathOf(id: string): string | null {
    return store.getState().documents.find((d) => d.id === id)!.filePath;
  }

  it('records the new folder when the saved document is the active one', async () => {
    seed('a', [cleanDoc({ id: 'a' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('D:\\elsewhere\\moved.md');

    await saveDocumentAs('a');

    expect(pathOf('a')).toBe('D:\\elsewhere\\moved.md');
  });

  // Saving a background tab must write the path onto that tab, not onto the
  // one on screen — otherwise the visible document's images start resolving
  // against a folder it was never saved to.
  it('records it on the background document, not the active one', async () => {
    seed('front', [cleanDoc({ id: 'front' }), cleanDoc({ id: 'back' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('D:\\elsewhere\\moved.md');

    await saveDocumentAs('back');

    expect(pathOf('back')).toBe('D:\\elsewhere\\moved.md');
    expect(pathOf('front')).toBeNull();
  });

  it('records nothing when the dialog is cancelled', async () => {
    seed('a', [cleanDoc({ id: 'a' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('');

    await saveDocumentAs('a');

    expect(pathOf('a')).toBeNull();
    expect(RememberOpened).not.toHaveBeenCalled();
  });

  it('starts in the folder the document is in', async () => {
    seed('a', [cleanDoc({ id: 'a', filePath: 'C:\\notes\\a.md' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('');

    await saveDocumentAs('a');

    expect(ShowSaveDialog).toHaveBeenCalledWith('a.md', 'the folder');
  });

  /** Two tabs over one file: whichever is saved last throws the other away. */
  it('refuses a file that is open in another tab', async () => {
    const other = cleanDoc({ id: 'b', filePath: 'C:\\b.md' });
    seed('a', [cleanDoc({ id: 'a' }), other]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('C:\\b.md');
    vi.mocked(findOpenFile).mockReturnValueOnce(other);

    expect(await saveDocumentAs('a')).toBe(false);

    expect(WriteFile).not.toHaveBeenCalled();
    expect(vi.mocked(showNotice).mock.lastCall?.[0]).toContain('b.md is open in another tab');
  });

  it('says why when it cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    seed('a', [cleanDoc({ id: 'a' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('C:\\b.md');
    vi.mocked(WriteFile).mockRejectedValueOnce('write C:\\b.md: rename: Access is denied.');

    expect(await saveDocumentAs('a')).toBe(false);

    expect(showNotice).toHaveBeenLastCalledWith("Couldn't save b.md: Access is denied.");
  });

  /** A new name is a file opened, as far as File > Open Recent is concerned. */
  it('puts the new name at the top of Open Recent', async () => {
    seed('a', [cleanDoc({ id: 'a' })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('D:\\elsewhere\\moved.md');

    await saveDocumentAs('a');

    expect(RememberOpened).toHaveBeenCalledWith('D:\\elsewhere\\moved.md');
  });
});

/**
 * SPEC §7.4's bar does not block, so the save itself has to refuse to replace
 * another program's changes without asking. Every save route -- Ctrl+S, the
 * close prompt, the quit prompt -- goes through `saveDocument`.
 */
describe('saving over a change on disk', () => {
  const disk = { content: 'theirs', encoding: 'utf-8', lineEnding: 'crlf', mixed: false } as const;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(WriteFile).mockResolvedValue(undefined as never);
    // As in the save-as block above: `currentText` needs a view to exist, and
    // `.state.doc` is all it reads. None of these documents is active.
    const stub = { state: { doc: EditorState.create({ doc: 'hello' }).doc } };
    setEditorView(stub as unknown as EditorView);
  });

  function seed(docs: Document[]): void {
    store.setState(() => ({
      documents: docs,
      activeDocumentId: null,
      isDark: false,
      closedPaths: [],
      activeFormats: '',
      pinnedToolbarCommands: [],
      previewSplitRatio: 0.5,
      syncScroll: true,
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

  function stored(id: string): Document {
    return store.getState().documents.find((d) => d.id === id)!;
  }

  it('asks first, and writes nothing when the answer is Cancel', async () => {
    seed([dirtyDoc({ id: 'a', filePath: 'C:\\a.md', diskChange: disk })]);
    vi.mocked(confirmOverwrite).mockResolvedValue(false);

    expect(await saveDocument('a')).toBe(false);

    expect(confirmOverwrite).toHaveBeenCalledWith('a.md');
    expect(WriteFile).not.toHaveBeenCalled();
    expect(stored('a').diskChange).toBe(disk);
  });

  it('writes, and settles the conflict, when the answer is Overwrite', async () => {
    seed([dirtyDoc({ id: 'a', filePath: 'C:\\a.md', diskChange: disk })]);
    vi.mocked(confirmOverwrite).mockResolvedValue(true);

    expect(await saveDocument('a')).toBe(true);

    expect(vi.mocked(WriteFile).mock.lastCall?.[1]).toBe('hello!');
    expect(stored('a').diskChange).toBeNull();
    expect(isDirty(stored('a'))).toBe(false);
  });

  // Nothing to overwrite, and saving is how a deleted file comes back.
  it('recreates a deleted file without asking', async () => {
    seed([cleanDoc({ id: 'a', filePath: 'C:\\a.md', diskChange: 'deleted' })]);

    expect(await saveDocument('a')).toBe(true);

    expect(confirmOverwrite).not.toHaveBeenCalled();
    expect(WriteFile).toHaveBeenCalled();
    expect(stored('a').diskChange).toBeNull();
  });

  it('does not ask when nothing changed on disk', async () => {
    seed([dirtyDoc({ id: 'a', filePath: 'C:\\a.md' })]);

    expect(await saveDocument('a')).toBe(true);

    expect(confirmOverwrite).not.toHaveBeenCalled();
  });

  // A new path is a new file, whatever the old one's disk was doing.
  it('lets Save As settle the conflict', async () => {
    seed([dirtyDoc({ id: 'a', filePath: 'C:\\a.md', diskChange: disk })]);
    vi.mocked(ShowSaveDialog).mockResolvedValue('D:\\b.md');

    expect(await saveDocumentAs('a')).toBe(true);

    expect(stored('a').diskChange).toBeNull();
  });
});

/**
 * `openPaths` is the one implementation of "turn these paths into tabs", shared
 * by File > Open and by a drop on the window (ui/filedrop.ts). It was extracted
 * from `openFiles` for that second caller, and these tests exist because the
 * extraction created a seam nothing was watching: mutating `openFiles` to pass
 * an empty list left the whole suite green.
 */
describe('opening paths as tabs', () => {
  function contentsFor(path: string) {
    return { path, content: 'body of ' + path, encoding: 'utf-8', lineEnding: 'lf', mixed: false };
  }

  beforeEach(() => {
    vi.mocked(openDocumentInNewTab).mockClear();
    vi.mocked(ReadFile).mockReset();
    vi.mocked(ShowOpenDialog).mockReset();
  });

  it('opens a tab per path, in the order given', async () => {
    vi.mocked(ReadFile).mockImplementation(async (path: string) => contentsFor(path) as never);

    await openPaths(['a.md', 'b.md']);

    expect(vi.mocked(openDocumentInNewTab).mock.calls.map(([c]) => c.path)).toEqual([
      'a.md',
      'b.md',
    ]);
  });

  /**
   * One bad file must not cost the user the rest of the drop. A multi-file drop
   * or a multi-select can easily include something locked, deleted since, or on
   * a disconnected drive.
   */
  it('skips a file it cannot read and still opens the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(ReadFile).mockImplementation(async (path: string) => {
      if (path === 'gone.md') throw new Error('ENOENT');
      return contentsFor(path) as never;
    });

    await openPaths(['gone.md', 'here.md']);

    expect(vi.mocked(openDocumentInNewTab).mock.calls.map(([c]) => c.path)).toEqual(['here.md']);
    expect(showNotice).toHaveBeenLastCalledWith("Couldn't open gone.md: ENOENT");
  });

  it('says which files were in an old text format', async () => {
    vi.mocked(ReadFile).mockImplementation(
      async (path: string) =>
        ({ ...contentsFor(path), convertedFrom: path === 'old.md' ? 'Windows-1250' : '' }) as never,
    );
    vi.mocked(showNotice).mockClear();

    await openPaths(['new.md']);
    expect(showNotice).not.toHaveBeenCalled();

    await openPaths(['C:\\x\\new.md', 'old.md']);
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(showNotice).mock.lastCall?.[0]).toContain('\n\nold.md (Windows-1250)\n\n');
  });

  /** Every route into openPaths -- the dialog, a drop, a launch -- feeds Open Recent. */
  it('puts each file it opened in Open Recent, and none it could not read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(RememberOpened).mockClear();
    vi.mocked(ReadFile).mockImplementation(async (path: string) => {
      if (path === 'gone.md') throw new Error('ENOENT');
      return contentsFor(path) as never;
    });

    await openPaths(['a.md', 'gone.md', 'b.md']);

    expect(vi.mocked(RememberOpened).mock.calls).toEqual([['a.md'], ['b.md']]);
  });

  it('opens what the dialog returned', async () => {
    vi.mocked(ShowOpenDialog).mockResolvedValue(['picked.md']);
    vi.mocked(ReadFile).mockImplementation(async (path: string) => contentsFor(path) as never);

    await openFiles();

    expect(vi.mocked(openDocumentInNewTab).mock.calls.map(([c]) => c.path)).toEqual(['picked.md']);
  });

  /** A cancelled or failed dialog opens nothing, rather than throwing at the caller. */
  it('opens nothing when the dialog fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(ShowOpenDialog).mockRejectedValue(new Error('no dialog'));

    await expect(openFiles()).resolves.toBeUndefined();

    expect(openDocumentInNewTab).not.toHaveBeenCalled();
  });
});
