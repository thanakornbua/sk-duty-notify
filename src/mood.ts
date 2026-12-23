import { config } from "./config";
import { MIN } from "./time";

/** The face shown for a duty (public/faces/<mood>.svg and .png). null: nothing to show yet. */
export type Mood = "happy" | "meh" | "angry";

/**
 * On time = happy, late = meh, later than start + veryLateAfterMinutes or missed = angry. An override is never "very late":
 * its time is when the coordinator recorded it, not when the member came.
 */
export function moodOf(d: { status?: string; start_at: number; checked_in_at?: number | null; late?: number | null; source?: string | null }): Mood | null {
  if (d.status === "MISSED") return "angry";
  if (d.checked_in_at == null || (d.status && d.status !== "CHECKED_IN")) return null;
  if (d.late !== 1) return "happy";
  return d.source !== "override" && d.checked_in_at > d.start_at + config.veryLateAfterMinutes * MIN ? "angry" : "meh";
}
