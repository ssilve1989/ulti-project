import { describe, expect, it } from 'vitest';
import { PartyStatus } from '../firebase/models/signup.model.ts';
import { derivePartyStatus } from './party-status.ts';

const progPoints = [
  { id: 'A', order: 0 },
  { id: 'B', order: 1 },
  { id: 'C', order: 2 },
];

describe('derivePartyStatus', () => {
  it('returns Prog Party for a point before the threshold', () => {
    expect(derivePartyStatus(progPoints, 'B', 'A')).toBe(PartyStatus.ProgParty);
  });

  it('returns Clear Party for the threshold point itself', () => {
    expect(derivePartyStatus(progPoints, 'B', 'B')).toBe(
      PartyStatus.ClearParty,
    );
  });

  it('returns Clear Party for a point after the threshold', () => {
    expect(derivePartyStatus(progPoints, 'B', 'C')).toBe(
      PartyStatus.ClearParty,
    );
  });

  it('compares by order, not array position', () => {
    const shuffled = [progPoints[2], progPoints[0], progPoints[1]];

    expect(derivePartyStatus(shuffled, 'B', 'A')).toBe(PartyStatus.ProgParty);
    expect(derivePartyStatus(shuffled, 'B', 'C')).toBe(PartyStatus.ClearParty);
  });

  it('throws when the threshold is not a prog point', () => {
    expect(() => derivePartyStatus(progPoints, 'Z', 'A')).toThrow(/threshold/i);
  });

  it('throws when the prog point is unknown', () => {
    expect(() => derivePartyStatus(progPoints, 'B', 'Z')).toThrow(
      /prog point/i,
    );
  });
});
