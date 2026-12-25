import "./compare.css";
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t, useLocale } from "../i18n";
import { formatAgo, formatNumber } from "../i18n/format";
import {
  DEVICE_PROVIDER,
  getCurrent,
  getDiagramIdentity,
  getOriginal,
  listLibrary,
  type SaveTarget,
} from "../lib/diagramIO";
import { fsAccessSupported, openWithPicker, type FileHandle } from "../interop/files";
import { importFiles, OPEN_ACCEPT, type ImportOutcome } from "../interop/formats";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { toast } from "../interop/ui/toast";
import { LIMITS } from "../interop/native";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { VersionsDialog } from "../versions/VersionsDialog";
import { threads } from "../ai/ui/threadStore";
import { compareVersions } from "./compare";
import { CompareView } from "./CompareView";
import type { Version, VersionPair } from "./request";

export interface CompareDialogProps {
  /** The open diagram, as it is now. */
  diagram: DiagramFile;
  slug: string;
  /** Where it was opened from or saved to. */
  target?: SaveTarget;
  /** Two versions already chosen (one change of the AI panel). */
  pair?: VersionPair;
  /** The version history of the open diagram instead: its list, or the list with the field to save one. */
  versions?: "list" | "save";
  onClose(): void;
}

/** File ▸ Versions: what to compare the open diagram with, then the comparison; or its version history. */
export function CompareDialog({ versions, ...props }: CompareDialogProps) {
  return (
    <ClosesOnError onClose={props.onClose}>
      {versions ? (
        <VersionsDialog diagram={props.diagram} slug={props.slug} save={versions === "save"} onClose={props.onClose} />
      ) : (
        <Comparing {...props} />
      )}
    </ClosesOnError>
  );
}

