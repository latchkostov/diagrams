import { useCallback, useLayoutEffect, useRef } from "react";
import type { SessionProps } from "../LiveSession";
import { editsFor, type AskEdit } from "./edits";
import type { LiveSessionState } from "./useLiveSessionState";
import type { TraceSpotlight } from "./useTraceSpotlight";

/** Asks for an edit whose code may still have to download: made only if what it was asked for still holds then. */
export function useAskEdit({
  session,
  spotlight,
  documentId,
  presenting,
  capturing,
}: Pick<SessionProps, "documentId" | "presenting"> & {
  session: Pick<LiveSessionState, "controller" | "getDiagram">;
  spotlight: Pick<TraceSpotlight, "slowRef">;
  capturing: boolean;
}): AskEdit {
  const now = useRef({ documentId, presenting, capturing, getDiagram: session.getDiagram });
  useLayoutEffect(() => {
    now.current = { documentId, presenting, capturing, getDiagram: session.getDiagram };
  });
  const { controller } = session;
  const { slowRef } = spotlight;
  // Read when it is asked for, and again when it would happen.
  return useCallback(
    (request, edit) =>
      editsFor({
        get document() {
          return now.current.documentId;
        },
        controller,
        getDiagram: () => now.current.getDiagram(),
        view: () => [now.current.presenting, now.current.capturing],
        locked: () => !!slowRef.current?.session.active,
      })(request, edit),
    [controller, slowRef],
  );
}
