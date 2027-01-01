/**
 * Open/save orchestration against the single central store and the Go IPC
 * bindings. This is the layer the menu and the keyboard both call into (see
 * editor/extensions.ts and main.ts) so there is exactly one implementation of
 * "what Ctrl+O does" no matter which trigger fired it.
 *
 * `store` and the active view (via `getEditorView()`) come from
 * `state/appcontext.ts`, not from `main.ts` — main.ts imports the
 * orchestration functions below to route `hashpad:command` events, so
 * importing them back from main.ts would recreate the circular dependency
 * that module used to have with this one.
 *
 * This file and `files/documentops.ts` import each other (this one for
 * `openDocumentInNewTab`, so `openFiles` has exactly one implementation of
 * "add a tab" to call; documentops.ts for `saveDocument`/`displayName`, so
 * `closeDocumentWithPrompt` saves the right buffer). That is safe: every
 * binding crossing the cycle is a hoisted `function` export, never a `const`
 * evaluated at module-load time, and nothing on either side calls into the
 * other at module scope — only from inside functions invoked later, by which
 * point both modules have finished initialising.
 */
import type { Text } from '@codemirror/state';
import { ReadFile, ShowOpenDialog, ShowSaveDialog, WriteFile } from '../../wailsjs/go/app/App';
import {
  documentDirOf,
  findOpenFile,
  openDocumentInNewTab,
  type FileContentsLike,
} from './documentops';
import { rememberOpened } from './recent';
import { confirmOverwrite, showNotice, type SaveChoice } from '../ui/confirmdialog';
import { failureReason, showFailure } from '../ui/failure';
import { isDirty, type Document, type Encoding, type LineEnding } from '../state/document';
import { getEditorView, store } from '../state/appcontext';

/** A path's last part. Both separators: Windows paths, and a Linux port's. */
export function fileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
}

/** Basename of a path, or `Untitled` for a document never saved to disk. */
export function displayName(doc: Document): string {
  return doc.filePath === null ? 'Untitled' : fileName(doc.filePath);
}

/**
 * What the OS window title bar shows. This is the only feedback the user has
 * for dirty state until Checkpoint C's tab bar lands, so the marker matters.
 */
export function windowTitle(doc: Document | null): string {
  if (!doc) return 'Hashpad';
  const marker = isDirty(doc) ? '• ' : '';
  return `${marker}${displayName(doc)} — Hashpad`;
}

/** Looks up a document by id without assuming it is the active one. */
function findDocument(id: string): Document | null {
  return store.getState().documents.find((doc) => doc.id === id) ?? null;
}

/**
 * The text that should be written for `doc` right now. The active document's
 * authoritative text lives in the live `EditorView` — that is what the user is
 * looking at and typing into. Every other document's text was last written
 * into its own `editorState` by the update listener (editor/extensions.ts)
 * the moment before it stopped being active, and nothing touches it again
 * until it becomes active once more, so `doc.editorState.doc` is exactly as
 * current for a background document as `view.state.doc` is for the active
 * one. Reading the wrong one of these two sources for a given document is
 * the single easiest way to save a stale or wrong buffer.
 *
 * Exported for files/diskwatch.ts, which measures a change on disk against
 * exactly this.
 */
export function currentText(doc: Document): Text {
  return doc.id === store.getState().activeDocumentId
    ? getEditorView().state.doc
    : doc.editorState.doc;
}

/**
 * Records what just reached the disk, so `isDirty` for that document goes
 * false. Exported (rather than kept module-private) purely so
 * fileops.test.ts can exercise it directly against the store without going
 * through the DOM-/IPC-bound `saveActive`/`saveActiveAs`.
 *
 * Takes the encoding and line ending as well as the text, and takes them as
 * *arguments* rather than reading them off the document. They are part of what
 * `WriteFile` wrote, so they need the same treatment the text already gets:
 * captured before the IPC round trip and replayed here, or a user who changes
 * the encoding again while a save is in flight ends up with a document that
 * claims to be clean while holding a setting the file does not have.
 *
 * A successful write also settles any change on disk (SPEC §7.4): whatever was
 * there, the file now holds exactly this.
 */
export function markSaved(
  id: string,
  savedDoc: Text,
  savedEncoding: Encoding,
  savedLineEnding: LineEnding,
): void {
  store.setState((prev) => ({
    ...prev,
    documents: prev.documents.map((doc) =>
      doc.id === id ? { ...doc, savedDoc, savedEncoding, savedLineEnding, diskChange: null } : doc,
    ),
  }));
}

