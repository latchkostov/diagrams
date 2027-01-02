import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialogInteraction } from "../../components/useDialogInteraction";
import { Icon } from "../../components/Icon";
import { t, useLocale } from "../../i18n";
import type { DiagramFile } from "../../model/types";
import { loadScaling } from "../../sim/scalingBridge";
import { sendsTraffic } from "../../checks/outageRuns";
import { OnCallLive } from "../OnCallLive";
import { OnCallReadings } from "../OnCallReadings";
import { formatCount } from "../../live/format";
import type { PlayOptions } from "../sealed";
import { usePlayed } from "../usePlayed";
import { findOffers } from "./client";
import type { Offer } from "./offer";
import { PractisePanel } from "./PractisePanel";
import { PractiseStage } from "./PractiseStage";
import { playPractice } from "./play";
import { LASTS } from "./run";
import { createPractice, pickOffer } from "./session";
import "../challenges.css";
import "../onCall.css";
import "./practise.css";

/**
 * Practise an outage: an incident on call (../OnCallApp.tsx) in the open diagram, over the whole window. It works on a
 * copy, and the canvas under it stays as it was: nothing here reaches the editor, the address, storage or the AI tools.
 */
export function PractiseDialog({
  diagram: opened,
  onClose,
  find = findOffers,
}: {
  diagram: DiagramFile;
  onClose(): void;
  /** Tests: what there is to pick from. */
  find?: typeof findOffers;
}) {
  useLocale();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useDialogInteraction(panel, backdrop, onClose, undefined, feedback);
  // Its simulations aren't played, and one of them may be a drill.
  const [diagram] = useState<DiagramFile>(() => structuredClone({ ...opened, simulations: undefined }));
  const silent = !sendsTraffic(diagram);
  const [found, setFound] = useState<{ offers?: Offer[] }>();
  const [tried, setTried] = useState<{ count: number; max: number }>();
  const [had, setHad] = useState<readonly Offer[]>([]);
  useEffect(() => {
    if (silent) return;
    return find(
      diagram,
      (offers) => {
        setFound({ offers });
        if (offers?.length) setHad([pickOffer(offers, [])]);
      },
      { onProgress: (count, max) => setTried({ count, max }) },
    );
  }, [diagram, silent, find]);
  const offers = found?.offers;
  const offer = had.at(-1);
  const title = useRef<HTMLHeadingElement>(null);
  const why = silent
    ? t("challenge.own.noTraffic")
    : !found
      ? t("challenge.own.checking")
      : !offers
        ? t("challenge.own.failed")
        : !offer
          ? t("challenge.own.none")
          : "";
  return createPortal(
    <div ref={backdrop} className="practise-backdrop" data-editor-overlay>
      <div
        ref={panel}
        className="practise"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="practise-dialog"
      >
        <header className="practise-head">
          <h2 id={titleId} ref={title} tabIndex={-1} data-testid="practise-title">
            {t("menu.practise")}
          </h2>
          <button
            className="icon-btn"
            aria-label={t("common.close")}
            title={t("common.close")}
            data-testid="practise-close"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="practise-status" role="status" data-testid="practise-status" data-empty={!why}>
          {why}
        </div>
        {/* Beside the announcement, which would be read again with every one of them. */}
        {!silent && !found && (
          <p className="practise-progress" data-testid="practise-progress">
            {tried && t("challenge.onCall.of", { count: formatCount(tried.count), max: formatCount(tried.max) })}
          </p>
        )}
        {offer && offers && (
          <Practising
            key={had.length}
            diagram={diagram}
            offer={offer}
            onAnother={
              offers.length > 1
                ? () => {
                    setHad([...had, pickOffer(offers, had)]);
                    title.current?.focus();
                  }
                : undefined
            }
          />
        )}
        <div ref={feedback} className="ix-dialog-feedback" />
      </div>
    </div>,
    document.body,
  );
}

function Practising({ diagram, offer, onAnother }: { diagram: DiagramFile; offer: Offer; onAnother?(): void }) {
  const [practice] = useState(() => createPractice(offer));
  const [watched, setWatched] = useState(0);
  const reveal = watched > 0;
  const play = useCallback(
    (options: PlayOptions) => {
      // Asked for once more: from just before it went wrong again.
      void watched;
      return playPractice(diagram, offer.fault, { ...options, reveal });
    },
    [diagram, offer, reveal, watched],
  );
  const played = usePlayed(play, LASTS);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const reading = useCallback(
    (id: string) => played && <OnCallReadings played={played} diagram={diagram} id={id} usual={offer.before[id]} />,
    [played, diagram, offer],
  );
  return (
    <div className="practise-body">
      <PractisePanel
        diagram={diagram}
        offer={offer}
        practice={practice}
        readings={reading}
        watching={reveal}
        onWatch={() => setWatched(watched + 1)}
        onAnother={onAnother}
      />
      <div className="practise-stage" aria-busy={!played}>
        <div className="on-call-tools practise-tools" ref={setTools} />
        <PractiseStage diagram={diagram}>
          {played && (
            <OnCallLive key={played.key} controller={played.controller} investigation={practice} tools={tools} />
          )}
        </PractiseStage>
      </div>
    </div>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the run's own code comes with the component
export async function practiseWhenReady() {
  await loadScaling();
  return PractiseDialog;
}
