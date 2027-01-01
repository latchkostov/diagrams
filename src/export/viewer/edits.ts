// Asking for a live edit (src/live/session/edits.ts) in an exported file: the file has all its code, so an edit is made
// at once. Nothing downloads, waits, is dropped or offers Retry.

import { t } from "../../i18n";
import type { AskEdit, EditHost } from "../../live/session/edits";
import * as edits from "./liveEdits"; // What can't happen in a file does nothing there, and has no result.
import { notify } from "./toast";

const none = () => {};
export const editsFor =
  ({ locked }: EditHost): AskEdit =>
  (_, edit) =>
    locked() ? void notify(t("planning.slowMotion")) : edit(edits as never, () => true);
export const editsWaiting = () => false;
export { none as forgetEdits, none as preloadEdits };
export const sayDropped = () => void notify(t("liveSession.askedChanged"));

/** Nothing adds to a file's diagram. */
export const addedHere = () => false;
