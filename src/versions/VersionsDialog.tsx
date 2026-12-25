import "./versions.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { compareVersions, countEntries } from "../compare/compare";
import { CompareView } from "../compare/CompareView";
import { countWords } from "../compare/exportText";
import type { VersionPair } from "../compare/request";
import { t, useLocale } from "../i18n";
import { formatList } from "../i18n/format";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { notify } from "../interop/ui/toast";
import { openCanvas } from "../lib/canvasBridge";
import {
  copyTitle,
  createLibraryDiagram,
  DRAFT_SLUG,
  getOriginal,
  isLibrarySlug,
  isLocalOnlySource,
  listLibrary,
  SHARED_SLUG,
  TUTORIAL_SLUG,
} from "../lib/diagramIO";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { saves } from "./hook";
import type { Cause, VersionRow } from "./plan";
import { saveVersion, settled } from "./recorder";
import { restoreVersion, sayRestored } from "./restore";
import { listVersions, nameVersion, putVersionsBack, readVersion, takeVersions } from "./store";
import { formatWhen } from "./when";

/** Versions shown at once; the rest a page at a time. */
const PAGE = 40;
const NAME_LIMIT = 80;

const causeWords: Record<Cause, () => string> = {
  opened: () => t("versions.causeOpened"),
  break: () => t("versions.causeBreak"),
  work: () => t("versions.causeWork"),
  ai: () => t("versions.causeAi"),
  deletion: () => t("versions.causeDeletion"),
  restore: () => t("versions.causeRestore"),
  tab: () => t("versions.causeTab"),
  cleared: () => t("versions.causeCleared"),
  saved: () => t("versions.causeSaved"),
};

/** Why this diagram has no history, or undefined for one of your own. */
function whyNone(slug: string): string | undefined {
  if (isLibrarySlug(slug)) return isLocalOnlySource(slug) ? t("versions.nonePrivate") : undefined;
  if (slug === DRAFT_SLUG) return t("versions.noneBlank");
  if (slug === SHARED_SLUG) return t("versions.noneShared");
  if (slug !== TUTORIAL_SLUG && getOriginal(slug)) return t("versions.noneExample");
  return t("versions.noneElsewhere");
}

/** How a version differs from now. */
type Difference = { same: boolean; text: string } | "unreadable";

/** Where the keyboard goes: to a version, or to the top (`id` undefined). A new object each time, so it goes again. */
type Focus = { id?: number };

interface Props {
  /** The open diagram, as it is now. */
  diagram: DiagramFile;
  slug: string;
  /** Opened to save a version: the name field has the keyboard. */
  save: boolean;
  onClose(): void;
}

