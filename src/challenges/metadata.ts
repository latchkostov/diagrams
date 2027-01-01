import { msg } from "../i18n";
import type { ChallengeId, IncidentId } from "./types";

// Titles only, so the palette finds a challenge without downloading any.

export const challengeMetadata: readonly { id: ChallengeId | IncidentId; title(): string }[] = [
  { id: "after-the-sale", title: msg("challenge.afterTheSale.title") },
  { id: "mail-is-down", title: msg("challenge.mailIsDown.title") },
  { id: "idle-trackers", title: msg("challenge.idleTrackers.title") },
  { id: "one-slow-service", title: msg("challenge.oneSlowService.title") },
  { id: "everyone-asks-again", title: msg("challenge.everyoneAsksAgain.title") },
  { id: "outage-that-stays", title: msg("challenge.outageThatStays.title") },
  { id: "slow-pages", title: msg("challenge.slowPages.title") },
  { id: "failing-checkouts", title: msg("challenge.failingCheckouts.title") },
  { id: "stuck-bookings", title: msg("challenge.stuckBookings.title") },
];
