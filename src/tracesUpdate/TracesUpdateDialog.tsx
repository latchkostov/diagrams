import "../compare/compare.css";
import "./tracesUpdate.css";
import { useEffect, useRef, useState } from "react";
import { ClosesOnError } from "../compare/ClosesOnError";
import { t, useLocale } from "../i18n";
import { importFiles, type ImportOutcome } from "../interop/formats";
import { LIMITS } from "../interop/native";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { useDialogDrop } from "../interop/ui/useDialogDrop";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { paletteHost } from "../palette/host";
import { overlap } from "./match";
import { UpdateView } from "./UpdateView";

/** A trace file that was read, and what of it the open diagram has. */
export interface OpenedTraces {
  outcome: Extract<ImportOutcome, { ok: true }>;
  name: string;
  matched: number;
  services: number;
}

export interface TracesUpdateDialogProps {
  /** Opened or dropped already: only which of the two is meant is asked. */
  opened?: OpenedTraces;
  /** The diagram to compare with, when it isn't the one on the canvas. */
  diagram?: DiagramFile;
  /** Draws the file as a diagram of its own. */
  onNew(traces: OpenedTraces): void;
  onClose(): void;
}

const ACCEPT = ".json,.jsonl,.ndjson,application/json";

/** Newer traces of the system in the open diagram (docs/research/traces-update.md). */
export function TracesUpdateDialog(props: TracesUpdateDialogProps) {
  return (
    <ClosesOnError onClose={props.onClose}>
      <Asking {...props} />
    </ClosesOnError>
  );
}

function Asking({ opened, diagram, onNew, onClose }: TracesUpdateDialogProps) {
  useLocale();
  const [now] = useState(() => diagram ?? paletteHost.get().canvas?.editor.getDiagram());
  const [traces, setTraces] = useState(opened);
  const [updating, setUpdating] = useState(false);
  if (!now?.nodes.length)
    return (
      <Dialog title={t("tracesUpdate.title")} icon={<Glyph name="upload" />} onClose={onClose} testId="traces-update">
        <p className="tu-text" data-testid="traces-update-no-diagram">
          {t("tracesUpdate.noDiagram")}
        </p>
      </Dialog>
    );
  if (!traces)
    return (
      <Chooser
        now={now}
        onRead={(read) => {
          setTraces(read);
          setUpdating(read.matched > 0);
        }}
        onClose={onClose}
      />
    );
  if (updating)
    return (
      <UpdateView
        now={now}
        graph={traces.outcome.traces!}
        file={traces.name}
        byHand={!traces.matched}
        onNew={() => onNew(traces)}
        onClose={onClose}
      />
    );
  const known = traces.matched > 0;
  const about = { file: isolate(traces.name), title: isolate(now.title), count: traces.services };
  const update = {
    id: "update",
    icon: "stack" as const,
    name: known ? t("tracesUpdate.update") : t("tracesUpdate.matchByHand"),
    desc: known ? t("tracesUpdate.updateDesc") : t("tracesUpdate.matchByHandDesc"),
    run: () => setUpdating(true),
  };
  const draw = {
    id: "new",
    icon: "file" as const,
    name: t("tracesUpdate.new"),
    desc: t("tracesUpdate.newDesc"),
    run: () => onNew(traces),
  };
  return (
    <Dialog
      title={t("tracesUpdate.askTitle")}
      subtitle={
        known ? t("tracesUpdate.askText", { ...about, matched: traces.matched }) : t("tracesUpdate.askNone", about)
      }
      icon={<Glyph name="upload" />}
      onClose={onClose}
      testId="traces-update"
      width={480}
    >
      <div className="ix-page-list">
        {(known ? [update, draw] : [draw, update]).map((choice, i) => (
          <button
            key={choice.id}
            type="button"
            className="ix-page cmp-choice tu-choice"
            onClick={choice.run}
            data-autofocus={i === 0 ? true : undefined}
            data-testid={`traces-update-${choice.id}`}
          >
            <Glyph name={choice.icon} size={16} />
            <span className="ix-page-name">
              {choice.name}
              <small>{choice.desc}</small>
            </span>
            <Glyph name="chevron-right" size={14} />
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** The command was used: which file. */
function Chooser({ now, onRead, onClose }: { now: DiagramFile; onRead(traces: OpenedTraces): void; onClose(): void }) {
  const [reading, setReading] = useState<string>();
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  // A file still being read when the dialog closes, or when another was chosen, is nobody's any more.
  const asked = useRef(0);
  useEffect(
    () => () => {
      asked.current++;
    },
    [],
  );
  const read = async (files: readonly File[]) => {
    if (!files.length) return;
    const mine = ++asked.current;
    const name = files.length === 1 ? files[0].name : t("fileToast.files", { count: files.length });
    const fail = (text: string) => {
      if (mine !== asked.current) return;
      setReading(undefined);
      setError(text);
    };
    setError(undefined);
    if (files.reduce((sum, f) => sum + f.size, 0) > LIMITS.maxTextChars)
      return fail(t("tracesUpdate.tooLarge", { name: isolate(name) }));
    setReading(name);
    try {
      const outcome = await importFiles(
        await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))),
      );
      if (mine !== asked.current) return;
      // Whatever else is wrong with it, or whatever else it is: not a word of what's in it.
      if (outcome.ok !== true || !outcome.traces) return fail(t("tracesUpdate.notTraces", { name: isolate(name) }));
      const { matched, services } = overlap(now, outcome.traces);
      onRead({ outcome, name, matched, services });
    } catch {
      fail(t("tracesUpdate.unreadable"));
    }
  };
  const over = useDialogDrop((files) => void read(files));
  return (
    <Dialog
      title={t("tracesUpdate.title")}
      subtitle={t("tracesUpdate.updateDesc")}
      icon={<Glyph name="upload" />}
      onClose={onClose}
      testId="traces-update"
      width={480}
    >
      {error && (
        <p className="cmp-error" role="alert" data-testid="traces-update-error">
          {error}
        </p>
      )}
      <div className={over ? "tu-pick is-over" : "tu-pick"} data-testid="traces-update-pick">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => input.current?.click()}
          data-autofocus
          data-testid="traces-update-choose"
        >
          {t("tracesUpdate.choose")}
        </button>
        <p>{t("tracesUpdate.dropHint")}</p>
        <p>{t("tracesUpdate.onDevice")}</p>
        <p role="status" data-testid="traces-update-reading">
          {reading && t("tracesUpdate.reading", { name: isolate(reading) })}
        </p>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          void read([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
        name="traces-update-file"
        data-testid="traces-update-file"
      />
    </Dialog>
  );
}
