import { msg, t } from "../../i18n";
import { part, request, system } from "../catalog/parts";
import type { Incident } from "../types";

/**
 * 15 bookings a second from guests and 8 from the front desk; both need Rooms. Nothing gets from Booking to Rooms, and
 * Booking has no timeout: its 40 threads wait for ever and its line grows, while Rooms has little to do.
 */
export const stuckBookings: Incident = {
  id: "stuck-bookings",
  version: 1,
  level: "hard",
  title: msg("challenge.stuckBookings.title"),
  problem: msg("challenge.stuckBookings.problem"),
  start: () =>
    system(
      t("challenge.stuckBookings.title"),
      [
        part("guests", "client.user", t("challenge.part.guests"), [0, -1]),
        part("desk", "client.user", t("challenge.part.frontDesk"), [0, 1]),
        part("booking", "generic.service", t("challenge.part.booking"), [1, -1], { concurrency: 40, latencyMs: 20 }),
        part("office", "generic.service", t("challenge.part.backOffice"), [1, 1], { concurrency: 40, latencyMs: 20 }),
        part("prices", "generic.service", t("challenge.part.prices"), [2, -2], { concurrency: 20, latencyMs: 40 }),
        part("rooms", "service.java", t("challenge.part.rooms"), [2, 0], { concurrency: 30, latencyMs: 60 }),
        part("calendar", "generic.database", t("challenge.part.calendar"), [3, 0], { latencyMs: 15 }),
      ],
      [
        request("guests", "booking"),
        request("desk", "office"),
        request("booking", "prices"),
        request("booking", "rooms"),
        request("office", "rooms"),
        request("rooms", "calendar"),
      ],
    ),
  traffic: { guests: 15, desk: 8 },
  fault: { kind: "link", edge: "booking-rooms", cut: true },
  cause: { at: "booking-rooms", trouble: "cut" },
  clues: {
    at: {
      guests: msg("challenge.stuckBookings.clueGuests"),
      booking: msg("challenge.stuckBookings.clueBooking"),
      rooms: msg("challenge.stuckBookings.clueRooms"),
      prices: msg("challenge.stuckBookings.cluePrices"),
      "guests-booking": msg("challenge.stuckBookings.clueGuestsLine"),
    },
    lines: msg("challenge.stuckBookings.clueLines"),
    others: (name) => t("challenge.stuckBookings.clueOthers", { name }),
  },
  nearly: msg("challenge.stuckBookings.nearly"),
  hints: [
    msg("challenge.stuckBookings.hint1"),
    msg("challenge.stuckBookings.hint2"),
    msg("challenge.stuckBookings.hint3"),
  ],
  lesson: msg("challenge.stuckBookings.lesson"),
};
