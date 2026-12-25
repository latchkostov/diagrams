/** A challenge opens at the tutorials' address, `?tutorial=challenge-<id>`: the same sandbox, and the same way back. */
export const CHALLENGE = "challenge-";

/**
 * Someone is solving a puzzle: Live, Checks and the inspector say what's wrong, and leave how to fix it to them. It
 * reads the address itself: exported pages hold Live too, and no tutorial code.
 */
export const inChallenge = () =>
  typeof window !== "undefined" && !!new URLSearchParams(window.location.search).get("tutorial")?.startsWith(CHALLENGE);
