## Review fixes: literal names and pending navigation (#460)

Names remain the learner's text, including brackets and Arabic, with bidi isolation in both English
and translated instructions. The keyboard parser handles only the surrounding instruction text;
actual keyboard shortcuts still render as chips. Raw search values stay separate from displayed names.
All twelve lessons that reference saved sandbox names have rendering coverage.

Navigation now releases an obsolete admission request at the app boundary, where the destination is
known even with the canvas unmounted. A late admission cannot replace the chosen document or count
as tutorial evidence. No controls, dialogs or top-bar chrome are added.

Recovery recommendations retain the existing successful-work and sibling-health requirements. Replay
demand and the shared playback call gate replace the separate approximation of relevant siblings;
there is no routing-rule fork, tolerance increase or relaxed health assertion.
