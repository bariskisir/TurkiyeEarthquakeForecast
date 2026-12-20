/**
 * @fileoverview Gardner-Knopoff (1974) space-time declustering: a single chronological
 * sweep with a rolling list of active independent parent events.
 */
import { SECONDS_PER_DAY } from "@/lib/time";
import {
  DEGREES_TO_RADIANS,
  KILOMETRES_PER_DEGREE,
  gardnerKnopoffDistanceKm,
  gardnerKnopoffTimeDays,
} from "./config";
import type { PreparedEvent } from "./types";

/**
 * Marks events inside a larger predecessor's time and distance windows as aftershocks
 * (`isBackground = false`) in place. Events must be sorted oldest to newest.
 */
export function declusterGardnerKnopoff(events: PreparedEvent[]): void {
  const activeParentIndices: number[] = [];

  for (let currentIndex = 0; currentIndex < events.length; currentIndex++) {
    const currentEvent = events[currentIndex];
    let writePosition = 0;

    for (let p = 0; p < activeParentIndices.length; p++) {
      const parentIndex = activeParentIndices[p];
      const parent = events[parentIndex];
      const windowDurationSeconds = gardnerKnopoffTimeDays(parent.magnitude) * SECONDS_PER_DAY;

      if (parent.timestamp + windowDurationSeconds < currentEvent.timestamp) continue;

      activeParentIndices[writePosition] = parentIndex;
      writePosition++;

      if (currentEvent.isBackground && parent.magnitude >= currentEvent.magnitude) {
        const dyKm = (currentEvent.latitude - parent.latitude) * KILOMETRES_PER_DEGREE;
        const dxKm =
          (currentEvent.longitude - parent.longitude) *
          KILOMETRES_PER_DEGREE *
          Math.cos(parent.latitude * DEGREES_TO_RADIANS);
        const distanceKm = Math.hypot(dxKm, dyKm);
        if (distanceKm <= gardnerKnopoffDistanceKm(parent.magnitude)) {
          currentEvent.isBackground = false;
        }
      }
    }
    activeParentIndices.length = writePosition;

    if (currentEvent.isBackground) activeParentIndices.push(currentIndex);
  }
}
