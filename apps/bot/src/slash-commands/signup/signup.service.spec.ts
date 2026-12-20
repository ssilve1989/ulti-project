import { Test, TestingModule } from '@nestjs/testing';
import * as Sentry from '@sentry/nestjs';
import {
  Encounter,
  PartyStatus,
  type SignupDocument,
  SignupStatus,
} from '@ulti-project/shared';
import type { Message, MessageReaction, ReactionEmoji, User } from 'discord.js';
import { beforeEach, describe, expect, it, type Mocked, vi } from 'vitest';
import { DiscordService } from '../../discord/discord.service.js';
import { ErrorService } from '../../error/error.service.js';
import { SettingsCollection } from '../../firebase/collections/settings-collection.js';
import { SignupCollection } from '../../firebase/collections/signup.collection.js';
import type { SettingsDocument } from '../../firebase/models/settings.model.js';
import { SheetsService } from '../../sheets/sheets.service.js';
import {
  createAutoMock,
  mockOf,
  partialMock,
} from '../../test-utils/mock-factory.js';
import { ApprovalDecisionRequestService } from './approval-decision-request.service.js';
import { SignupApprovedEvent } from './events/signup.events.js';
import { SIGNUP_MESSAGES, SIGNUP_REVIEW_REACTIONS } from './signup.consts.js';
import { SignupService } from './signup.service.js';

