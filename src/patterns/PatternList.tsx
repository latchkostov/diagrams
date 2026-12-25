import "./patterns.css";
import { useStore } from "@xyflow/react";
import { useId, useState, useSyncExternalStore, type DragEvent } from "react";
import { dragged } from "../canvas/landing";
import { boundsOf } from "../canvas/placement";
import { DiagramThumbnail } from "../components/DiagramThumbnail";
import { Icon } from "../components/Icon";
import { STENCIL_DND_MIME } from "../lib/canvasBridge";
import { diagramThumb, type Thumb } from "../lib/thumbnail";
import { t, useLocale } from "../i18n";
import type { EditorApi } from "../editor/types";
import { paletteHost } from "../palette/host";
import { patternAbout } from "./about";
import { addPattern } from "./add";
import { patternDiagram, type PatternId } from "./catalog";
import { patternNote } from "./hint";
import { patternTitle } from "./metadata";

/** The pattern itself in miniature, by the renderer of Your diagrams: it can't show anything else than what's added. */
const thumbs = new Map<PatternId, Thumb>();
function thumbOf(id: PatternId) {
  let thumb = thumbs.get(id);
  if (!thumb) thumbs.set(id, (thumb = diagramThumb(patternDiagram(id))));
  return thumb;
}

interface ListProps {
  ids: readonly PatternId[];
  onAdd: (id: PatternId) => void;
}

/**
 * Patterns to click or drag onto the canvas, each with what it's for and, one step further, what it costs. With
 * something selected there, also what a click does with it: in live view, where it joins nothing, there's nothing to say.
 */
export function PatternList(props: ListProps) {
  const editor = useSyncExternalStore(paletteHost.subscribe, () => {
    const { canvas } = paletteHost.get();
    return canvas?.live ? undefined : canvas?.editor;
  });
  return editor ? <JoiningList {...props} editor={editor} /> : <Cards {...props} />;
}

/** Read from the canvas's store as it changes; only another line of text renders the list again. */
function JoiningList({ editor, ...props }: ListProps & { editor: EditorApi }) {
  const notes = useStore(() => JSON.stringify(props.ids.map((id) => patternNote(editor, id) ?? "")));
  return <Cards {...props} notes={JSON.parse(notes) as string[]} />;
}

function Cards({ ids, onAdd, notes }: ListProps & { notes?: readonly string[] }) {
  useLocale();
  return (
    <ul className="pattern-list" data-testid="pattern-list">
      {ids.map((id, i) => (
        <PatternCard key={id} id={id} onAdd={onAdd} note={notes?.[i]} />
      ))}
    </ul>
  );
}

function PatternCard({ id, onAdd, note }: Pick<ListProps, "onAdd"> & { id: PatternId; note?: string }) {
  const [open, setOpen] = useState(false);
  const details = useId();
  const title = patternTitle(id);
  const about = patternAbout[id];
  const [name, what, joins] = ["name", "what", "joins"].map((part) => `${details}-${part}`);
  const startDrag = (e: DragEvent<HTMLButtonElement>) => {
    e.dataTransfer.setData(STENCIL_DND_MIME, `pattern:${id}`);
    e.dataTransfer.effectAllowed = "copy";
    // The canvas can't read what is dragged before it's dropped: how big it is. What adds it comes along, so that the
    // canvas needn't have it.
    const { nodes } = patternDiagram(id);
    const box = boundsOf(nodes.map((n) => ({ x: n.x, y: n.y, width: 220, height: 72 })))!;
    dragged.piece = {
      width: box.width,
      height: box.height,
      drop(to) {
        const editor = paletteHost.get().canvas?.editor;
        if (editor) addPattern(editor, id, to);
      },
    };
    const picture = e.currentTarget.querySelector(".diagram-thumb");
    if (picture) e.dataTransfer.setDragImage(picture, 60, 30);
  };
  return (
    <li className="pattern-card" data-testid={`pattern-${id}`}>
      <button
        type="button"
        className="pattern-add"
        draggable
        onDragStart={startDrag}
        onDragEnd={() => delete dragged.piece}
        onClick={() => onAdd(id)}
        aria-label={t("chrome.addValue", { name: title })}
        aria-describedby={note ? `${what} ${joins}` : what}
        data-testid={`pattern-add-${id}`}
      >
        <DiagramThumbnail thumb={thumbOf(id)} testId={`pattern-preview-${id}`} minRatio={0.2} />
        <span id={name} className="pattern-title">
          {title}
        </span>
      </button>
      <p id={what} className="pattern-what">
        {about.what()}
      </p>
      {note && (
        <p id={joins} className="pattern-joins" data-testid={`pattern-joins-${id}`}>
          {note}
        </p>
      )}
      <button
        type="button"
        className="link-btn pattern-more"
        aria-expanded={open}
        aria-controls={details}
        aria-describedby={name}
        onClick={() => setOpen(!open)}
        data-testid={`pattern-more-${id}`}
      >
        <Icon name="chevron-right" size={12} />
        {t("patternAbout.cost")}
      </button>
      <div id={details} className="pattern-details" hidden={!open} data-testid={`pattern-details-${id}`}>
        <p>{about.cost()}</p>
        <p>
          <strong>{t("patternAbout.try")}</strong> {about.try()}
        </p>
        <a href={about.url} target="_blank" rel="noreferrer" data-testid={`pattern-source-${id}`}>
          {t("patternAbout.source", { source: about.source })}
        </a>
      </div>
    </li>
  );
}
