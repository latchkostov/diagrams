## R-15ee3df7b0: navigation and pending work

Navigation cancellation is explicit: `beginObservedWork` defaults to keeping work alive;
only `RoomLifecycle.open` registers `cancelOnNavigation: true`. App navigation invokes
`cancelNavigationWorkOutside`, which ignores every job without that opt-in. Finished jobs
are removed. Explicit tutorial Restart, Exit and replacement still cancel their sandbox's
work by document identity, independently of navigation.

## Job audit

| Job / owner                                                                                                                        | What navigation does                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device Save / Save as, including pending picker, permission, `createWritable`, `write`, and `close` (`files.ts`, `useInterop.tsx`) | Does not abort the writer. Content and destination stay bound to the initiating document; late Save as cannot bind the newly opened document.                                                                                                                                                |
| Provider Save / Save to (`useInterop.tsx`)                                                                                         | Does not abort the writer. Captured content, destination and the existing privacy/signal checks remain in force.                                                                                                                                                                             |
| Native, draw.io and Mermaid exports (`useInterop.tsx`)                                                                             | Does not abort the writer; captured initiating content and observation source remain in use through lazy writer loads.                                                                                                                                                                       |
| HTML export (`exportHtml.ts`)                                                                                                      | Does not abort the writer during template/icon loading or encryption. Downloads the captured initiating document.                                                                                                                                                                            |
| PNG / SVG image export (`useInterop.tsx`)                                                                                          | Does not abort through navigation. Existing input hold, explicit Cancel/Escape and canvas-revision checks still prevent mixed-revision images. Navigation that replaces the rendered canvas can therefore fail its existing revision check rather than produce an image of the new document. |
| Sequence SVG / PNG / Mermaid exports (`sequenceExport.ts`)                                                                         | Does not abort the observed writer through navigation. Existing dialog close/unmount, newer export and explicit sandbox cancellation still invalidate its local exporter.                                                                                                                    |
| Device/provider Open (`useInterop.tsx` attempt writer)                                                                             | Does not abort the writer through navigation. Existing picker/provider and import validation determine whether it can open a document.                                                                                                                                                       |
| File/drop imports and pasted imports (`useInterop.tsx`)                                                                            | Does not abort their observed jobs. Existing initiating-source and paste-session checks reject stale completions, so they cannot import into a different current document.                                                                                                                   |
| Tutorial fixture fetch/import (`TutorialApp.tsx`)                                                                                  | Does not acquire a navigation abort by default. Runner cancellation and explicit sandbox replacement still abort its combined signal; normal import source checks still apply.                                                                                                               |
| Checks (`useChecks.ts`)                                                                                                            | Does not abort observed work through navigation. Existing owner stop/generation and source checks suppress stale delivery after unmount/replacement.                                                                                                                                         |
| Pending room creation/join/resume, including transport ready but awaiting admission/document (`RoomLifecycle.open`)                | Opts in. Leaving its initiating document cancels pending admission, leaves the waiting room, and prevents late admission from opening its document. Staying on that document preserves admission. Ready membership uses its existing room lifecycle.                                         |
| Recording (`useRecordingSession.ts`, `Recorder.tsx`)                                                                               | Does not register observed jobs. Existing component cleanup invalidates pending capture continuations, stops tracks/recorder and unframes on unmount; completed downloads use the take's captured filename. No navigation-wide abort is added.                                               |

## UX review and rejected alternatives

This restores the existing promise that starting Save writes that document, without adding
controls or changing the chrome. Generic cancellation of all observed jobs was rejected:
observation membership is not consent to lose a file operation. A list of save/export job
exceptions was also rejected because future jobs would still be cancelled by default.
Removing admission cancellation was rejected because late admission could replace the new
document. Room admission is the single opt-in, and the round-one admission regression remains.

## Regression evidence

On reviewed head `d3814b773`, all five focused browser cases fail: device saves held at
`createWritable` and `write`, through both import and picker navigation, plus an HTML export
held on its viewer template. Saves fail to reach the second committed write; HTML produces
no download. Assertions verify complete native content, the original destination, and HTML
payload ownership rather than just a notification. Unit coverage checks default survival,
explicit sandbox cancellation, active-document retention, finished jobs, leaving canvas,
and cancellation of a real waiting room by navigation. No simulation code or goldens change.

Temporarily restoring navigation-wide cancellation makes both new navigation-policy unit
cases fail; restoring the opt-in predicate makes them and the real waiting-room test pass.
The whole interop rerun passes after correcting the new cases' filename/title expectations
to the existing product conventions; their file-content assertions remain intact.