/**
 * What to tell the user about files read from an old encoding, or '' when none
 * was. Said when a file is opened, and not again when the last tabs are
 * restored.
 */
export function convertedNote(files: readonly FileContentsLike[]): string {
  const converted = files.filter((file) => file.convertedFrom);
  if (converted.length === 0) return '';
  const names = converted.map((file) => `${fileName(file.path)} (${file.convertedFrom})`);
  return (
    `Opened from an older text format:\n\n${names.join('\n')}\n\n` +
    'Saving stores it as UTF-8, which every modern program can read. ' +
    'If some letters look wrong, close it without saving.'
  );
}

/**
 * Reads each path and gives it a tab. One unreadable file is skipped rather
 * than abandoning the rest -- with a multi-select or a multi-file drop, the
 * others are still perfectly openable. What went wrong is said once, at the
 * end, in one message.
 *
 * Split out of `openFiles` so the dialog and the drop (`ui/filedrop.ts`) share
 * one implementation of "turn these paths into tabs". The two differ only in
 * where the paths come from, and that difference is the caller's business.
 */
export async function openPaths(paths: readonly string[]): Promise<void> {
  const failures: string[] = [];
  const opened: FileContentsLike[] = [];
  for (const path of paths) {
    let contents;
    try {
      contents = await ReadFile(path);
    } catch (error) {
      console.error(`hashpad: failed to read ${path}`, error);
      failures.push(`Couldn't open ${fileName(path)}: ${failureReason(error)}`);
      continue;
    }

    openDocumentInNewTab(contents);
    opened.push(contents);
    void rememberOpened(contents.path);
  }

  const message = [failures.join('\n'), convertedNote(opened)].filter((part) => part !== '');
  // Not awaited: start-up goes on behind it (session.ts).
  if (message.length > 0) void showNotice(message.join('\n\n'));
}

/**
 * File > Open. Checkpoint C: each opened file becomes its own tab via
 * `documentops.ts`'s `openDocumentInNewTab` — opening a file no longer
 * discards anything, so there is nothing to confirm first.
 */
export async function openFiles(): Promise<void> {
  let paths: string[];
  try {
    paths = await ShowOpenDialog();
  } catch (error) {
    await showFailure('show the Open window', error);
    return;
  }

  await openPaths(paths);
}

/**
 * Saves the document identified by `id`, whether or not it is the active
 * tab. This is the fix for a latent wrong-file write: an earlier version of
 * this module only ever saved whichever document the store considered
 * active, which was safe only while there was exactly one document.
 * `closeDocumentWithPrompt` (documentops.ts) may be asked to save a
 * background tab, and `resolveDocumentsBeforeQuit` iterates every dirty
 * document in the list — both need to save the document they were actually
 * given, not whatever happens to be on screen.
 *
 * Returns false whenever the file did not end up written — an unknown id, a
 * cancelled Save As, or a rejected write. Callers use the return value to
 * decide whether it is safe to treat the document as no-longer-dirty, so a
 * failed write must never report true. The user is told why, unless `quiet`:
 * autosave has said it already.
 */
export async function saveDocument(id: string, quiet = false): Promise<boolean> {
  let doc = findDocument(id);
  if (!doc) return false;
  if (doc.filePath === null) return saveDocumentAs(id);

  // SPEC §7.4's bar does not block, which makes it easy never to look at. A
  // save here would replace whatever another program put on disk -- a `git
  // pull`, say -- so it asks first. Every save route comes through this one
  // function: Ctrl+S, the close prompt, the quit prompt. Autosave filters these
  // documents out before getting here (autosave.ts), so the question is never
  // asked on a timer. A deleted file has nothing to overwrite, and saving is
  // how it comes back, so that one goes straight through.
  if (doc.diskChange !== null && doc.diskChange !== 'deleted') {
    if (!(await confirmOverwrite(displayName(doc)))) return false;
    // Re-read: the answer took as long as the user did.
    doc = findDocument(id);
    if (!doc || doc.filePath === null) return false;
  }

  // Captured once, before the IPC round trip: if this read the text again
  // after the `await` instead, and the user kept typing while the write was
  // in flight, `savedDoc` would end up recording text that was never
  // actually written to disk — the document would look clean while still
  // holding unsaved changes.
  const snapshot = currentText(doc);
  try {
    await WriteFile(doc.filePath, snapshot.toString(), doc.encoding, doc.lineEnding);
  } catch (error) {
    if (quiet) console.error(`hashpad: failed to save ${doc.filePath}`, error);
    // Not awaited: autosave has other documents to get to.
    else void showFailure(`save ${displayName(doc)}`, error);
    return false;
  }

  // `doc` was captured before the await, so these are the values that were
  // actually written -- not whatever the store holds now.
  markSaved(doc.id, snapshot, doc.encoding, doc.lineEnding);
  return true;
}

