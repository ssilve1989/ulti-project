import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { loadEncounterConfig } from './config-loader.ts';

// Unique per test so concurrent runs on one machine can't delete each other's files.
let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'cli-config-loader-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function writeConfig(filename: string, content: string): string {
  const filePath = join(tmpDir, filename);
  writeFileSync(filePath, content);
  return filePath;
}

const validConfig = {
  id: 'DSR',
  name: '[DSR] Dragonsong',
  description: 'Dragonsong Reprise',
  mode: 'ultimate',
  progPoints: [
    { id: 'P1', label: 'Phase 1' },
    { id: 'P2', label: 'Phase 2' },
  ],
  clearPartyThreshold: 'P2',
};

describe('loadEncounterConfig', () => {
  it('loads and validates a JSON config file', () => {
    const filePath = writeConfig('enc.json', JSON.stringify(validConfig));
    const result = loadEncounterConfig(filePath);
    expect(result.id).toBe('DSR');
    expect(result.progPoints).toHaveLength(2);
  });

  it('loads and validates a YAML config file', () => {
    const filePath = writeConfig('enc.yaml', stringify(validConfig));
    const result = loadEncounterConfig(filePath);
    expect(result.id).toBe('DSR');
    expect(result.progPoints).toHaveLength(2);
  });

  it('throws for unsupported file extensions', () => {
    const filePath = writeConfig('enc.txt', '{}');
    expect(() => loadEncounterConfig(filePath)).toThrow(
      'Unsupported config file format',
    );
  });

  it('throws when required fields are missing', () => {
    const filePath = writeConfig('enc.json', JSON.stringify({ id: 'X' }));
    expect(() => loadEncounterConfig(filePath)).toThrow(
      'Invalid encounter config',
    );
  });

  it('throws when id format is invalid', () => {
    const filePath = writeConfig(
      'enc.json',
      JSON.stringify({ ...validConfig, id: 'lower' }),
    );
    expect(() => loadEncounterConfig(filePath)).toThrow(
      'Invalid encounter config',
    );
  });

  it('throws when clearPartyThreshold references non-existent prog point', () => {
    const filePath = writeConfig(
      'enc.json',
      JSON.stringify({ ...validConfig, clearPartyThreshold: 'MISSING' }),
    );
    expect(() => loadEncounterConfig(filePath)).toThrow(
      "clearPartyThreshold 'MISSING' does not match any prog point id",
    );
  });

  it('throws when clearPartyThreshold is missing', () => {
    const { clearPartyThreshold: _, ...withoutThreshold } = validConfig;
    const filePath = writeConfig('enc.json', JSON.stringify(withoutThreshold));

    expect(() => loadEncounterConfig(filePath)).toThrow('clearPartyThreshold');
  });

  it('throws when there are no prog points', () => {
    const filePath = writeConfig(
      'enc.json',
      JSON.stringify({ ...validConfig, progPoints: [] }),
    );

    expect(() => loadEncounterConfig(filePath)).toThrow('progPoints');
  });

  it('allows a clear threshold that matches a prog point id', () => {
    const filePath = writeConfig('enc.json', JSON.stringify(validConfig));
    const result = loadEncounterConfig(filePath);
    expect(result.clearPartyThreshold).toBe('P2');
  });
});
