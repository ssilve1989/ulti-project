import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { validateClearThreshold } from './encounter-yaml.ts';

const ProgPointSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
});

const EncounterConfigSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[A-Z_]+$/, 'id must be uppercase letters and underscores only'),
    name: z.string().min(1),
    description: z.string().min(1),
    mode: z.enum(['legacy', 'ultimate', 'savage']),
    emoji: z.string().optional(),
    fflogsEncounterIds: z.array(z.number().int().positive()).optional(),
    progPoints: z.array(ProgPointSchema).min(1),
    clearPartyThreshold: z.string().min(1),
  })
  .superRefine(validateClearThreshold);

export type EncounterConfig = z.infer<typeof EncounterConfigSchema>;

export function loadEncounterConfig(filePath: string): EncounterConfig {
  const ext = extname(filePath).toLowerCase();
  const raw = readFileSync(filePath, 'utf-8');

  let parsed: unknown;
  if (ext === '.yaml' || ext === '.yml') {
    parsed = parseYaml(raw);
  } else if (ext === '.json') {
    parsed = JSON.parse(raw);
  } else {
    throw new Error(
      `Unsupported config file format: ${ext}. Use .yaml, .yml, or .json`,
    );
  }

  const result = EncounterConfigSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid encounter config:\n${issues}`);
  }

  return result.data;
}