/** This renders outside the view's own boundary (App.tsx), so an error here would take the canvas and its undo along. */
class ClosesOnError extends Component<{ onClose(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onClose();
    toast.error(t("compare.failed"));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Comparing({ pair: given, onClose, ...open }: CompareDialogProps) {
  const [pair, setPair] = useState(given);
  if (pair)
    return (
      <CompareView
        pair={pair}
        onSwap={() => setPair({ older: pair.newer, newer: pair.older })}
        onAnother={given ? undefined : () => setPair(undefined)}
        onClose={onClose}
      />
    );
  return <Chooser {...open} onPick={setPair} onClose={onClose} />;
}

type Pages = Extract<ImportOutcome, { ok: "pages" }>;

/** A search field appears once the list is longer than a glance. */
const SEARCH_FROM = 8;

function Chooser({
  diagram,
  slug,
  target,
  onPick,
  onClose,
}: Omit<CompareDialogProps, "pair"> & { onPick(pair: VersionPair): void }) {
  useLocale();
  const [error, setError] = useState<string>();
  const [pages, setPages] = useState<{ name: string; outcome: Pages }>();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Only a file on this device can be read again without signing in.
  const file = target?.providerId === DEVICE_PROVIDER ? target : undefined;
  // A file still being read when the dialog closes, or when another choice was made, is nobody's any more.
  const asked = useRef(0);
  useEffect(
    () => () => {
      asked.current++;
    },
    [],
  );
  const title = diagram.title;
  const now: Version = { diagram, name: t("compare.now", { title }) };
  const against = (other: Version, newer = false) =>
    onPick(newer ? { older: now, newer: other } : { older: other, newer: now });

  const { opened, ai, library, updatedAt } = useMemo(() => {
    const differs = (d: DiagramFile | undefined) =>
      d?.nodes.length && compareVersions(d, diagram).entries.length ? d : undefined;
    const entries = listLibrary();
    return {
      opened: differs(getOriginal(slug)),
      ai: [...threads.get(getDiagramIdentity(slug))]
        .reverse()
        .find((turn) => turn.kind === "change" && turn.before && !turn.undone),
      library: entries.filter((e) => e.slug !== slug),
      updatedAt: entries.find((e) => e.slug === slug)?.updatedAt,
    };
  }, [diagram, slug]);
  const words = query.trim().toLocaleLowerCase();
  const found = words ? library.filter((e) => e.title.toLocaleLowerCase().includes(words)) : library;

  const settle = (name: string, outcome: ImportOutcome, titled: (title: string) => string) => {
    if (outcome.ok === "pages") setPages({ name, outcome });
    else if (outcome.ok) against({ diagram: outcome.diagram, name: titled(outcome.diagram.title) });
    else setError(t("compare.notReadable", { file: isolate(name), reason: outcome.error }));
  };
  const read = async (get: () => Promise<File | undefined>, titled: (title: string) => string, failed: string) => {
    const mine = ++asked.current;
    setError(undefined);
    try {
      const picked = await get();
      if (!picked || mine !== asked.current) return;
      if (picked.size > LIMITS.maxTextChars) return setError(t("compare.tooLarge", { file: isolate(picked.name) }));
      const outcome = await importFiles([{ name: picked.name, text: await picked.text() }]);
      if (mine === asked.current) settle(picked.name, outcome, titled);
    } catch {
      if (mine === asked.current) setError(failed);
    }
  };
  const fromFile = (get: () => Promise<File | undefined>) => {
    let name = "";
    void read(
      async () => {
        const picked = await get();
        name = picked?.name ?? "";
        return picked;
      },
      // The file's name tells two versions of one title apart.
      () => name,
      t("compare.fileUnreadable"),
    );
  };
  const pickFile = () => {
    if (fsAccessSupported()) fromFile(async () => (await openWithPicker())?.[0]?.file);
    else input.current?.click();
  };
  const readSaved = () =>
    void read(
      async () => {
        const handle = file!.ref as FileHandle;
        if ((await handle.queryPermission?.({ mode: "read" })) === "prompt")
          await handle.requestPermission?.({ mode: "read" });
        return handle.getFile();
      },
      (saved) => t("compare.versionSaved", { title: saved }),
      t("compare.fileGone"),
    );

  if (pages)
    return (
      <Dialog
        title={t("fileDialog.chooseAPage")}
        subtitle={t("fileDialog.pagesSubtitle", { name: pages.name, count: pages.outcome.pages.length })}
        icon={<Glyph name="drawio" />}
        onClose={() => setPages(undefined)}
        testId="compare-pages"
        width={460}
      >
        <div className="ix-page-list">
          {pages.outcome.pages.map((p) => (
            <button
              key={p.index}
              type="button"
              className="ix-page"
              onClick={() => {
                setPages(undefined);
                settle(pages.name, pages.outcome.pick(p.index), () => `${pages.name} · ${p.name}`);
              }}
              data-testid={`compare-page-${p.index}`}
              data-autofocus={p.index === 0 ? true : undefined}
            >
              <span className="ix-page-num">{formatNumber(p.index + 1)}</span>
              <span className="ix-page-name">{p.name}</span>
              <Glyph name="chevron-right" size={14} />
            </button>
          ))}
        </div>
      </Dialog>
    );

  return (
    <Dialog
      title={t("file.compareTitle")}
      subtitle={t("compare.chooseSubtitle", { title: isolate(title) })}
      icon={<Glyph name="stack" />}
      onClose={onClose}
      testId="compare-chooser"
      width={520}
    >
      {error && (
        <p className="cmp-error" role="alert" data-testid="compare-error">
          {error}
        </p>
      )}
      <div className="ix-page-list">
        {file && (
          <Choice
            id="saved"
            icon="save"
            name={t("compare.savedVersion")}
            desc={
              file.savedAt
                ? t("compare.savedVersionAgo", { file: isolate(file.name), when: formatAgo(file.savedAt) })
                : file.name
            }
            onPick={readSaved}
          />
        )}
        {ai && (
          <Choice
            id="ai"
            icon="clipboard"
            name={t("compare.beforeAi")}
            desc={formatAgo(ai.at)}
            onPick={() =>
              against({ diagram: ai.before!, name: t("compare.versionBeforeAi", { title: ai.before!.title }) })
            }
          />
        )}
        {opened && (
          <Choice
            id="opened"
            icon="file"
            name={t("compare.openedVersion")}
            desc={t("compare.openedVersionDesc")}
            onPick={() => against({ diagram: opened, name: t("compare.versionOpened", { title: opened.title }) })}
          />
        )}
        <Choice
          id="file"
          icon="folder"
          name={t("compare.anotherFile")}
          desc={t("compare.anotherFileDesc")}
          onPick={pickFile}
        />
        <input
          ref={input}
          type="file"
          accept={OPEN_ACCEPT}
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (picked) fromFile(() => Promise.resolve(picked));
          }}
          name="compare-file"
          data-testid="compare-file-input"
        />
      </div>
      <h3 className="cmp-choose-from">{t("topbar.yourDiagrams")}</h3>
      {library.length > SEARCH_FROM && (
        <input
          className="ix-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("compare.findDiagram")}
          aria-label={t("compare.findDiagram")}
          name="compare-find"
          data-testid="compare-find"
        />
      )}
      {!found.length && (
        <p className="cmp-none" data-testid="compare-none">
          {library.length ? t("compare.noSuchDiagram") : t("compare.noOthers")}
        </p>
      )}
      <div className="ix-page-list cmp-library" data-testid="compare-library">
        {found.map((e) => (
          <button
            key={e.slug}
            type="button"
            className="ix-page cmp-choice"
            onClick={() => {
              const other = getCurrent(e.slug);
              if (!other) return setError(t("compare.noDiagram"));
              // The one edited last is the newer one; Swap is one click away.
              against({ diagram: other, name: e.title }, updatedAt !== undefined && e.updatedAt > updatedAt);
            }}
            data-testid={`compare-diagram-${e.slug}`}
          >
            <span className="ix-page-name">
              {e.title}
              <small>{formatAgo(e.updatedAt)}</small>
            </span>
            <Glyph name="chevron-right" size={14} />
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Choice(o: {
  id: string;
  icon: Parameters<typeof Glyph>[0]["name"];
  name: string;
  desc: string;
  onPick(): void;
}) {
  return (
    <button type="button" className="ix-page cmp-choice" onClick={o.onPick} data-testid={`compare-with-${o.id}`}>
      <Glyph name={o.icon} size={16} />
      <span className="ix-page-name">
        {o.name}
        <small>{o.desc}</small>
      </span>
      <Glyph name="chevron-right" size={14} />
    </button>
  );
}
