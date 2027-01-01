import { msg } from "../../i18n";
import type { IncidentCard, IncidentId } from "../types";

// What the list says about each incident. The system, its fault and the answer are in files of their own, which come
// with the page that plays them (../OnCallApp.tsx).

export const cards: { readonly [Id in IncidentId]: IncidentCard } = {
  "slow-pages": {
    id: "slow-pages",
    version: 1,
    level: "easy",
    title: msg("challenge.slowPages.title"),
    problem: msg("challenge.slowPages.problem"),
  },
  "failing-checkouts": {
    id: "failing-checkouts",
    version: 1,
    level: "medium",
    title: msg("challenge.failingCheckouts.title"),
    problem: msg("challenge.failingCheckouts.problem"),
  },
  "stuck-bookings": {
    id: "stuck-bookings",
    version: 1,
    level: "hard",
    title: msg("challenge.stuckBookings.title"),
    problem: msg("challenge.stuckBookings.problem"),
  },
};

/** From easy to hard. */
export const incidentCards: readonly IncidentCard[] = Object.values(cards);
