/**
 * Compare (SPEC §7.4, design §4.40): the file as it is on disk beside the text
 * in the editor, with what differs marked. Look only, by the owner's choice --
 * the answer is still Reload or Keep mine, for the whole file.
 *
 * Loaded on the first Compare (`ui/diskbar.ts`), which is what keeps
 * `@codemirror/merge` out of the startup bundle.
 */
import { MergeView } from '@codemirror/merge';
import { EditorState, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdownSupport } from '../editor/highlight';
import { hashpadTheme } from '../editor/theme';
import { keepMine, reloadFromDisk } from '../files/diskwatch';
import { currentText, displayName } from '../files/fileops';
import { store } from '../state/appcontext';
import type { AppState, DiskFile, Document } from '../state/document';
import { ENCODING_LABELS, LINE_ENDING_LABELS } from './statusbar';

/** The document and the disk's version of it, or null when there is nothing to compare. */
function comparable(state: AppState, id: string): { doc: Document; disk: DiskFile } | null {
  const doc = state.documents.find((candidate) => candidate.id === id);
  const disk = doc?.diskChange ?? null;
  return !doc || disk === null || disk === 'deleted' ? null : { doc, disk };
}

/**
 * One wash for both sides rather than red and green: neither version is the
 * old one. The library's own rules are hard-coded colours, which SPEC §5.3
 * keeps in variables.css.
 */
const compareTheme = EditorView.theme({
  '.cm-content': { padding: '8px 0', maxWidth: 'none' },
  '.cm-line': { padding: '0 20px' },
  '&.cm-merge-a .cm-changedLine, &.cm-merge-b .cm-changedLine': {
    backgroundColor: 'var(--accent-subtle)',
  },
  '&.cm-merge-a .cm-changedText, &.cm-merge-b .cm-changedText': {
    background: 'var(--selection)',
  },
  '.cm-collapsedLines': {
    padding: '4px 20px',
    background: 'var(--bg-hover)',
    color: 'var(--fg-secondary)',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--size-ui)',
  },
});

function side(doc: Text) {
  return {
    doc,
    extensions: [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.lineWrapping,
      ...markdownSupport(),
      // First, because the earlier of two themes wins.
      compareTheme,
      hashpadTheme,
    ],
  };
}

function format(file: Pick<Document, 'encoding' | 'lineEnding'>): string {
  return `${ENCODING_LABELS[file.encoding]}, ${LINE_ENDING_LABELS[file.lineEnding]}`;
}

/**
 * Builds the window without showing it; null when the file has nothing to
 * compare. Split from `openCompare` because jsdom has no `showModal()`.
 */
export function buildCompareDialog(id: string): HTMLDialogElement | null {
  const first = comparable(store.getState(), id);
  if (first === null) return null;

  const dialog = document.createElement('dialog');
  dialog.className = 'compare-dialog';
  dialog.setAttribute('aria-labelledby', 'compare-dialog-title');

  const title = document.createElement('h2');
  title.id = 'compare-dialog-title';
  title.className = 'settings-dialog__title';
  title.textContent = `Compare: ${displayName(first.doc)}`;

  // The one scroller for both sides, and focusable so the keyboard scrolls it.
  const body = document.createElement('div');
  body.className = 'compare-dialog__body';
  body.tabIndex = 0;
  body.setAttribute('role', 'group');
  body.setAttribute('aria-label', 'The two versions');

  const close = (): void => {
    // jsdom's <dialog> has no close(); see buildSettingsDialog.
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.dispatchEvent(new Event('close'));
  };

  let merge: MergeView | null = null;
  const render = (): void => {
    const now = comparable(store.getState(), id);
    // Answered, deleted, or back to what it was: the bar says which.
    if (now === null) {
      close();
      return;
    }
    merge?.destroy();

    const headings = document.createElement('div');
    headings.className = 'compare-dialog__headings';
    for (const text of ['On disk', 'Yours']) {
      const heading = document.createElement('h3');
      heading.textContent = text;
      headings.append(heading);
    }

    const disk = now.doc.editorState.toText(now.disk.content);
    const mine = currentText(now.doc);
    body.replaceChildren(headings);
    // Without this the window shows the same text twice and no reason for it.
    if (disk.eq(mine)) {
      const note = document.createElement('p');
      note.className = 'compare-dialog__note';
      note.textContent =
        `The text is the same. The file on disk is ${format(now.disk)}; ` +
        `yours is ${format(now.doc)}.`;
      body.append(note);
    }
    merge = new MergeView({
      a: side(disk),
      b: side(mine),
      parent: body,
      gutter: false,
      collapseUnchanged: {},
      // Bounded by time, not by the library's default of 500 changed
      // characters: past that it marks the whole document, and 20 words
      // changed in 120 kB was past it (found in 24 ms this way).
      diffConfig: { timeout: 1000 },
    });
  };

  const actions = document.createElement('div');
  actions.className = 'settings-dialog__actions';
  const button = (className: string, label: string, act?: (id: string) => void) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = label;
    el.addEventListener('click', () => {
      close();
      act?.(id);
    });
    return el;
  };
  const answers = document.createElement('div');
  answers.className = 'compare-dialog__answers';
  answers.append(
    button('settings-dialog__button', 'Reload', reloadFromDisk),
    button('settings-dialog__button', 'Keep mine', keepMine),
  );
  actions.append(answers, button('settings-dialog__close', 'Close'));

  dialog.append(title, body, actions);
  render();

  const unsubscribe = store.subscribe((state) => comparable(state, id)?.disk ?? null, render);
  dialog.addEventListener('close', () => {
    unsubscribe();
    merge?.destroy();
    dialog.remove();
  });
  return dialog;
}

/** The bar's Compare button. One copy at a time. */
export function openCompare(id: string): void {
  if (document.querySelector('.compare-dialog') !== null) return;
  const dialog = buildCompareDialog(id);
  if (dialog === null) return;
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLElement>('.compare-dialog__body')?.focus();
}
