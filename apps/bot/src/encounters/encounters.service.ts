import { Injectable } from '@nestjs/common';
import {
  type DerivedPartyStatus,
  derivePartyStatus,
  type EncounterDocument,
  type ProgPointDocument,
  type ProgPointOption,
} from '@ulti-project/shared';
import { EncountersCollection } from '../firebase/collections/encounters-collection.js';

@Injectable()
export class EncountersService {
  constructor(private readonly encountersCollection: EncountersCollection) {}

  public getProgPoints(encounterId: string): Promise<ProgPointDocument[]> {
    return this.encountersCollection.getProgPoints(encounterId);
  }

  public getAllProgPoints(encounterId: string): Promise<ProgPointDocument[]> {
    return this.encountersCollection.getAllProgPoints(encounterId);
  }

  public async getProgPointsAsOptions(
    encounterId: string,
  ): Promise<Record<string, ProgPointOption>> {
    const progPoints = await this.getProgPoints(encounterId);

    return progPoints.reduce<Record<string, ProgPointOption>>(
      (acc, progPoint) => {
        acc[progPoint.id] = { label: progPoint.label };
        return acc;
      },
      {},
    );
  }

  public getEncounter(
    encounterId: string,
  ): Promise<EncounterDocument | undefined> {
    return this.encountersCollection.getEncounter(encounterId);
  }

  public async getPartyStatusForProgPoint(
    encounterId: string,
    progPointId: string,
  ): Promise<DerivedPartyStatus> {
    const [encounter, progPoints] = await Promise.all([
      this.getEncounter(encounterId),
      this.getAllProgPoints(encounterId),
    ]);

    if (!encounter) {
      throw new Error(`Encounter not found: ${encounterId}`);
    }

    if (!encounter.clearPartyThreshold) {
      throw new Error(
        `Encounter ${encounterId} has no clearPartyThreshold set`,
      );
    }

    return derivePartyStatus(
      progPoints,
      encounter.clearPartyThreshold,
      progPointId,
    );
  }
}
