import "./patterns.css";
import { useId, useState, type DragEvent } from "react";
import { landing } from "../canvas/landing";
import { boundsOf } from "../canvas/placement";
import { DiagramThumbnail } from "../components/DiagramThumbnail";
import { Icon } from "../components/Icon";
import { STENCIL_DND_MIME } from "../lib/canvasBridge";
import { diagramThumb, type Thumb } from "../lib/thumbnail";
import { t, useLocale } from "../i18n";
import { patternAbout } from "./about";
import { patternDiagram, PATTERNS, type PatternId, type PatternShape } from "./catalog";
import { patternTitle } from "./metadata";

/** The pattern itself in miniature, by the renderer of Your diagrams: it can't show anything else than what's added. */
const thumbs = new Map<PatternId, Thumb>();
function thumbOf(id: PatternId) {
  let thumb = thumbs.get(id);
  if (!thumb) thumbs.set(id, (thumb = diagramThumb(patternDiagram(id))));
  return thumb;
}

/** Patterns to click or drag onto the canvas, each with what it's for and, one step further, what it costs. */
export function PatternList({ ids, onAdd }: { ids: readonly PatternId[]; onAdd: (id: PatternId) => void }) {
  useLocale();
  return (
    <ul className="pattern-list" data-testid="pattern-list">
      {ids.map((id) => (
        <PatternCard key={id} id={id} onAdd={onAdd} />
      ))}
    </ul>
  );
}

function PatternCard({ id, onAdd }: { id: PatternId; onAdd: (id: PatternId) => void }) {
  const [open, setOpen] = useState(false);
  const details = useId();
  const title = patternTitle(id);
  const about = patternAbout[id];
  const [name, what] = [`${details}-name`, `${details}-what`];
  const startDrag = (e: DragEvent<HTMLButtonElement>) => {
    e.dataTransfer.setData(STENCIL_DND_MIME, `pattern:${id}`);
    e.dataTransfer.effectAllowed = "copy";
    // The canvas can't read what is dragged before it's dropped: how big it is, and whether a connection can take it.
    const { nodes } = patternDiagram(id);
    const box = boundsOf(nodes.map((n) => ({ x: n.x, y: n.y, width: 220, height: 72 })))!;
    landing.piece = { width: box.width, height: box.height, between: !!(PATTERNS[id] as PatternShape).ender };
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
        onDragEnd={() => (landing.piece = undefined)}
        onClick={() => onAdd(id)}
        aria-label={t("chrome.addValue", { name: title })}
        aria-describedby={what}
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