describe('SignupService', () => {
  let service: SignupService;
  let fixture: TestingModule;
  let user: User;
  let settings: SettingsDocument;
  let signup: SignupDocument;
  let discordService: Mocked<DiscordService>;
  let errorService: Mocked<ErrorService>;

  beforeEach(async () => {
    fixture = await Test.createTestingModule({
      providers: [SignupService],
    })
      .useMocker(createAutoMock)
      .compile();

    service = fixture.get(SignupService);
    discordService = fixture.get(DiscordService);
    errorService = fixture.get(ErrorService);

    user = mockOf<User>({
      id: 'userId',
      displayAvatarURL: () => 'http://someurl.com',
      toString: () => '<@someuser>',
    });
    settings = partialMock<SettingsDocument>({});
    signup = partialMock<SignupDocument>({
      reviewMessageId: 'messageId',
      reviewedBy: undefined,
      discordId: 'abc123',
    });
  });

  it('reports but does not DM when reverting the reaction fails after a cancelled approval', async () => {
    const approvalDecisionRequestService: Mocked<ApprovalDecisionRequestService> =
      fixture.get(ApprovalDecisionRequestService);
    approvalDecisionRequestService.requestApprovalDecision.mockResolvedValue({
      type: 'cancelled',
    });

    const revertError = new Error('Missing Permissions');
    const message = mockOf<Message<true>>({
      inGuild: () => true,
      embeds: [{}],
      reactions: {
        cache: {
          get: (key: string) =>
            key === SIGNUP_REVIEW_REACTIONS.APPROVED
              ? { users: { remove: vi.fn().mockRejectedValue(revertError) } }
              : undefined,
        },
      },
    });

    const event = await service['handleApprovedReaction'](
      signup,
      message,
      user,
      settings,
    );

    expect(event).toBeUndefined();
    expect(errorService.captureError).toHaveBeenCalledWith(revertError);
    expect(discordService.sendDirectMessage).not.toHaveBeenCalled();
  });

  describe('when the spreadsheet cannot be updated after an approval is recorded', () => {
    it('keeps the approval, reports the error, and tells the reviewer to add the row by hand', async () => {
      const approvalDecisionRequestService: Mocked<ApprovalDecisionRequestService> =
        fixture.get(ApprovalDecisionRequestService);
      const repository: Mocked<SignupCollection> =
        fixture.get(SignupCollection);
      const sheetsService: Mocked<SheetsService> = fixture.get(SheetsService);
      approvalDecisionRequestService.requestApprovalDecision.mockResolvedValue({
        type: 'approved',
        progPoint: PartyStatus.Cleared,
      });
      repository.removeClearedSignup.mockResolvedValue(true);
      // what the Sheets client rejects with when Google's API is unavailable
      const sheetError = new Error('503 The service is currently unavailable');
      sheetsService.upsertSignup.mockRejectedValue(sheetError);
      const awaiting = partialMock<SignupDocument>({
        discordId: 'abc123',
        encounter: Encounter.DSR,
        username: 'player',
        status: SignupStatus.PENDING,
        reviewMessageId: 'messageId',
        revision: 1,
      });
      const message = mockOf<Message<true>>({ id: 'messageId', embeds: [{}] });

      const event = await service['handleApprovedReaction'](
        awaiting,
        message,
        user,
        partialMock<SettingsDocument>({ spreadsheetId: 'sheet-1' }),
      );

      expect(event).toBeInstanceOf(SignupApprovedEvent);
      expect(errorService.captureError).toHaveBeenCalledWith(sheetError);
      expect(discordService.sendDirectMessage).toHaveBeenCalledWith(
        user.id,
        `${SIGNUP_MESSAGES.APPROVAL_SHEET_NOT_UPDATED}\n\nSignup: **${Encounter.DSR}** by **player**`,
      );
    });
  });

  describe('handleError', () => {
    const buildMessageWithReactions = (
      approvedRemove: ReturnType<typeof vi.fn>,
      declinedRemove: ReturnType<typeof vi.fn>,
    ) =>
      mockOf<Message<boolean>>({
        reactions: {
          cache: {
            get: (key: string) => {
              if (key === SIGNUP_REVIEW_REACTIONS.APPROVED) {
                return { users: { remove: approvedRemove } };
              }
              if (key === SIGNUP_REVIEW_REACTIONS.DECLINED) {
                return { users: { remove: declinedRemove } };
              }
              return undefined;
            },
          },
        },
      });

    it('reverts both reactions, DMs the reviewer, and captures the error', async () => {
      const approvedRemove = vi.fn().mockResolvedValue(undefined);
      const declinedRemove = vi.fn().mockResolvedValue(undefined);
      const message = buildMessageWithReactions(approvedRemove, declinedRemove);
      const error = new Error('boom');

      await service['handleError'](error, user, message);

      expect(approvedRemove).toHaveBeenCalledWith(user.id);
      expect(declinedRemove).toHaveBeenCalledWith(user.id);
      expect(discordService.sendDirectMessage).toHaveBeenCalledWith(
        user.id,
        expect.any(String),
      );
      expect(errorService.captureError).toHaveBeenCalledWith(error);
    });

    it('reports each rejected step and resolves without throwing when the DM send fails', async () => {
      const approvedRemove = vi.fn().mockResolvedValue(undefined);
      const declinedRemove = vi.fn().mockResolvedValue(undefined);
      const message = buildMessageWithReactions(approvedRemove, declinedRemove);
      const error = new Error('boom');
      const dmError = new Error('DMs closed');
      discordService.sendDirectMessage.mockRejectedValueOnce(dmError);

      await expect(
        service['handleError'](error, user, message),
      ).resolves.toBeUndefined();

      expect(errorService.captureError).toHaveBeenCalledWith(error);
      expect(errorService.captureError).toHaveBeenCalledWith(dmError);
    });
  });

  describe('processEvent', () => {
    it('resolves and reports a rejected DM without crashing when the error path fails to notify the reviewer', async () => {
      const settingsCollection: Mocked<SettingsCollection> =
        fixture.get(SettingsCollection);
      const dmError = new Error('DMs closed');
      discordService.sendDirectMessage.mockRejectedValueOnce(dmError);

      settingsCollection.getSettings.mockResolvedValueOnce(
        partialMock<SettingsDocument>({ reviewChannel: 'channelId' }),
      );

      const approvedRemove = vi.fn().mockResolvedValue(undefined);
      const declinedRemove = vi.fn().mockResolvedValue(undefined);
      const message = mockOf<Message<true>>({
        id: 'messageId',
        guildId: 'guildId',
        channelId: 'channelId',
        inGuild: () => true,
        reactions: {
          cache: {
            get: (key: string) => {
              if (key === SIGNUP_REVIEW_REACTIONS.APPROVED) {
                return { users: { remove: approvedRemove } };
              }
              if (key === SIGNUP_REVIEW_REACTIONS.DECLINED) {
                return { users: { remove: declinedRemove } };
              }
              return undefined;
            },
          },
        },
      });

      const reviewer = mockOf<User>({
        id: 'reviewerId',
        username: 'reviewer',
        partial: false,
      });

      const reaction = mockOf<MessageReaction>({
        message,
        partial: false,
        // a review reaction, in a guild with no reviewer role: the error path
        emoji: mockOf<ReactionEmoji>({
          name: SIGNUP_REVIEW_REACTIONS.APPROVED,
        }),
      });

      // processEvent writes extras to the current scope; specs share Sentry's
      // default one (`isolate: false`), so give it its own rather than leak
      await expect(
        Sentry.withScope(new Sentry.Scope(), () =>
          service.processEvent({ reaction, user: reviewer }),
        ),
      ).resolves.toBeUndefined();

      await vi.waitFor(() => {
        expect(errorService.captureError).toHaveBeenCalledWith(dmError);
      });
    });
  });
});
