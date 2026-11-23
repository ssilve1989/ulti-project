import { Test } from '@nestjs/testing';
import type {
  EncounterDocument,
  ProgPointDocument,
} from '@ulti-project/shared';
import { PartyStatus } from '@ulti-project/shared';
import { beforeEach, describe, expect, it, type Mocked } from 'vitest';
import { EncountersCollection } from '../firebase/collections/encounters-collection.js';
import { createAutoMock, partialMock } from '../test-utils/mock-factory.js';
import { EncountersService } from './encounters.service.js';

describe('EncountersService', () => {
  let service: EncountersService;
  let mockEncountersCollection: Mocked<EncountersCollection>;

  beforeEach(async () => {
    mockEncountersCollection = createAutoMock<EncountersCollection>();

    const module = await Test.createTestingModule({
      providers: [
        EncountersService,
        { provide: EncountersCollection, useValue: mockEncountersCollection },
      ],
    }).compile();

    service = module.get<EncountersService>(EncountersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getPartyStatusForProgPoint', () => {
    // stored partyStatus contradicts the threshold on purpose: it must be ignored
    const progPoints: ProgPointDocument[] = [
      {
        id: 'P1',
        label: 'Phase 1',
        partyStatus: PartyStatus.ClearParty,
        order: 0,
        active: true,
      },
      {
        id: 'P2',
        label: 'Phase 2',
        partyStatus: PartyStatus.ProgParty,
        order: 1,
        active: false,
      },
      {
        id: 'P3',
        label: 'Phase 3',
        partyStatus: PartyStatus.ProgParty,
        order: 2,
        active: true,
      },
    ];

    function givenEncounter(encounter: EncounterDocument | undefined) {
      mockEncountersCollection.getEncounter.mockResolvedValue(encounter);
      mockEncountersCollection.getAllProgPoints.mockResolvedValue(progPoints);
    }

    const encounter: EncounterDocument = {
      name: 'Test',
      description: 'Test',
      active: true,
      clearPartyThreshold: 'P2',
    };

    it('returns Prog Party for a prog point before the clear threshold', async () => {
      givenEncounter(encounter);

      await expect(service.getPartyStatusForProgPoint('E', 'P1')).resolves.toBe(
        PartyStatus.ProgParty,
      );
    });

    it('returns Clear Party from the clear threshold onward, even when the threshold point is inactive', async () => {
      givenEncounter(encounter);

      await expect(service.getPartyStatusForProgPoint('E', 'P2')).resolves.toBe(
        PartyStatus.ClearParty,
      );
      await expect(service.getPartyStatusForProgPoint('E', 'P3')).resolves.toBe(
        PartyStatus.ClearParty,
      );
    });

    it('throws when the encounter has no clear party threshold', async () => {
      // an encounter doc written before thresholds were required
      givenEncounter(
        partialMock<EncounterDocument>({
          name: 'Test',
          description: 'Test',
          active: true,
        }),
      );

      await expect(
        service.getPartyStatusForProgPoint('E', 'P1'),
      ).rejects.toThrow(/clearPartyThreshold/);
    });

    it('throws when the encounter does not exist', async () => {
      givenEncounter(undefined);

      await expect(
        service.getPartyStatusForProgPoint('E', 'P1'),
      ).rejects.toThrow(/not found/i);
    });
  });

  describe('getProgPointsAsOptions', () => {
    it('should transform prog points to options format', async () => {
      const mockProgPoints: ProgPointDocument[] = [
        {
          id: 'test1',
          label: 'Test Point 1',
          partyStatus: PartyStatus.EarlyProgParty,
          order: 0,
          active: true,
        },
        {
          id: 'test2',
          label: 'Test Point 2',
          partyStatus: PartyStatus.ProgParty,
          order: 1,
          active: true,
        },
        {
          id: 'test3',
          label: 'Test Point 3',
          partyStatus: PartyStatus.ClearParty,
          order: 2,
          active: true,
        },
      ];

      mockEncountersCollection.getProgPoints.mockResolvedValue(mockProgPoints);

      const result = await service.getProgPointsAsOptions('test-encounter');

      expect(mockEncountersCollection.getProgPoints).toHaveBeenCalledWith(
        'test-encounter',
      );
      expect(result).toEqual({
        test1: { label: 'Test Point 1' },
        test2: { label: 'Test Point 2' },
        test3: { label: 'Test Point 3' },
      });
    });

    it('should return empty object when no prog points exist', async () => {
      mockEncountersCollection.getProgPoints.mockResolvedValue([]);

      const result = await service.getProgPointsAsOptions('test-encounter');

      expect(result).toEqual({});
    });
  });

  describe('basic CRUD operations', () => {
    it('should delegate getEncounter to collection', async () => {
      const mockEncounter: EncounterDocument = {
        name: 'Test Encounter',
        description: 'Test Description',
        active: true,
        clearPartyThreshold: 'P1',
      };
      mockEncountersCollection.getEncounter.mockResolvedValue(mockEncounter);

      const result = await service.getEncounter('test-id');

      expect(mockEncountersCollection.getEncounter).toHaveBeenCalledWith(
        'test-id',
      );
      expect(result).toBe(mockEncounter);
    });

    it('should delegate getProgPoints to collection', async () => {
      const mockProgPoints: ProgPointDocument[] = [
        {
          id: 'test1',
          label: 'Test 1',
          partyStatus: PartyStatus.ProgParty,
          order: 0,
          active: true,
        },
      ];
      mockEncountersCollection.getProgPoints.mockResolvedValue(mockProgPoints);

      const result = await service.getProgPoints('test-id');

      expect(mockEncountersCollection.getProgPoints).toHaveBeenCalledWith(
        'test-id',
      );
      expect(result).toBe(mockProgPoints);
    });
  });
});
