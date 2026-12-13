import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import {
  type EncounterYamlConfig,
  readEncounterYaml,
  writeEncounterYaml,
} from './encounter-yaml.ts';

const TMP_DIR = join(tmpdir(), 'cli-encounter-yaml-test');

beforeEach(() => {
  mkdirSync(TMP_DIR, { recursive: true });
});

afterEach(() => {
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const sampleConfig: EncounterYamlConfig = {
  id: 'TOP',
  name: '[TOP] The Omega Protocol',
  description: '[TOP] The Omega Protocol',
  active: true,
  progPoints: [
    {
      id: 'P2 Party Synergy',
      label: 'Phase 2: Party Synergy',
      active: true,
    },
  ],
  clearPartyThreshold: 'P2 Party Synergy',
};

/** Writes `config` as YAML, bypassing the writer so invalid shapes can be stored. */
function writeRawYaml(config: object): string {
  const filePath = join(TMP_DIR, 'raw.yaml');
  writeFileSync(filePath, stringify(config));
  return filePath;
}

describe('writeEncounterYaml', () => {
  it('writes a file with schema header', () => {
    writeEncounterYaml(TMP_DIR, sampleConfig);
    const content = readFileSync(join(TMP_DIR, 'TOP.yaml'), 'utf-8');
    expect(content).toMatch(
      /^# yaml-language-server: \$schema=\.\/encounter\.schema\.yaml/,
    );
    expect(content).toContain('id: TOP');
    expect(content).toContain('active: true');
  });

  it('creates the directory if it does not exist', () => {
    const nested = join(TMP_DIR, 'nested', 'dir');
    writeEncounterYaml(nested, sampleConfig);
    const content = readFileSync(join(nested, 'TOP.yaml'), 'utf-8');
    expect(content).toContain('id: TOP');
  });
});

describe('readEncounterYaml', () => {
  it('reads and validates a written file (roundtrip)', () => {
    writeEncounterYaml(TMP_DIR, sampleConfig);
    const result = readEncounterYaml(join(TMP_DIR, 'TOP.yaml'));
    expect(result.id).toBe('TOP');
    expect(result.name).toBe('[TOP] The Omega Protocol');
    expect(result.active).toBe(true);
    expect(result.progPoints).toHaveLength(1);
    expect(result.clearPartyThreshold).toBe('P2 Party Synergy');
  });

  it('rejects a file without a clear party threshold', () => {
    const { clearPartyThreshold: _, ...withoutThreshold } = sampleConfig;

    expect(() => readEncounterYaml(writeRawYaml(withoutThreshold))).toThrow(
      'clearPartyThreshold',
    );
  });

  it('rejects a clear party threshold that names no prog point', () => {
    expect(() =>
      readEncounterYaml(
        writeRawYaml({ ...sampleConfig, clearPartyThreshold: 'MISSING' }),
      ),
    ).toThrow("clearPartyThreshold 'MISSING' does not match any prog point id");
  });

  it('rejects a file with no prog points', () => {
    expect(() =>
      readEncounterYaml(writeRawYaml({ ...sampleConfig, progPoints: [] })),
    ).toThrow('progPoints');
  });

  it('throws on invalid content', () => {
    const filePath = join(TMP_DIR, 'bad.yaml');
    writeFileSync(filePath, 'id: 123\nactive: notbool');
    expect(() => readEncounterYaml(filePath)).toThrow('Invalid encounter YAML');
  });
});
