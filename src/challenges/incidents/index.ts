import type { Incident } from "../types";
import { failingCheckouts } from "./failingCheckouts";
import { slowPages } from "./slowPages";
import { stuckBookings } from "./stuckBookings";

/** From easy to hard. */
export const incidents: readonly Incident[] = [slowPages, failingCheckouts, stuckBookings];