/** File ▸ Versions ▸ Version history…: what the open diagram looked like earlier, on this device. */
export function VersionsDialog({ diagram, slug, save, onClose }: Props) {
  useLocale();
  const none = whyNone(slug);
  const viewing = saves.viewing(slug);
  const [rows, setRows] = useState<VersionRow[] | "failed">();
  const [shown, setShown] = useState(PAGE);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [renaming, setRenaming] = useState<number>();
  const [open, setOpen] = useState<{ row: VersionRow; version: DiagramFile; pair: VersionPair; same: boolean }>();
  /** Back from a comparison, or after a deletion took the button that had the keyboard. */
  const [last, setLast] = useState<Focus>();
  const nameField = useRef<HTMLInputElement>(null);
  const reason = useRef<HTMLParagraphElement>(null);
  const [refused, setRefused] = useState(false);
  const hint = useId();

  const list = Array.isArray(rows) ? rows : [];
  const load = useCallback(
    () =>
      settled()
        .then(() => listVersions(slug))
        .then(setRows, () => setRows("failed")),
    [slug],
  );
  useEffect(() => {
    if (!none) void load();
  }, [none, load]);

  const unavailable = rows === "failed";
  useEffect(() => {
    // Only when what had it is gone: never away from a button in use.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost && ((last && last.id === undefined) || unavailable)) (nameField.current ?? reason.current)?.focus();
  }, [last, unavailable]);

  // One version at a time is read and compared, between frames, and only rows that have been on screen.
  const differences = useRef(new Map<number, Promise<Difference>>());
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const differenceOf = useCallback(
    (row: VersionRow) => {
      let found = differences.current.get(row.id);
      if (!found) {
        found = line.current.then(async (): Promise<Difference> => {
          await new Promise((resolve) => setTimeout(resolve));
          const version = await readVersion(row);
          if (!version) return "unreadable";
          const words = countWords(countEntries(compareVersions(version, diagram).entries)).map((c) => c.text);
          return words.length
            ? { same: false, text: t("versions.since", { changes: formatList(words) }) }
            : { same: true, text: t("versions.same") };
        });
        line.current = found.catch(() => {});
        differences.current.set(row.id, found);
      }
      return found;
    },
    [diagram],
  );

  const say = (text: string, error = false) => setMessage({ text, error });
  const failed = () => say(t("versions.failed"), true);

  const saveNow = async () => {
    if (saving) return;
    setSaving(true);
    const kept = await saveVersion(slug, diagram, name.slice(0, NAME_LIMIT));
    setSaving(false);
    if (kept === "kept") {
      setName("");
      say(t("versions.saved"));
      await load();
    } else if (kept === "full" || kept === "no-room") say(t("versions.full"), true);
    else if (kept === "empty") say(t("versions.nothingToSave"), true);
    // Private by now, in another tab: `none` says so, in place of all this. (Deleted: the app has left the diagram.)
    else failed();
  };

  const rename = async (row: VersionRow, to: string) => {
    setRenaming(undefined);
    setLast({ id: row.id });
    if (to.trim() === (row.name ?? "")) return;
    const kept = await nameVersion(row.id, to.trim().slice(0, NAME_LIMIT)).catch(() => undefined);
    if (kept === "full") say(t("versions.full"), true);
    else if (kept !== "kept") failed();
    await load();
  };

  /** One version, or all of them. */
  const remove = async (one?: VersionRow) => {
    try {
      const taken = await takeVersions((row) => row.slug === slug && (!one || row.id === one.id));
      await load();
      // The version now in its place, else the one above it.
      const at = one ? list.indexOf(one) : -1;
      setLast({ id: one && (list[at + 1] ?? list[at - 1])?.id });
      notify(t("versions.deleted", { count: taken.length }), {
        action: {
          label: t("versions.undo"),
          run: () =>
            void putVersionsBack(taken)
              .then(load)
              .then(() => setLast({ id: taken.at(-1)?.row.id }), failed),
          testId: "versions-delete-undo",
        },
      });
    } catch {
      failed();
    }
  };

  const look = async (row: VersionRow) => {
    const version = await readVersion(row);
    const difference = await differenceOf(row);
    if (!version || difference === "unreadable") return say(t("versions.unreadable"), true);
    setMessage(undefined);
    setRefused(false);
    setLast({ id: row.id });
    setOpen({
      row,
      version,
      same: difference.same,
      pair: {
        older: {
          diagram: version,
          name: row.name ?? t("versions.versionFrom", { title: version.title, when: formatWhen(row.at) }),
        },
        newer: { diagram, name: t("compare.now", { title: diagram.title }) },
      },
    });
  };

  if (open) {
    const { pair, version, row, same } = open;
    const restore = () => {
      const done = restoreVersion(version);
      if (done === "refused") return setRefused(true);
      onClose();
      if (done === "restored") sayRestored(row.name ? isolate(row.name) : formatWhen(row.at));
    };
    const copy = () => {
      try {
        const title = copyTitle(
          version.title,
          listLibrary().map((e) => e.title),
        );
        const made = createLibraryDiagram({ ...version, title }, undefined, undefined, { sourceSlug: slug });
        onClose();
        openCanvas(made);
        notify(t("versions.copied", { title: isolate(title) }), { kind: "success" });
      } catch (error) {
        notify(error instanceof Error ? error.message : t("versions.failed"), { kind: "error" });
      }
    };
    return (
      <CompareView
        pair={pair}
        onSwap={() => setOpen({ ...open, pair: { older: pair.newer, newer: pair.older } })}
        onAnother={() => setOpen(undefined)}
        anotherLabel={t("versions.all")}
        problem={refused ? t("versions.refused") : undefined}
        actions={
          <>
            <button type="button" className="btn" onClick={copy} data-testid="versions-copy">
              {t("versions.openCopy")}
            </button>
            {!same && (
              <button type="button" className="btn btn-primary" onClick={restore} data-testid="versions-restore">
                {t("versions.restore")}
              </button>
            )}
          </>
        }
        onClose={onClose}
      />
    );
  }

  return (
    <Dialog
      title={t("file.versionHistoryTitle")}
      subtitle={none ? undefined : t("versions.rule")}
      icon={<Glyph name="stack" />}
      onClose={onClose}
      testId="versions"
      width={560}
      footer={
        list.length > 0 ? (
          <>
            <span className="ver-note">{t("versions.onDevice")}</span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void remove()}
              data-testid="versions-delete-all"
            >
              {t("versions.deleteAll")}
            </button>
          </>
        ) : undefined
      }
    >
      {none ? (
        <p className="ver-none" data-testid="versions-none">
          {none}
        </p>
      ) : (
        <>
          {!viewing && !unavailable && (
            <>
              <form
                className="ver-save"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveNow();
                }}
              >
                <input
                  ref={nameField}
                  className="ix-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={NAME_LIMIT}
                  placeholder={t("versions.namePlaceholder")}
                  aria-label={t("versions.nameLabel")}
                  aria-describedby={hint}
                  name="version-name"
                  autoComplete="off"
                  data-autofocus={save && last === undefined ? true : undefined}
                  data-testid="versions-name"
                />
                <button type="submit" className="btn btn-primary" aria-disabled={saving} data-testid="versions-save">
                  {t("versions.save")}
                </button>
              </form>
              <p className="ver-note" id={hint}>
                {t("versions.saveHint")}
              </p>
            </>
          )}
          {viewing && list.length > 0 && <p className="ver-note">{t("versions.noneViewing")}</p>}
          <p
            className={message?.error ? "cmp-error" : "ver-message"}
            role={message?.error ? "alert" : "status"}
            hidden={!message}
            data-testid="versions-message"
          >
            {message?.text}
          </p>
          {rows === undefined && <p className="ver-none">{t("common.loading")}</p>}
          {unavailable && (
            <p ref={reason} tabIndex={-1} className="ver-none" data-testid="versions-none">
              {t("versions.unavailable")}
            </p>
          )}
          {rows && !unavailable && !rows.length && (
            <p ref={reason} tabIndex={-1} className="ver-none" data-testid="versions-none">
              {viewing ? t("versions.noneViewing") : t("versions.empty")}
            </p>
          )}
          {list.length > 0 && (
            <ol className="ver-list" data-testid="versions-list">
              {list.slice(0, shown).map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  differenceOf={differenceOf}
                  focus={row.id === last?.id ? last : undefined}
                  renaming={renaming === row.id}
                  onOpen={() => void look(row)}
                  onRename={() => setRenaming(row.id)}
                  onRenamed={(to) => void rename(row, to)}
                  onDelete={() => void remove(row)}
                />
              ))}
            </ol>
          )}
          {list.length > shown && (
            <button
              type="button"
              className="btn ver-more"
              onClick={() => setShown(shown + PAGE)}
              data-testid="versions-more"
            >
              {t("versions.older", { count: list.length - shown })}
            </button>
          )}
        </>
      )}
    </Dialog>
  );
}

