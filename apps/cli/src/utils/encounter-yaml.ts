import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml, stringify } from 'yaml';
import { z } from 'zod';

const YAML_SCHEMA_HEADER =
  '# yaml-language-server: $schema=./encounter.schema.yaml';

const EncounterYamlProgPointSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  active: z.boolean(),
});

/** Fails validation when `clearPartyThreshold` names no prog point. */
export function validateClearThreshold(
  config: { progPoints: { id: string }[]; clearPartyThreshold: string },
  ctx: z.RefinementCtx,
): void {
  if (!config.progPoints.some((p) => p.id === config.clearPartyThreshold)) {
    ctx.addIssue({
      code: 'custom',
      path: ['clearPartyThreshold'],
      message: `clearPartyThreshold '${config.clearPartyThreshold}' does not match any prog point id`,
    });
  }
}

const EncounterYamlConfigSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[A-Z_]+$/, 'id must be uppercase letters and underscores only'),
    name: z.string().min(1),
    description: z.string().min(1),
    mode: z.enum(['legacy', 'ultimate', 'savage']).optional(),
    active: z.boolean(),
    emoji: z.string().optional(),
    fflogsEncounterIds: z.array(z.number().int().positive()).optional(),
    progPoints: z.array(EncounterYamlProgPointSchema).min(1),
    clearPartyThreshold: z.string().min(1),
  })
  .superRefine(validateClearThreshold);

export type EncounterYamlConfig = z.infer<typeof EncounterYamlConfigSchema>;

export function readEncounterYaml(filePath: string): EncounterYamlConfig {
  const raw = readFileSync(filePath, 'utf-8');
  const parsed: unknown = parseYaml(raw);

  const result = EncounterYamlConfigSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid encounter YAML:\n${issues}`);
  }

  return result.data;
}

export function writeEncounterYaml(
  dirPath: string,
  config: EncounterYamlConfig,
): void {
  mkdirSync(dirPath, { recursive: true });
  const filePath = join(dirPath, `${config.id}.yaml`);
  const content = stringify(config, { indent: 2 });
  const withHeader = `${YAML_SCHEMA_HEADER}\n\n${content}`;
  writeFileSync(filePath, withHeader);
}