/** File > Save. Thin wrapper: saves whichever document is currently active. */
export async function saveActive(): Promise<boolean> {
  const id = store.getState().activeDocumentId;
  if (id === null) return false;
  return saveDocument(id);
}

/**
 * Save As for the document identified by `id`. `ShowSaveDialog` returns `""`
 * on cancel — a normal outcome, not an error.
 */
export async function saveDocumentAs(id: string): Promise<boolean> {
  const doc = findDocument(id);
  if (!doc) return false;

  let path: string;
  try {
    path = await ShowSaveDialog(displayName(doc), documentDirOf(doc.filePath));
  } catch (error) {
    await showFailure('show the Save As window', error);
    return false;
  }
  if (path === '') return false;

  // Two tabs over one file are two texts, and whichever is saved last wins.
  const other = findOpenFile(path);
  if (other !== undefined && other.id !== id) {
    await showNotice(
      `${displayName(other)} is open in another tab, so it was not replaced.\n\n` +
        'Close that tab first, or save under another name.',
    );
    return false;
  }

  // Same reasoning as saveDocument: capture the snapshot once, before the
  // WriteFile round trip, and use that exact snapshot for both the bytes
  // written and the recorded savedDoc.
  const snapshot = currentText(doc);
  try {
    await WriteFile(path, snapshot.toString(), doc.encoding, doc.lineEnding);
  } catch (error) {
    await showFailure(`save ${fileName(path)}`, error);
    return false;
  }

  store.setState((prev) => ({
    ...prev,
    documents: prev.documents.map((d) =>
      d.id === doc.id
        ? {
            ...d,
            filePath: path,
            savedDoc: snapshot,
            // Same reasoning as `saveDocument`'s `markSaved` call: these are the
            // values handed to `WriteFile` above, read off the pre-await `doc`.
            savedEncoding: doc.encoding,
            savedLineEnding: doc.lineEnding,
            // A new path is a new file. Whatever the old one's disk was doing is
            // no longer this document's business.
            diskChange: null,
          }
        : d,
    ),
  }));

  // The `filePath` write above is all a Save As into a different folder needs:
  // relative image paths in the preview resolve against a directory
  // `preview/pane.ts` derives from it on every render (design §5.7). Nothing
  // is published, so there is nothing here to keep in step.
  //
  // A new name is a file opened, as far as File > Open Recent is concerned.
  void rememberOpened(path);
  return true;
}

/** File > Save As. Thin wrapper: saves-as whichever document is currently active. */
export async function saveActiveAs(): Promise<boolean> {
  const id = store.getState().activeDocumentId;
  if (id === null) return false;
  return saveDocumentAs(id);
}

/**
 * The save-prompt sequence run before the window is allowed to close
 * (main.ts's `app:close-requested` handler). Pulled out as a pure function,
 * taking `prompt` and `save` as arguments rather than calling `confirmSave`/
 * `saveDocument` directly, so the one rule that matters here -- Cancel, or a
 * failed/cancelled Save, aborts the *entire* quit rather than merely skipping
 * that document -- is exercisable with plain stubs (fileops.test.ts), with no
 * DOM and no IPC involved.
 *
 * Written as a loop even though Checkpoint B only ever passed one document:
 * Checkpoint C adds tabs, and every dirty document in the list must be saved
 * to *its own* path -- see main.ts's `saveDocumentForQuit`, which is what
 * closes over each document's own id rather than reading the active one.
 */
export async function resolveDocumentsBeforeQuit(
  documents: Document[],
  prompt: (name: string) => Promise<SaveChoice>,
  save: (doc: Document) => Promise<boolean>,
): Promise<boolean> {
  for (const doc of documents) {
    if (!isDirty(doc)) continue;

    const choice = await prompt(displayName(doc));
    if (choice === 'cancel') return false;
    if (choice === 'dontsave') continue;

    // choice === 'save'. A save that failed, or a Save As the user cancelled,
    // must abort the quit exactly like Cancel would -- treating it as
    // permission to proceed would close the window over a document whose
    // text was never actually written to disk.
    if (!(await save(doc))) return false;
  }
  return true;
}
