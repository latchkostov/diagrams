## Live recovery and tutorial review fixes (#460)

Verified retry fixes judge sibling health only for eligible calls that the replay actually uses. A down
sibling filtered to an unproduced message type no longer hides a valid recovery; unhealthy siblings
carrying traffic still veto it. Zero-share and denied calls remain excluded.

Saved node and simulation names in every affected tutorial are isolated literal text, separate from
keyboard markup. Names such as `[__proto__]`, `[constructor]`, `[Enter]` and Arabic labels survive a
language switch unchanged. Keyboard lookup tables now consult only their own properties.

Navigating to another document cancels pending room admission even while the initiating canvas is
unmounted. The new browser regression keeps the lesson runner connected, navigates without Exit,
waits for pending work to settle, then admits the obsolete knock and checks that the destination and
lesson progress remain unchanged.

No parity goldens are intentionally changed. The shared recovery-evidence helper in `src/sim` changes;
playback routing rules and engine behavior do not.
