import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import * as Sentry from '@sentry/nestjs';
import { SentryTraced } from '@sentry/nestjs';
import {
  type ApprovedSignupDocument,
  type AwaitingReviewSignupDocument,
  type DeclinedSignupDocument,
  Encounter,
  isAwaitingReview,
  PartyStatus,
  SignupStatus,
} from '@ulti-project/shared';
import {
  DiscordAPIError,
  type Emoji,
  Events,
  Message,
  MessageReaction,
  type PartialMessage,
  type PartialMessageReaction,
  type PartialUser,
  RESTJSONErrorCodes,
  User,
} from 'discord.js';
import {
  concatMap,
  debounceTime,
  fromEvent,
  groupBy,
  mergeMap,
  Subscription,
} from 'rxjs';
import { match } from 'ts-pattern';
import { withUnitOfWork } from '../../common/sentry.js';
import { getMessageLink } from '../../discord/discord.consts.js';
import {
  getFirstEmbed,
  hydrateReaction,
  hydrateUser,
} from '../../discord/discord.helpers.js';
import { DiscordService } from '../../discord/discord.service.js';
import { EncountersService } from '../../encounters/encounters.service.js';
import { ErrorService } from '../../error/error.service.js';
import { SettingsCollection } from '../../firebase/collections/settings-collection.js';
import { SignupCollection } from '../../firebase/collections/signup.collection.js';
import type { SettingsDocument } from '../../firebase/models/settings.model.js';
import { SheetsService } from '../../sheets/sheets.service.js';
import {
  type ApprovalDecision,
  ApprovalDecisionRequestService,
} from './approval-decision-request.service.js';
import { DeclineReasonRequestService } from './decline-reason-request.service.js';
import {
  SignupApprovedEvent,
  SignupDeclinedEvent,
} from './events/signup.events.js';
import { SIGNUP_MESSAGES, SIGNUP_REVIEW_REACTIONS } from './signup.consts.js';
import {
  getErrorReplyMessage,
  hasClearedStatus,
  isBotReaction,
  isValidReactionEmoji,
} from './signup.utils.js';

type ReactionEvent = {
  reaction: MessageReaction | PartialMessageReaction;
  user: User | PartialUser;
};

