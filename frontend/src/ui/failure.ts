/**
 * Something the user asked for did not happen, said out loud. The console alone
 * is not telling anyone: a packaged app has none.
 */
import { showNotice } from './confirmdialog';

/**
 * Go wraps its errors on the way up -- `write C:\a.md: rename …: Access is
 * denied.` -- and only the last part says why. Wails rejects with a bare string,
 * not an Error.
 */
export function failureReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(text.lastIndexOf(': ') + 1).trim();
}

/** `what` finishes the sentence: "Couldn't save notes.md: Access is denied." */
export function showFailure(what: string, error: unknown): Promise<void> {
  console.error(`hashpad: couldn't ${what}`, error);
  return showNotice(`Couldn't ${what}: ${failureReason(error)}`);
}
