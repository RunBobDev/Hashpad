// @vitest-environment jsdom
/**
 * Against the real diskwatch and a real merge view: what matters is which text
 * lands on which side, and that the buttons answer for the document shown.
 */
import { getChunks } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildExtensions } from '../editor/extensions';
import { handleDiskChange, handleDiskDeleted } from '../files/diskwatch';
import { setEditorView, store } from '../state/appcontext';
import { createUntitledDocument, type AppState, type Document } from '../state/document';
import { buildCompareDialog } from './comparedialog';

vi.mock('../../wailsjs/go/app/App', () => ({ SetWatchedFiles: vi.fn(async () => {}) }));
vi.mock('../../wailsjs/runtime/runtime', () => ({ EventsOn: vi.fn(() => () => {}) }));

const PATH = 'C:\\notes.md';
let view: EditorView;

/** One open document saying `saved`, with `typed` appended by the user since. */
function open(saved: string, typed: string): void {
  const editorState = EditorState.create({ doc: saved, extensions: buildExtensions(false) });
  const doc: Document = { ...createUntitledDocument(editorState), id: 'a', filePath: PATH };
  store.setState((prev): AppState => ({ ...prev, documents: [doc], activeDocumentId: 'a' }));
  view.setState(editorState);
  view.dispatch({ changes: { from: view.state.doc.length, insert: typed } });
}

function onDisk(content: string, lineEnding: 'lf' | 'crlf' = 'crlf'): void {
  handleDiskChange({ path: PATH, content, encoding: 'utf-8', lineEnding, mixed: false });
}

function show(): HTMLDialogElement {
  const dialog = buildCompareDialog('a')!;
  document.body.append(dialog);
  return dialog;
}

function text(dialog: HTMLElement, side: 'a' | 'b'): string {
  const editor = dialog.querySelector<HTMLElement>(`.cm-merge-${side}`)!;
  return EditorView.findFromDOM(editor)!.state.doc.toString();
}

function click(dialog: HTMLElement, label: string): void {
  [...dialog.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
}

beforeEach(() => {
  view = new EditorView({ parent: document.body });
  setEditorView(view);
});

afterEach(() => {
  view.destroy();
  document.body.replaceChildren();
});

describe('the Compare window', () => {
  it("puts the disk's text on the left and the editor's on the right", () => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');

    const dialog = show();

    expect([...dialog.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'On disk',
      'Yours',
    ]);
    expect(text(dialog, 'a')).toBe('one\ntheirs\n');
    expect(text(dialog, 'b')).toBe('one\nmine\n');
    expect(dialog.querySelector('h2')!.textContent).toBe('Compare: notes.md');
    expect(dialog.querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0);
    expect(dialog.querySelector('.compare-dialog__note')).toBeNull();
  });

  // Past the library's default limit the whole document counts as one change.
  it('still tells changed from unchanged with many edits in a long document', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `Line ${i} says something ordinary.`);
    open(lines.join('\n'), 'mine');
    onDisk(lines.map((l, i) => (i % 50 === 20 ? `A rather different line ${i}` : l)).join('\n'));

    const editor = EditorView.findFromDOM(show().querySelector<HTMLElement>('.cm-merge-a')!)!;
    // The 40 lines changed on disk, and the last line typed on.
    expect(getChunks(editor.state)!.chunks).toHaveLength(41);
  });

  it('cannot be typed in', () => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');

    const dialog = show();

    expect(
      [...dialog.querySelectorAll('.cm-content')].map((c) => c.getAttribute('contenteditable')),
    ).toEqual(['false', 'false']);
  });

  it('says so when only the encoding or the line endings differ', () => {
    open('one\n', '');
    view.dispatch({ changes: { from: 4, insert: 'two\n' } });
    onDisk('one\ntwo\n', 'lf');

    expect(show().querySelector('.compare-dialog__note')!.textContent).toBe(
      'The text is the same. The file on disk is UTF-8, LF; yours is UTF-8, CRLF.',
    );
  });

  it.each([
    ['Reload', 'one\ntheirs\n'],
    ['Keep mine', 'one\nmine\n'],
  ])('%s answers for the document, and the window goes', (label, expected) => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');
    const dialog = show();

    click(dialog, label);

    expect(view.state.doc.toString()).toBe(expected);
    expect(store.getState().documents[0]!.diskChange).toBeNull();
    expect(dialog.isConnected).toBe(false);
  });

  it('Close answers nothing', () => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');
    const dialog = show();

    click(dialog, 'Close');

    expect(view.state.doc.toString()).toBe('one\nmine\n');
    expect(store.getState().documents[0]!.diskChange).not.toBeNull();
    expect(dialog.isConnected).toBe(false);
  });

  it('follows the file when it changes again', () => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');
    const dialog = show();

    onDisk('one\ntheirs, edited\n');

    expect(text(dialog, 'a')).toBe('one\ntheirs, edited\n');
    expect(dialog.querySelectorAll('.cm-mergeView')).toHaveLength(1);
  });

  it.each([
    ['the file is deleted', () => handleDiskDeleted(PATH)],
    ['the file goes back to what it was', () => onDisk('one\n')],
  ])('closes when %s', (_, happen) => {
    open('one\n', 'mine\n');
    onDisk('one\ntheirs\n');
    const dialog = show();

    happen();

    expect(dialog.isConnected).toBe(false);
  });

  it('does not open when there is nothing to compare', () => {
    open('one\n', 'mine\n');
    expect(buildCompareDialog('a')).toBeNull();

    handleDiskDeleted(PATH);
    expect(buildCompareDialog('a')).toBeNull();
  });
});
