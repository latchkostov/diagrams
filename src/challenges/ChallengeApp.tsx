import { Suspense, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CanvasHandle } from "../canvas/CanvasView";
import { ToolRail } from "../canvas/chrome/ToolRail";
import { LazyCanvasView as CanvasView } from "../canvas/loadCanvasView";
import { Icon } from "../components/Icon";
import { HistoryButtons, ModeSwitch } from "../components/ModeSwitch";
import { t, useLocale } from "../i18n";
import { surfaceCatalogs } from "../i18n/surfaces";
import { copyText } from "../interop/ui/copyText";
import { notify, toast } from "../interop/ui/toast";
import { useInterop, useInteropCanvasActions } from "../interop/useInterop";
import { getDiagramIdentity, TUTORIAL_SLUG } from "../lib/diagramIO";
import { lazyComponent } from "../lib/lazyLoad";
import { diagramOpenActions } from "../lib/openDiagram";
import { CommandPalette } from "../palette/CommandPalette";
import { paletteHost } from "../palette/host";
import { createPracticePrivacy } from "../tutorials/filePolicy";
import { startFresh } from "../tutorials/liveKeys";
import { tutorialRoute } from "../tutorials/route";
import { useTutorialLayout } from "../tutorials/useTutorialLayout";
import { createAttempt } from "./attempt";
import { challenges } from "./catalog";
import { ChallengePanel } from "./ChallengePanel";
import { CHALLENGE } from "./route";
import { lastOpened, readDraft, recordSolved, saveDraft, solvedChallenges } from "./progress";
import { challengeStart } from "./rules";
import { incidentCards } from "./incidents/cards";
import type { Challenge, IncidentId } from "./types";
import "../tutorials/tutorials.css";
import "./challenges.css";

const noop = () => {};
const NO_DIAGRAMS: never[] = [];
/** The tool rail is a footer below this width (tool-rail.css), and the panel a sheet above it. */
const phone = () => window.matchMedia("(max-width: 639px)").matches;

/**
 * A challenge: the tutorials' shell and sandbox (never stored with your diagrams), with the whole editor and a panel
 * that holds the problem and the test. Leaving goes back to exactly where it was opened from.
 */
export function ChallengeApp({ id }: { id: string }) {
  useLocale();
  const name = id.slice(CHALLENGE.length);
  const challenge = challenges.find((c) => c.id === name);
  if (challenge) return <Playing key={challenge.id} challenge={challenge} />;
  const incident = incidentCards.find((i) => i.id === name);
  return incident ? <OnCall key={incident.id} id={incident.id} /> : <Unknown id={name} />;
}

/**
 * It draws a running system, so it comes with a part of Live, which the other challenges only need once they play. Not
 * a registered surface (src/lib/lazySurfaces.ts): exported pages hold that list, and no challenge.
 */
const OnCall = lazyComponent<{ id: IncidentId }>(
  () => import("./OnCallApp").then((m) => m.onCallWhenReady()),
  (_props, { failed }) => (
    <div className="app tutorial-app" data-testid="on-call-loading" aria-busy={!failed}>
      <header className="topbar tutorial-bar">
        <span role="status">{t("common.loading")}</span>
        <div className="topbar-spacer" />
        <button className="btn" onClick={tutorialRoute.close} data-testid="tutorial-exit">
          {t("common.close")}
        </button>
      </header>
    </div>
  ),
  true,
);

