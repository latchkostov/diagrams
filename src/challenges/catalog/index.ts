import type { Challenge } from "../types";
import { afterTheSale } from "./afterTheSale";
import { everyoneAsksAgain } from "./everyoneAsksAgain";
import { idleTrackers } from "./idleTrackers";
import { mailIsDown } from "./mailIsDown";
import { oneSlowService } from "./oneSlowService";
import { outageThatStays } from "./outageThatStays";

/** From easy to hard. */
export const challenges: readonly Challenge[] = [
  afterTheSale,
  mailIsDown,
  idleTrackers,
  oneSlowService,
  everyoneAsksAgain,
  outageThatStays,
];
