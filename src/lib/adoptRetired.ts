import type { DiagramFile } from "../model/types";
import { RETIRED_EXAMPLES } from "../examples/retired";
import { notify } from "../interop/ui/toast";
import { safeStorage } from "./storage";
import {
  _io,
  getCurrent,
  getOriginal,
  getPrivacyFlags,
  hasLibraryEntry,
  UNTITLED,
  withPrivacyField,
} from "./diagramIO";

/** A library slug derived from a retired slug and its stored edits: tabs adopting the same edits write one entry. */
function retiredCopySlug(slug: string, raw: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const ch of `${slug}:${raw}`) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return _io.LIBRARY_SLUG_PREFIX + (a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0")).slice(0, 12);
}

/** When Your diagrams can't take them, the edits stay where they are and one notice offers them all as downloads. */
function offerRetiredEdits(failed: readonly DiagramFile[]): void {
  const titles = failed.map((d) => d.title.trim() || UNTITLED);
  notify(
    `${failed.length === 1 ? `Your edits to "${titles[0]}", an example that has been replaced,` : `Your edits to ${failed.length} examples that have been replaced`} couldn't be moved to Your diagrams: this browser's storage is full. Download them now, or free up space (File → Your diagrams…) and reload.`,
    {
      kind: "error",
      duration: 60_000,
      action: {
        label: "Download edits",
        testId: "retired-edits-download",
        run: () =>
          void import("../interop/files").then(({ downloadText }) =>
            failed.forEach((d, i) =>
              downloadText(JSON.stringify(d, null, 2), `${titles[i]}.diagram.json`, "application/json"),
            ),
          ),
      },
    },
  );
}

/** The adopted copy holds exactly these edits, at least as private, and Your diagrams lists it: only then may the source go. */
function adoptionVerified(copy: string, edited: DiagramFile): boolean {
  if (!hasLibraryEntry(copy)) return false;
  if (edited.private === true && getPrivacyFlags(copy).private !== true) return false;
  const stored = getCurrent(copy);
  return !!stored && JSON.stringify(stored) === JSON.stringify(withPrivacyField(edited, false));
}

function ensureAdopted(copy: string, edited: DiagramFile): boolean {
  const document = getOriginal(copy);
  if (document && hasLibraryEntry(copy)) return true;
  try {
    if (document)
      _io.commitWrites([
        [
          _io.entryKey(copy),
          JSON.stringify(_io.summarize(copy, document, Date.now(), undefined, _io.entryFlags(edited))),
        ],
      ]);
    else _io.createLibraryEntry(edited, undefined, undefined, {}, undefined, copy);
    return true;
  } catch {
    return false;
  }
}

function adoptRetired(exclusive: boolean): string[] {
  const adopted: string[] = [];
  const failed: DiagramFile[] = [];
  for (const slug of Object.keys(RETIRED_EXAMPLES)) {
    const key = _io.AUTOSAVE_PREFIX + slug;
    const raw = safeStorage.getItem(key);
    const edited = raw === null ? undefined : _io.readDiagram(key);
    if (raw === null || !edited) continue;
    const copy = retiredCopySlug(slug, raw);
    if (_io.isDeleted(copy)) continue;
    if (!ensureAdopted(copy, edited)) {
      failed.push(edited);
      continue;
    }
    adopted.push(copy);
    if (exclusive && adoptionVerified(copy, edited)) safeStorage.removeItem(key);
  }
  if (failed.length) offerRetiredEdits(failed);
  if (adopted.length) _io.changed();
  return adopted;
}

export async function runAdoptRetired(lockName: string): Promise<string[]> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks?.request) return adoptRetired(false);
  return locks.request(lockName, () => adoptRetired(true));
}
