---

name: edit-encounter-prog-points
description: Use when adding, editing, or deleting progression points in encounter YAML files, to avoid skipping validation or forgetting the required Firestore sync step
---

# Adding/Editing Encounter Progression Points

## Overview

Encounter progression points define raid milestones in the Discord bot. They live in YAML files but must be synced to Firestore to appear in the bot.

**Core principle:** YAML is source, Firestore is destination. Changes only appear after running the sync CLI command.

## When to Use

- Adding a new progression point to an encounter
- Editing an existing prog point (rename, change label, etc.)
- Deleting prog points
- Deactivating prog points
- Reorganizing prog point order
- Moving the clear party threshold

**When NOT to use:** For viewing encounters or understanding current bot state—read the YAML or Firestore directly, don't edit.

## Workflow

```
1. Edit YAML file
   ↓
2. Validate structure against schema
   ↓
3. Check the clear party threshold reference
   ↓
4. Run sync command (MANDATORY)
   ↓
5. Confirm sync successful
```

## Data Structure & Schema

Each prog point MUST have these fields:

```yaml
progPoints:
  - id: "P3: Apocalypse" # Required: Unique within encounter
    label: "Phase 3: Apocalypse" # Required: Display name in Discord
    active: true # Required: Boolean, controls tracking
```

### Party Status Is Derived, Not Stored

There is no per-point `partyStatus`. The bot derives it from the encounter's
`clearPartyThreshold` and each prog point's position (`order`):

- before the threshold → `Prog Party`
- the threshold point and everything after it → `Clear Party`

The prog/clear role, the spreadsheet section and the approval announcement all
follow from that. To change which points are Clear Party, move the threshold —
don't add a `partyStatus` field (the editor's JSON schema flags it and the CLI ignores it).

### Clear Party Threshold (Encounter-Level, Required)

```yaml
clearPartyThreshold: "P5: Fulgent 1" # First prog point of the clear party
```

- Required. It must match a prog point `id`, and the encounter needs at least one prog point.
- The bot errors loudly (command error + Sentry) when an encounter has no threshold.
- ⚠️ **When editing a prog point ID**, check whether `clearPartyThreshold` references it. If renamed, update the threshold too.
- The bot caches encounters for its process lifetime: a pushed threshold change takes effect after a bot restart.

## Editing Checklist

### Before Editing

- [ ] Have you read the current YAML file for the encounter?
- [ ] Does this change which prog points fall before/after `clearPartyThreshold`?

### While Editing

- [ ] Prog point has all 3 required fields: id, label, active
- [ ] `id` is unique within the encounter (no duplicates)
- [ ] Order in the array matters — it decides which side of the threshold a point is on
- [ ] If renaming an `id`: update `clearPartyThreshold` if it references it

### After Editing

- [ ] **MANDATORY: Run the sync command** (see Sync Commands below)
- [ ] Confirm the CLI output shows correct encounter name and prog point count

## Sync Commands

**After editing the YAML file, you MUST run one of these:**

```bash
# Sync a specific encounter (recommended)
pnpm cli encounters push FRU

# Sync all encounters (use cautiously)
pnpm cli encounters push

# Preview changes without syncing (dry-run)
pnpm cli encounters push --dry-run

# Skip confirmation prompts (useful for automation)
pnpm cli encounters push FRU --yes
```

**What the sync does:**

1. Validates YAML against schema
2. Replaces the encounter document (fields not in the YAML are dropped)
3. Clears old prog points from Firestore
4. Writes all prog points from YAML to Firestore
5. Discord bot reads from Firestore (NOT from YAML)

**Success output:** `Pushed FRU (18 prog points)`

If this doesn't appear, the sync failed and changes are **not in Firestore**.

### If Sync Validation Fails

The CLI will report errors like:

```
Invalid encounter YAML:
  • clearPartyThreshold: clearPartyThreshold 'P9' does not match any prog point id
  • progPoints: Too small: expected array to have >=1 items
```

**What this means:** Your YAML has an error. Do NOT skip the sync and hope it works—fix the error and retry.

**Common validation errors:**

