import * as clack from '@clack/prompts';
import {
  type DerivedPartyStatus,
  derivePartyStatus,
  EncounterFriendlyDescription,
  isEncounter,
  PartyStatus,
} from '@ulti-project/shared';
import type { Command } from 'commander';
import type { Firestore } from 'firebase-admin/firestore';
import { ctx } from '../../../config.ts';
import {
  getAllActiveEncounters,
  getAllProgPoints,
  getEncounter,
} from '../../../utils/firestore.ts';

const PARTY_STATUS_ICON: Record<DerivedPartyStatus, string> = {
  [PartyStatus.ProgParty]: '🟠',
  [PartyStatus.ClearParty]: '🔴',
};

function formatProgPointRow(
  index: number,
  p: { id: string; label: string; active: boolean },
  partyStatus: DerivedPartyStatus,
): string {
  const active = p.active ? '✅' : '❌';
  const icon = PARTY_STATUS_ICON[partyStatus];
  return `  ${String(index).padEnd(3)} ${active}  ${p.id.padEnd(16)} ${p.label.padEnd(28)} ${icon} ${partyStatus}`;
}

async function viewSingleEncounter(
  db: Firestore,
  encounterId: string,
): Promise<void> {
  const [encounter, progPoints] = await Promise.all([
    getEncounter(db, encounterId),
    getAllProgPoints(db, encounterId),
  ]);

  if (!encounter) {
    clack.log.warn(`Encounter '${encounterId}' not found in Firestore.`);
    return;
  }

  const { clearPartyThreshold } = encounter;
  if (!clearPartyThreshold) {
    throw new Error(`Encounter ${encounterId} has no clearPartyThreshold set`);
  }

  const sorted = [...progPoints].sort((a, b) => a.order - b.order);
  const clearThreshold = sorted.find((p) => p.id === clearPartyThreshold);

  clack.log.info(
    [
      `${encounter.name} (${encounterId})`,
      `  Clear threshold: ${clearThreshold ? `${clearThreshold.label} (${clearThreshold.id})` : clearPartyThreshold}`,
      '',
      `  ${'#'.padEnd(4)} ${''.padEnd(5)} ${'ID'.padEnd(16)} ${'Label'.padEnd(28)} Party Status`,
      `  ${'─'.repeat(80)}`,
      ...sorted.map((p, i) =>
        formatProgPointRow(
          i,
          p,
          derivePartyStatus(progPoints, clearPartyThreshold, p.id),
        ),
      ),
    ].join('\n'),
  );
}

async function viewAllEncounters(db: Firestore): Promise<void> {
  const active = await getAllActiveEncounters(db);

  if (active.length === 0) {
    clack.log.warn('No active encounters found in Firestore.');
    return;
  }

  const lines = [
    `  ${'ID'.padEnd(8)} ${'Name'.padEnd(36)} ${'Prog Points'.padEnd(12)} Thresholds`,
    `  ${'─'.repeat(72)}`,
  ];

  for (const enc of active) {
    const progPoints = await getAllProgPoints(db, enc.id);
    const hasClear = enc.clearPartyThreshold ? '✅' : '❌';
    const name =
      enc.name ??
      (isEncounter(enc.id)
        ? EncounterFriendlyDescription[enc.id]
        : undefined) ??
      enc.id;
    lines.push(
      `  ${enc.id.padEnd(8)} ${name.padEnd(36)} ${String(progPoints.length).padEnd(12)} clear:${hasClear}`,
    );
  }

  clack.log.info(lines.join('\n'));
}

async function runView(db: Firestore, encounterId?: string): Promise<void> {
  clack.intro('View Encounter');

  const spinner = clack.spinner();
  spinner.start('Fetching encounter data...');

  try {
    spinner.stop('');
    if (encounterId) {
      await viewSingleEncounter(db, encounterId);
    } else {
      await viewAllEncounters(db);
    }
  } catch (error) {
    spinner.stop('Failed');
    clack.log.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  clack.outro('Done');
}

export function registerViewCommand(encountersCmd: Command): void {
  encountersCmd
    .command('view [encounter-id]')
    .description('View encounter configuration from Firestore')
    .action(async (encounterId?: string) => {
      const { db } = ctx;
      await runView(db, encounterId);
    });
}