function Playing({ challenge }: { challenge: Challenge }) {
  useTutorialLayout();
  const panelId = useId();
  const documentId = getDiagramIdentity(TUTORIAL_SLUG);
  const [privacy] = useState(createPracticePrivacy);
  const practicePrivacy = useSyncExternalStore(privacy.subscribe, privacy.get);
  const [open, setOpen] = useState(true);
  const [{ initial, attempt }] = useState(() => {
    startFresh();
    const draft = readDraft(challenge);
    return {
      initial: draft ?? challengeStart(challenge),
      attempt: createAttempt(challenge, {
        documentId,
        fresh: !draft,
        // A private attempt isn't kept: a stored one wouldn't know that it's private.
        save: (diagram) => saveDraft(challenge, privacy.get().private ? null : diagram),
        onSolved: (replicas) => {
          recordSolved(challenge, replicas);
          document.querySelector('[data-testid="challenge-words"]')?.scrollTo({ top: 0 });
          setOpen(true);
        },
      }),
    };
  });
  useEffect(() => {
    lastOpened.id = challenge.id;
    return attempt.connect();
  }, [attempt, challenge]);
  // Nor is one from before it was made private.
  useEffect(() => {
    if (practicePrivacy.private) saveDraft(challenge, null);
  }, [challenge, practicePrivacy.private]);
  // This page replaced the one with the keyboard's place: start at its title, also after Next challenge.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const canvas = useRef<CanvasHandle | null>(null);
  const { openDiagram, openShared } = useMemo(() => diagramOpenActions(TUTORIAL_SLUG, tutorialRoute.openDiagram), []);
  const interop = useInterop({
    view: "canvas",
    slug: TUTORIAL_SLUG,
    canvas,
    openDiagram,
    openShared,
    isPublicExample: () => false,
    temporaryPrivacy: privacy,
    fileName: challenge.id,
  });
  // As in a tutorial: Save downloads a file, and never adds the sandbox to Your diagrams.
  const files = {
    ...interop,
    tutorial: true as const,
    save: interop.exportNative,
    saveAs: interop.exportNative,
    saveTo: async () => {},
  };
  useEffect(() => {
    const save = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void files.save();
    };
    window.addEventListener("keydown", save, true);
    return () => window.removeEventListener("keydown", save, true);
  });
  const canvasRef = useInteropCanvasActions(canvas, files);
  const { verdict, stale } = useSyncExternalStore(attempt.subscribe, attempt.getSnapshot);
  const [title, setTitle] = useState(initial.title);

  const next = () => {
    const solved = solvedChallenges();
    const at = challenges.indexOf(challenge);
    return [...challenges.slice(at + 1), ...challenges.slice(0, at)].find((c) => !solved.has(c.id));
  };
  const following = verdict?.kind === "played" && verdict.solved ? next() : undefined;
  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?tutorial=${CHALLENGE}${challenge.id}`;
    if (await copyText(url)) toast.success(t("challenge.linkCopied"));
    else toast.error(t("challenge.linkFailed"));
  };
  const held = verdict?.kind === "played" ? verdict.goals.filter((g) => g.held).length : undefined;
  return (
    <div className="app tutorial-app" data-testid="tutorial-app" data-challenge={challenge.id}>
      <header className="topbar tutorial-bar" data-testid="tutorial-bar">
        <span className="tutorial-chip">{t("challenge.chip")}</span>
        <h1 ref={heading} tabIndex={-1} className="tutorial-name" data-testid="challenge-title">
          {challenge.title()}
        </h1>
        <span className="tutorial-count">{t("challenge.level", { level: challenge.level })}</span>
        <div className="topbar-spacer" />
        <button
          className="btn"
          aria-label={t("challenge.startOver")}
          title={t("challenge.startOver")}
          data-testid="challenge-start-over"
          onClick={() => {
            // Private stays on: Undo brings back what it was turned on for.
            attempt.startOver();
            notify(t("challenge.startOverDone"), {
              action: {
                label: t("shortcuts.undo"),
                run: () => paletteHost.get().canvas?.editor.undo(),
                testId: "challenge-start-over-undo",
                undoes: true,
              },
            });
          }}
        >
          <Icon name="reset" size={14} /> <span className="tutorial-action-label">{t("challenge.startOver")}</span>
        </button>
        <button
          className="btn"
          aria-label={t("challenge.exit")}
          title={t("challenge.exit")}
          data-testid="tutorial-exit"
          onClick={tutorialRoute.close}
        >
          <Icon name="close" size={14} /> <span className="tutorial-action-label">{t("challenge.exit")}</span>
        </button>
      </header>
      <div className="tutorial-tools" data-testid="tutorial-tools" role="group" aria-label={t("shortcuts.group.edit")}>
        <button
          className="btn challenge-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? t("challenge.fold") : t("challenge.unfold")}
          data-testid="challenge-toggle"
          onClick={() => setOpen(!open)}
        >
          <Icon name="checklist" size={15} />
          <b>{t("challenge.goals")}</b>
          {held !== undefined && !stale && (
            <span data-testid="challenge-held">
              {held}/{verdict?.kind === "played" && verdict.goals.length}
            </span>
          )}
        </button>
        <span className="sr-only" data-testid="diagram-title">
          {title}
        </span>
        <HistoryButtons />
        <ModeSwitch />
      </div>
      <div className="app-body">
        <ToolRail view="canvas" onView={tutorialRoute.openView} />
        <ChallengePanel
          id={panelId}
          challenge={challenge}
          attempt={attempt}
          hidden={!open}
          isPrivate={practicePrivacy.private}
          // A phone has room for one: the run comes first, and the goals are a tap away.
          onWatch={() => phone() && setOpen(false)}
          onShare={() => void interop.openShareChooser()}
          onCopyLink={() => void copyLink()}
          onNext={following && (() => tutorialRoute.open(`${CHALLENGE}${following.id}`, true))}
        />
        <div className="app-main tutorial-practice">
          <Suspense fallback={<div className="view-loading" data-testid="view-loading" />}>
            <CanvasView
              bezel
              temporaryPrivacy={practicePrivacy}
              onAllowOnDevice={privacy.setOnDevice}
              onTitleChange={setTitle}
              ref={canvasRef}
              slug={TUTORIAL_SLUG}
              initial={initial}
              presenting={false}
              onExitPresent={noop}
              onTutorials={() => tutorialRoute.openView("tutorials")}
            />
          </Suspense>
        </div>
      </div>
      <CommandPalette
        view="canvas"
        diagrams={NO_DIAGRAMS}
        currentSlug={TUTORIAL_SLUG}
        onOpenDiagram={noop}
        // It takes this one's place, as Next challenge does: leaving goes back to where you came from.
        onOpenTutorial={(id) => tutorialRoute.open(id, true)}
        onTutorials={() => tutorialRoute.openView("tutorials")}
      />
      {interop.layer}
    </div>
  );
}

function Unknown({ id }: { id: string }) {
  return (
    <div className="app tutorial-app" data-testid="tutorial-app">
      <header className="topbar tutorial-bar" data-testid="tutorial-bar">
        <span className="tutorial-chip">{t("challenge.chip")}</span>
        <div className="topbar-spacer" />
        <button className="btn" onClick={tutorialRoute.close} data-testid="tutorial-exit">
          <Icon name="close" size={14} /> {t("challenge.exit")}
        </button>
      </header>
      <p className="challenge-unknown" role="alert" data-testid="challenge-unknown">
        {t("challenge.unknown", { id })}
      </p>
    </div>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- optional strings share the component download lifecycle
export async function challengeWhenReady() {
  await surfaceCatalogs(["challenges", "tutorialTitles", "stencils", "exports", "simulation", "liveView", "selection"]);
  return ChallengeApp;
}