- `clearPartyThreshold ... does not match any prog point id` → The threshold names a missing id; fix the threshold or add the prog point
- `clearPartyThreshold: Invalid input: expected string, received undefined` → The threshold is missing; every encounter needs one
- `progPoints: Too small: expected array to have >=1 items` → An encounter needs at least one prog point
- `required field missing` → Check prog point has id, label, active

## Common Mistakes

| Mistake                                          | Why It Breaks                                       | Fix                                                                                  |
| ------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Edit YAML, don't run sync                        | Changes never reach Firestore; bot shows old data   | Always run `pnpm cli encounters push ENCOUNTER_ID`                                   |
| Add a `partyStatus` to a prog point              | Ignored; status is derived from the threshold       | Move `clearPartyThreshold` instead                                                   |
| Rename prog point id but forget threshold update | Threshold references a broken id; validation fails  | If `clearPartyThreshold: "P3: Old Name"` and you rename it, update the threshold too |
| Delete the threshold prog point                  | Threshold references a deleted id; validation fails | Move `clearPartyThreshold` to another point first                                    |
| Reorder prog points carelessly                   | Points can cross the threshold and change party     | Check which side of the threshold each moved point ends up on                        |
| Copy-paste prog point with duplicate id          | Duplicate ids break lookups                         | Change id to something unique within encounter                                       |
| Assume YAML changes auto-reflect in bot          | They don't—bot reads Firestore (and caches it)      | Sync, then restart the bot for threshold changes                                     |

## Example: Adding a New Prog Point

```yaml
# FRU.yaml
id: FRU
name: "[FRU] Futures Rewritten"
clearPartyThreshold: "P5: Fulgent 1"
progPoints:
  - id: "P3: Apocalypse"
    label: "Phase 3: Apocalypse"
    active: true

  # NEW: before the threshold, so it is Prog Party
  - id: "P4: Adds"
    label: "Phase 4: Adds"
    active: true

  - id: "P5: Fulgent 1"
    label: "Phase 5: Fulgent Blade 1"
    active: true
```

Then sync:

```bash
pnpm cli encounters push FRU
```

Output: `Pushed FRU (N prog points)` where N includes your new point.

## Example: Renaming with Threshold Update

Renaming `P5: Fulgent 1` → `P5: Fulgent Blade 1`:

```yaml
# Update the prog point
progPoints:
  - id: "P5: Fulgent Blade 1" # Changed id
    label: "Phase 5: Fulgent Blade 1"
    active: true

# The threshold referenced the old id, so update it too
clearPartyThreshold: "P5: Fulgent Blade 1"
```

Then sync:

```bash
pnpm cli encounters push FRU
```

## Red Flags - Stop and Validate

These signal you're about to make a mistake:

- **"I'll just edit YAML and it will show up"** → You MUST sync
- **"I'll mark this point Clear Party"** → There's no per-point status; move `clearPartyThreshold`
- **"I renamed the id but the threshold doesn't need updating"** → Check whether it references it
- **"YAML looks valid to me"** → Run sync; let the schema validator decide
- **"I'm tired, just ship it"** → Forgetting sync is the #1 failure mode under exhaustion

## Workflow Decision Tree

```
Is this about adding/editing a prog point or the threshold?
├─ YES: Proceed with this skill
└─ NO: Use different reference

Am I certain I know the prog point's id, label, and position?
├─ NO: Read the YAML file first
└─ YES: Continue

Does the edit change a prog point id, or which points sit before/after the threshold?
├─ YES: Check clearPartyThreshold and update it if needed
└─ NO: Continue

Have I made the YAML changes?
├─ NO: Make them now
└─ YES: Continue

Am I about to run pnpm cli encounters push?
├─ NO: Stop. This step is mandatory.
└─ YES: Do it now, observe the output
```

## Why This Matters

The sync step is not optional because:

1. **Discord bot reads Firestore, not YAML** — YAML is source-of-truth for data, but bot needs live data in Firestore
2. **Schema validation catches mistakes** — A missing or mismatched threshold fails the push instead of breaking approvals
3. **Ordering is preserved** — Prog point order in Discord, and which party each point belongs to, comes from Firestore document order
4. **The threshold must exist** — The bot derives party status from it at approval time and errors without it

Skipping sync is the #1 cause of "I made a change but the bot doesn't show it" bugs.
