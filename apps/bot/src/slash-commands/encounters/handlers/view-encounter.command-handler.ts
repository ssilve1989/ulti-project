import { Injectable, Logger } from '@nestjs/common';
import { SentryTraced } from '@sentry/nestjs';
import {
  type DerivedPartyStatus,
  derivePartyStatus,
  Encounter,
  EncounterFriendlyDescription,
  isEncounter,
  PartyStatus,
} from '@ulti-project/shared';
import type { ChatInputCommandInteraction } from 'discord.js';
import { Colors, EmbedBuilder, MessageFlags } from 'discord.js';
import { EncountersService } from '../../../encounters/encounters.service.js';
import { SlashCommand } from '../../slash-command.decorator.js';
import type { ISlashCommand } from '../../slash-command.interface.js';
import { EncountersSlashCommand } from '../encounters.slash-command.js';

@Injectable()
@SlashCommand({ builder: EncountersSlashCommand, subcommand: 'view' })
export class ViewEncounterCommandHandler implements ISlashCommand {
  private readonly logger = new Logger(ViewEncounterCommandHandler.name);

  constructor(private readonly encountersService: EncountersService) {}

  @SentryTraced()
  async execute(
    interaction: ChatInputCommandInteraction<'cached'>,
  ): Promise<void> {
    const encounterId = interaction.options.getString('encounter');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (encounterId) {
      await this.showSingleEncounter(interaction, encounterId);
    } else {
      await this.showAllEncounters(interaction);
    }
  }

  private async showSingleEncounter(
    interaction: ChatInputCommandInteraction,
    encounterId: string,
  ): Promise<void> {
    const [encounter, progPoints] = await Promise.all([
      this.encountersService.getEncounter(encounterId),
      this.encountersService.getAllProgPoints(encounterId),
    ]);

    if (!encounter) {
      await interaction.editReply({
        content: `❌ Encounter ${encounterId} not found.`,
      });
      return;
    }

    const { clearPartyThreshold } = encounter;
    if (!clearPartyThreshold) {
      throw new Error(
        `Encounter ${encounterId} has no clearPartyThreshold set`,
      );
    }

    const sortedProgPoints = [...progPoints].sort((a, b) => a.order - b.order);

    const groupedProgPoints = Object.groupBy(sortedProgPoints, (progPoint) =>
      derivePartyStatus(progPoints, clearPartyThreshold, progPoint.id),
    );

    const clearThresholdPoint = progPoints.find(
      (p) => p.id === clearPartyThreshold,
    );

    const embed = new EmbedBuilder()
      .setTitle(`${encounter.name} Configuration`)
      .setColor(Colors.Blue)
      .setDescription(`Total prog points: ${progPoints.length}`)
      .addFields({
        name: '🎯 Clear Party Threshold',
        value: clearThresholdPoint
          ? `${clearThresholdPoint.label} (${clearThresholdPoint.id})`
          : clearPartyThreshold,
      });

    const statuses: DerivedPartyStatus[] = [
      PartyStatus.ProgParty,
      PartyStatus.ClearParty,
    ];
    for (const status of statuses) {
      const points = groupedProgPoints[status];
      if (points && points.length > 0) {
        const statusEmoji = this.getStatusEmoji(status);
        const pointsList = points
          .map((p) => {
            const activeIcon = p.active ? '✅' : '❌';
            return `• ${activeIcon} ${p.label} (${p.id})`;
          })
          .join('\n');

        embed.addFields({
          name: `${statusEmoji} ${status} (${points.length})`,
          value:
            pointsList.length > 1024
              ? `${pointsList.substring(0, 1020)}...`
              : pointsList,
          inline: false,
        });
      }
    }

    await interaction.editReply({ embeds: [embed] });
  }

  private async showAllEncounters(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    const embed = new EmbedBuilder()
      .setTitle('All Encounters Overview')
      .setColor(Colors.Blue)
      .setDescription('Configuration status for all encounters:');

    const encounterPromises = Object.entries(Encounter).map(
      async ([key, encounterId]) => {
        try {
          const [encounter, progPoints] = await Promise.all([
            this.encountersService.getEncounter(encounterId),
            this.encountersService.getAllProgPoints(encounterId),
          ]);

          return {
            key,
            encounterId,
            encounter,
            progPoints,
            error: null,
          };
        } catch (error) {
          this.logger.warn(
            error,
            `Failed to load data for encounter ${encounterId}`,
          );
          return {
            key,
            encounterId,
            encounter: null,
            progPoints: [],
            error,
          };
        }
      },
    );

    const encounterResults = await Promise.all(encounterPromises);

    let hasData = false;

    for (const {
      key,
      encounterId,
      encounter,
      progPoints,
      error,
    } of encounterResults) {
      if (error) {
        embed.addFields({
          name: `❌ ${key}`,
          value: 'Error loading data',
          inline: true,
        });
      } else if (encounter || progPoints.length > 0) {
        hasData = true;
        const status = encounter ? '✅ Configured' : '⚠️ Partial data';
        const description =
          encounter?.name ||
          (isEncounter(encounterId)
            ? EncounterFriendlyDescription[encounterId]
            : undefined);

        embed.addFields({
          name: `${status} ${key}`,
          value: `${description}\nProg Points: ${progPoints.length}`,
          inline: true,
        });
      }
    }

    if (!hasData) {
      embed.setDescription(
        'No encounter data found. Run the migration script to populate data from constants.',
      );
    }

    await interaction.editReply({ embeds: [embed] });
  }

  private getStatusEmoji(status: PartyStatus): string {
    switch (status) {
      case PartyStatus.EarlyProgParty:
        return '🟡';
      case PartyStatus.ProgParty:
        return '🟠';
      case PartyStatus.ClearParty:
        return '🔴';
      case PartyStatus.Cleared:
        return '✅';
      default:
        return '⚪';
    }
  }
}