@Injectable()
class SignupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SignupService.name);
  private subscription?: Subscription;

  constructor(
    private readonly approvalDecisionRequestService: ApprovalDecisionRequestService,
    private readonly declineReasonRequestService: DeclineReasonRequestService,
    private readonly discordService: DiscordService,
    private readonly encountersService: EncountersService,
    private readonly eventBus: EventBus,
    private readonly repository: SignupCollection,
    private readonly settingsCollection: SettingsCollection,
    private readonly sheetsService: SheetsService,
    private readonly errorService: ErrorService,
  ) {}

  onApplicationBootstrap() {
    this.subscription = fromEvent(
      this.discordService.client,
      Events.MessageReactionAdd,
      (
        reaction: MessageReaction | PartialMessageReaction,
        user: User | PartialUser,
      ) => ({ reaction, user }),
    )
      .pipe(
        groupBy(({ reaction }) => reaction.message.id, {
          duration: (group$) => group$.pipe(debounceTime(30_000)),
        }),
        mergeMap((group$) =>
          group$.pipe(
            concatMap((event) =>
              withUnitOfWork(() =>
                Sentry.withScope((scope) => {
                  // Prevent Sentry from capturing the event if we've determined we aren't going to handle it anyway.
                  // Only an explicit `false` drops it: errors thrown before that check (settings, hydration, a
                  // missing reviewer role) must still be reported.
                  scope.addEventProcessor((event) =>
                    event.extra?.shouldHandleReaction === false ? null : event,
                  );

                  return Sentry.startSpan(
                    { name: Events.MessageReactionAdd },
                    () => this.processEvent(event),
                  );
                }),
              ),
            ),
          ),
        ),
      )
      .subscribe();
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
  }

  async processEvent(event: ReactionEvent): Promise<void> {
    if (!event.reaction.message.inGuild()) {
      return;
    }
    const scope = Sentry.getCurrentScope();
    scope.setExtra('message', getMessageLink(event.reaction.message));

    try {
      const settings = await this.settingsCollection.getSettings(
        event.reaction.message.guildId,
      );

      if (!settings) {
        return;
      }

      const [reaction, user] = await Promise.all([
        hydrateReaction(event.reaction),
        hydrateUser(event.user),
      ]);

      scope.setUser({
        id: user.id,
        username: user.username,
      });

      const shouldHandle = await this.shouldHandleReaction(
        {
          message: event.reaction.message,
          emoji: reaction.emoji,
        },
        user,
        settings,
      );

      scope.setExtra('shouldHandleReaction', shouldHandle);

      if (shouldHandle) {
        await this.handleReaction(reaction, user, settings);
      }
    } catch (error) {
      await this.handleError(error, event.user, event.reaction.message);
    }
  }

  @SentryTraced()
  private async handleReaction(
    { message, emoji }: MessageReaction,
    user: User,
    settings: SettingsDocument,
  ) {
    if (!message.inGuild()) {
      this.logger.warn(`message ${message.id} is not in a guild`);
      return;
    }

    // TODO: If for some reason this throws and there is no signup, we should inform the person performing the interaction
    // that there is no associated signup anymore
    const signup = await this.repository.findByReviewId(message.id);

    if (!isAwaitingReview(signup)) {
      this.logger.log(
        `signup ${signup.reviewMessageId} already reviewed by ${user.displayName}`,
      );
      return;
    }

    const event = await match(emoji.name)
      .with(SIGNUP_REVIEW_REACTIONS.APPROVED, () =>
        this.handleApprovedReaction(signup, message, user, settings),
      )
      .with(SIGNUP_REVIEW_REACTIONS.DECLINED, () =>
        this.handleDeclinedReaction(signup, message, user),
      )
      .otherwise(() => undefined);

    event && this.eventBus.publish(event);
  }

  private async shouldHandleReaction(
    { message, emoji }: { message: Message<true>; emoji: Emoji },
    user: User,
    settings: SettingsDocument,
  ): Promise<boolean> {
    // Check that this event was in the configured review channel
    if (message.channelId !== settings.reviewChannel) {
      return false;
    }

    // Check if reaction is from the bot itself
    if (isBotReaction(message.author?.id ?? '', user.id)) {
      return false;
    }

    // Check if emoji is a valid review reaction
    if (!isValidReactionEmoji(emoji.name)) {
      return false;
    }

    // only a review reaction needs the role, so the bot's own reactions (and
    // stray emoji) don't fail when it's missing
    if (!settings.reviewerRole) {
      throw new Error(
        `No reviewer role configured for guild: ${message.guildId}`,
      );
    }

    // Check if user has reviewer role
    return await this.discordService.userHasRole({
      userId: user.id,
      roleId: settings.reviewerRole,
      guildId: message.guildId,
    });
  }

  private async handleApprovedReaction(
    signup: AwaitingReviewSignupDocument,
    message: Message<true>,
    user: User,
    settings: SettingsDocument,
  ): Promise<SignupApprovedEvent | undefined> {
    const decision = await this.confirmProgPoint(signup, message, user);

    if (decision.type === 'cancelled') {
      // No DM here: the Cancel button's own followUp already confirmed the
      // cancellation to the reviewer in the DM thread. Swallow (but report)
      // a revert failure rather than letting it propagate to handleError,
      // which would DM a contradictory "something went wrong" on top of the
      // cancellation confirmation the reviewer already received.
      try {
        await this.revertReviewReaction(user, message);
      } catch (error) {
        this.errorService.captureError(error);
      }
      return undefined;
    }

    const approvedSignup = await this.buildApprovedSignup(
      signup,
      message,
      user,
      decision.progPoint,
    );
    const recorded = await this.persistApprovedSignup(
      approvedSignup,
      settings,
      user,
    );

    if (!recorded) {
      this.logger.warn(
        `Approval not recorded for signup ${approvedSignup.discordId}-${approvedSignup.encounter}, signup state changed`,
      );
      await Promise.all([
        this.discordService.sendDirectMessage(
          user.id,
          SIGNUP_MESSAGES.APPROVAL_NOT_RECORDED,
        ),
        this.revertUnrecordedApproval(user, message),
      ]);
      return undefined;
    }

    return new SignupApprovedEvent(
      approvedSignup,
      settings,
      user,
      message,
      decision.comment,
    );
  }

  private async confirmProgPoint(
    signup: AwaitingReviewSignupDocument,
    message: Message<true>,
    user: User,
  ): Promise<ApprovalDecision> {
    const sourceEmbed = getFirstEmbed(message);

    return await this.approvalDecisionRequestService.requestApprovalDecision(
      signup,
      sourceEmbed,
      user,
    );
  }

  private async buildApprovedSignup(
    signup: AwaitingReviewSignupDocument,
    message: Message<true>,
    user: User,
    progPoint: string | undefined,
  ): Promise<ApprovedSignupDocument> {
    const partyStatus = progPoint
      ? await this.getPartyStatus(signup.encounter, progPoint)
      : undefined;

    return {
      ...signup,
      status: SignupStatus.APPROVED,
      reviewMessageId: signup.reviewMessageId ?? message.id,
      reviewedBy: user.username,
      progPoint,
      partyStatus,
    };
  }

  /**
   * Writes the approval to Firestore, unless the signup was reviewed or
   * resubmitted while the reviewer was deciding, then to the spreadsheet.
   * Firestore goes first so a stale approval never reaches the sheet.
   * @returns whether the approval was recorded
   */
  private async persistApprovedSignup(
    confirmedSignup: ApprovedSignupDocument,
    settings: SettingsDocument,
    user: User,
  ): Promise<boolean> {
    const key = {
      discordId: confirmedSignup.discordId,
      encounter: confirmedSignup.encounter,
    };
    const { revision } = confirmedSignup;

    const recorded = hasClearedStatus(confirmedSignup)
      ? await this.repository.removeClearedSignup(key, revision)
      : await this.repository.approveSignup(
          {
            ...key,
            partyStatus: confirmedSignup.partyStatus,
            progPoint: confirmedSignup.progPoint,
          },
          user.username,
          revision,
        );

    if (recorded && settings.spreadsheetId) {
      await this.updateSpreadsheet(
        confirmedSignup,
        settings.spreadsheetId,
        user,
      );
    }

    return recorded;
  }

  /**
   * The approval is already recorded, so a failed sheet write is reported and
   * handed to the reviewer to fix by hand, not undone.
   */
  private async updateSpreadsheet(
    confirmedSignup: ApprovedSignupDocument,
    spreadsheetId: string,
    user: User,
  ): Promise<void> {
    try {
      await this.sheetsService.upsertSignup(confirmedSignup, spreadsheetId);
    } catch (error) {
      this.errorService.captureError(error);
      await this.discordService
        .sendDirectMessage(
          user.id,
          `${SIGNUP_MESSAGES.APPROVAL_SHEET_NOT_UPDATED}\n\nSignup: **${confirmedSignup.encounter}** by **${confirmedSignup.username}**`,
        )
        .catch((dmError: unknown) => this.errorService.captureError(dmError));
    }
  }

  /**
   * Takes back the reviewer's reaction on an approval that wasn't recorded.
   * The review message is gone if the player resubmitted, which is fine.
   */
  private async revertUnrecordedApproval(
    user: User,
    message: Message<true>,
  ): Promise<void> {
    try {
      await this.revertReviewReaction(user, message);
    } catch (error) {
      if (
        !(
          error instanceof DiscordAPIError &&
          error.code === RESTJSONErrorCodes.UnknownMessage
        )
      ) {
        this.errorService.captureError(error);
      }
    }
  }

  private async handleDeclinedReaction(
    signup: AwaitingReviewSignupDocument,
    message: Message<true>,
    user: User,
  ): Promise<SignupDeclinedEvent> {
    const declinedSignup = this.buildDeclinedSignup(signup, user);

    // Update signup status immediately (for sequential reaction processing)
    await this.repository.declineSignup(
      {
        discordId: declinedSignup.discordId,
        encounter: declinedSignup.encounter,
      },
      user.username,
    );

    // Fire decline reason request with event dispatch context (non-blocking)
    this.declineReasonRequestService
      .requestDeclineReason(declinedSignup, user, message)
      .catch((error) => {
        this.logger.error(
          error,
          `Failed to request decline reason for signup ${declinedSignup.discordId}-${declinedSignup.encounter}`,
        );
      });

    // Return event immediately for embed footer update
    return new SignupDeclinedEvent(declinedSignup, user, message);
  }

  private buildDeclinedSignup(
    signup: AwaitingReviewSignupDocument,
    user: User,
  ): DeclinedSignupDocument {
    return {
      ...signup,
      status: SignupStatus.DECLINED,
      reviewedBy: user.username,
    };
  }

  private async handleError(
    error: unknown,
    user: User | PartialUser,
    message: Message | PartialMessage,
  ): Promise<void> {
    const reply = getErrorReplyMessage(error);

    Sentry.getCurrentScope().setContext('reply', { reply });
    this.errorService.captureError(error);

    // TODO: Improve error reporting to better inform user what happened
    const results = await Promise.allSettled([
      this.revertReviewReaction(user, message),
      this.discordService.sendDirectMessage(user.id, reply),
    ]);

    for (const result of results) {
      if (result.status === 'rejected') {
        this.errorService.captureError(result.reason);
      }
    }
  }

  private async revertReviewReaction(
    user: User | PartialUser,
    message: Message | PartialMessage,
  ): Promise<void> {
    await Promise.all([
      message.reactions.cache
        .get(SIGNUP_REVIEW_REACTIONS.APPROVED)
        ?.users.remove(user.id),
      message.reactions.cache
        .get(SIGNUP_REVIEW_REACTIONS.DECLINED)
        ?.users.remove(user.id),
    ]);
  }

  private async getPartyStatus(
    encounter: Encounter,
    progPoint: string,
  ): Promise<PartyStatus> {
    if (progPoint === PartyStatus.Cleared) {
      return PartyStatus.Cleared;
    }

    return await this.encountersService.getPartyStatusForProgPoint(
      encounter,
      progPoint,
    );
  }
}

export { SignupService };