function Row(o: {
  row: VersionRow;
  differenceOf(row: VersionRow): Promise<Difference>;
  focus: Focus | undefined;
  renaming: boolean;
  onOpen(): void;
  onRename(): void;
  onRenamed(name: string): void;
  onDelete(): void;
}) {
  const { row, differenceOf, focus, renaming } = o;
  const item = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [difference, setDifference] = useState<Difference>();
  useEffect(() => {
    let here = true;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      differenceOf(row).then(
        (d) => here && setDifference(d),
        () => here && setDifference("unreadable"),
      );
    });
    seen.observe(item.current!);
    return () => {
      here = false;
      seen.disconnect();
    };
  }, [row, differenceOf]);
  useEffect(() => {
    if (focus && !renaming) button.current?.focus();
  }, [focus, renaming]);

  const when = formatWhen(row.at);
  const title = row.name ?? when;
  const unreadable = difference === "unreadable";
  return (
    <li ref={item} className="ver-row" data-testid={`version-${row.id}`} data-cause={row.cause}>
      {renaming ? (
        <Rename name={row.name ?? ""} onDone={o.onRenamed} />
      ) : (
        <button
          ref={button}
          type="button"
          className="ver-open"
          onClick={o.onOpen}
          disabled={unreadable}
          data-autofocus={focus ? true : undefined}
          data-testid={`version-open-${row.id}`}
        >
          <span className="ver-text">
            <b>{isolate(title)}</b>
            <small>
              {row.name && <span>{when}</span>}
              <span>{causeWords[row.cause]()}</span>
              <span data-testid={`version-since-${row.id}`}>
                {difference === undefined ? "…" : unreadable ? t("versions.unreadable") : difference.text}
              </span>
            </small>
          </span>
          {!unreadable && <Glyph name="chevron-right" size={14} />}
        </button>
      )}
      {!renaming && (
        <>
          <button
            type="button"
            className="icon-btn"
            onClick={o.onRename}
            aria-label={
              row.name ? t("versions.renameOne", { version: title }) : t("versions.nameOne", { version: title })
            }
            title={row.name ? t("versions.changeName") : t("versions.giveName")}
            data-testid={`version-name-${row.id}`}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M3 13l.7-3L10.8 2.9l2.3 2.3L6 12.3zM9.3 4.4l2.3 2.3" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={o.onDelete}
            aria-label={t("versions.deleteOne", { version: title })}
            title={t("versions.delete")}
            data-testid={`version-delete-${row.id}`}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2.75 4.25h10.5M6 4.25V2.5h4v1.75M4 4.25l.6 9.25h6.8l.6-9.25M6.75 7v4M9.25 7v4" />
            </svg>
          </button>
        </>
      )}
    </li>
  );
}

function Rename({ name, onDone }: { name: string; onDone(name: string): void }) {
  const [value, setValue] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (to: string) => {
    if (done.current) return;
    done.current = true;
    onDone(to);
  };
  useEffect(() => input.current?.select(), []);
  return (
    <input
      ref={input}
      className="ix-input"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      // The dialog leaves Enter and Escape to a field that says so.
      data-local-keys
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        else if (e.key === "Escape") finish(name);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onBlur={() => finish(value)}
      maxLength={NAME_LIMIT}
      placeholder={t("versions.namePlaceholder")}
      aria-label={t("versions.nameLabel")}
      name="version-rename"
      autoComplete="off"
      data-testid="version-rename"
    />
  );
}
