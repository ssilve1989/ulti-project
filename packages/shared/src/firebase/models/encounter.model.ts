import type { DocumentData } from 'firebase-admin/firestore';

export interface EncounterDocument extends DocumentData {
  name: string;
  description: string;
  active: boolean;
  mode?: 'legacy' | 'ultimate' | 'savage';
  emoji?: string;
  fflogsEncounterIds?: number[];
  clearPartyThreshold: string;
}

export interface ProgPointDocument extends DocumentData {
  id: string; // Short name used for public presentation (Google Sheets, etc.)
  label: string; // Long name used for Discord presentation (signup messages, embeds, etc.)
  order: number;
  active: boolean;
}
