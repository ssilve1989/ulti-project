import type { ProgPointDocument } from '../firebase/models/encounter.model.ts';
import { PartyStatus } from '../firebase/models/signup.model.ts';

export type DerivedPartyStatus =
  | typeof PartyStatus.ProgParty
  | typeof PartyStatus.ClearParty;

/**
 * A prog point at or after the encounter's clear party threshold (by `order`)
 * is Clear Party; anything before it is Prog Party.
 */
export function derivePartyStatus(
  progPoints: ReadonlyArray<Pick<ProgPointDocument, 'id' | 'order'>>,
  clearPartyThreshold: string,
  progPointId: string,
): DerivedPartyStatus {
  const threshold = progPoints.find((p) => p.id === clearPartyThreshold);
  if (!threshold) {
    throw new Error(
      `clearPartyThreshold '${clearPartyThreshold}' does not match any prog point`,
    );
  }

  const progPoint = progPoints.find((p) => p.id === progPointId);
  if (!progPoint) {
    throw new Error(`Unknown prog point '${progPointId}'`);
  }

  return progPoint.order >= threshold.order
    ? PartyStatus.ClearParty
    : PartyStatus.ProgParty;
}
