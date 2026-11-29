import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { createClient } from 'redis';
import {
	IPublicFormChallengeAnswer,
	IPublicFormChallengeContext,
	IPublicFormChallengePolicy,
	IPublicFormChallengeVerifier,
	IPublicFormDefence,
	IPublicFormDefencePolicy,
	IPublicFormDefenceVerdict,
	IPublicFormRateLimit,
	IPublicFormSubmission,
	PUBLIC_FORM_CHALLENGE_VERIFIER,
	PublicFormBlockReason,
	PublicFormChallengeResult,
	PublicFormDefenceOutcome
} from '@gauzy/contracts';
import { EVER_REDIS_CLIENT } from '../redis/redis.module';
import { RedisThrottlerStorage } from '../throttler/redis-throttler.storage';
import { resolveThrottlerTracker, throttlerTrackerOptions } from '../throttler/tracker';
import {
	IPublicFormDefenceClock,
	PUBLIC_FORM_DEFENCE_CLOCK,
	SYSTEM_PUBLIC_FORM_DEFENCE_CLOCK
} from './public-form-defence.clock';
import { resolvePublicFormDefencePolicy, ResolvedPublicFormDefencePolicy } from './public-form-defence.policy';
import { hasBlockedDomain, isBlockedAddress, isTrapFilled } from './public-form-defence.rules';
import { PublicFormProofOfWork } from './public-form-proof-of-work';
import { renderTokenRefusal, signPublicFormRenderToken } from './public-form-render-token';

type RedisClient = ReturnType<typeof createClient>;

/** The counter family the defence's buckets are kept under, apart from the API throttle's own. */
const COUNTER_NAME = 'public-form-defence';

const ACCEPTED: IPublicFormDefenceVerdict = Object.freeze({ outcome: PublicFormDefenceOutcome.ACCEPT });

/** One counted submission. */
interface CountedHit {
	readonly hits: number;
	readonly blocked: boolean;
	readonly retryAfterSeconds: number;
}

const NOT_COUNTED: CountedHit = Object.freeze({ hits: 0, blocked: false, retryAfterSeconds: 0 });

/** A refusal for one reason, with the wait when a rate limit refused it. */
function blocked(reason: PublicFormBlockReason, retryAfterSeconds?: number): IPublicFormDefenceVerdict {
	if (retryAfterSeconds === undefined) {
		return { outcome: PublicFormDefenceOutcome.BLOCK, reason };
	}

	return { outcome: PublicFormDefenceOutcome.BLOCK, reason, retryAfterSeconds };
}

/**
 * A counter's key: a digest of its parts, so neither a network address nor an email address is written to
 * the shared store as it is.
 */
function counterKey(parts: readonly string[]): string {
	return createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex');
}

/**
 * The shared defence of the platform's public forms (`PUBLIC_FORM_DEFENCE`).
 *
 * Every rule comes from the caller's policy, so each feature keeps its own limits. Counters live on the
 * platform's Redis when one is configured, shared by every API replica like the API throttle's buckets,
 * and in the process otherwise. No route uses the defence unless its caller asks it to.
 */
@Injectable()
export class PublicFormDefenceService implements IPublicFormDefence, OnApplicationShutdown {
	private readonly clock: IPublicFormDefenceClock;
	private readonly challenges: IPublicFormChallengeVerifier;
	private readonly memoryCounters: ThrottlerStorageService | null = null;
	private readonly counters: ThrottlerStorage;

	constructor(
		@Optional() @Inject(EVER_REDIS_CLIENT) redisClient?: RedisClient | null,
		@Optional() @Inject(PUBLIC_FORM_CHALLENGE_VERIFIER) verifier?: IPublicFormChallengeVerifier | null,
		@Optional() @Inject(PUBLIC_FORM_DEFENCE_CLOCK) clock?: IPublicFormDefenceClock | null
	) {
		this.clock = clock ?? SYSTEM_PUBLIC_FORM_DEFENCE_CLOCK;
		this.challenges = verifier ?? new PublicFormProofOfWork(this.clock);

		if (redisClient) {
			this.counters = new RedisThrottlerStorage(redisClient);
			return;
		}

		this.memoryCounters = new ThrottlerStorageService();
		this.counters = this.memoryCounters;
	}

	/**
	 * Stops the sweep of the in-process counters.
	 */
	onApplicationShutdown(): void {
		this.memoryCounters?.onApplicationShutdown();
	}

	/**
	 * A signed token carrying the form and the time its page is rendered.
	 *
	 * @param formKey The form the page renders.
	 */
	issueRenderToken(formKey: string): string {
		return signPublicFormRenderToken(formKey, this.clock.now());
	}

	/**
	 * The verdict on one submission: the checks that need no counter first, so a refused submission never
	 * uses up an honest visitor's allowance; then the visitor's address, the values the caller counts, the
	 * challenge, and the form's own allowance last.
	 *
	 * @param submission The submission and the request it came with.
	 * @param policy The caller's own limits.
	 */
	async check(
		submission: IPublicFormSubmission,
		policy?: IPublicFormDefencePolicy
	): Promise<IPublicFormDefenceVerdict> {
		const rules = resolvePublicFormDefencePolicy(policy);
		const tracker = resolveThrottlerTracker(submission.client ?? {}, throttlerTrackerOptions());
		const refusal = this.refusalWithoutCounters(submission, rules, tracker);

		if (refusal !== null) {
			return blocked(refusal);
		}

		const addressHit = await this.count(rules.perAddress, ['address', submission.formKey, tracker]);

		if (addressHit.blocked) {
			return blocked(PublicFormBlockReason.ADDRESS_RATE, addressHit.retryAfterSeconds);
		}

		const identityVerdict = await this.identityVerdict(submission, rules);

		if (identityVerdict !== null) {
			return identityVerdict;
		}

		const challengeVerdict = await this.challengeVerdict(submission, rules, addressHit.hits);

		if (challengeVerdict !== null) {
			return challengeVerdict;
		}

		const formHit = await this.count(rules.perForm, ['form', submission.formKey]);

		if (formHit.blocked) {
			return blocked(PublicFormBlockReason.FORM_RATE, formHit.retryAfterSeconds);
		}

		return ACCEPTED;
	}

	/**
	 * How an answer to a challenge stands for the form, without spending it.
	 *
	 * @param formKey The form the challenge was issued for.
	 * @param answer The challenge token and the visitor's solution.
	 * @param policy The caller's own limits.
	 */
	async verifyChallenge(
		formKey: string,
		answer: IPublicFormChallengeAnswer,
		policy?: IPublicFormDefencePolicy
	): Promise<PublicFormChallengeResult> {
		const rules = resolvePublicFormDefencePolicy(policy);

		if (rules.challenge === null) {
			return PublicFormChallengeResult.WRONG;
		}

		return this.challenges.verify(answer, this.challengeContext(formKey, rules.challenge));
	}

	/** The first rule a submission breaks among those that need no counter, or `null`. */
	private refusalWithoutCounters(
		submission: IPublicFormSubmission,
		rules: ResolvedPublicFormDefencePolicy,
		tracker: string
	): PublicFormBlockReason | null {
		if (isBlockedAddress(tracker, rules.blockedAddresses)) {
			return PublicFormBlockReason.BLOCKED_ADDRESS;
		}

		if (hasBlockedDomain(submission.emails ?? [], rules.blockedDomains)) {
			return PublicFormBlockReason.BLOCKED_DOMAIN;
		}

		if (this.isTrapped(submission, rules)) {
			return PublicFormBlockReason.TRAP_FIELD;
		}

		if (rules.renderToken === null) {
			return null;
		}

		return renderTokenRefusal(submission.renderToken, submission.formKey, rules.renderToken, this.clock.now());
	}

	/** True when the policy has a trap field and the submission filled it in. */
	private isTrapped(submission: IPublicFormSubmission, rules: ResolvedPublicFormDefencePolicy): boolean {
		if (rules.trapField === null) {
			return false;
		}

		return isTrapFilled(submission.fields?.[rules.trapField]);
	}

	/** The refusal for the first counted value over its limit, or `null`. */
	private async identityVerdict(
		submission: IPublicFormSubmission,
		rules: ResolvedPublicFormDefencePolicy
	): Promise<IPublicFormDefenceVerdict | null> {
		for (const [name, rateLimit] of Object.entries(rules.perIdentity)) {
			const value = submission.identities?.[name];

			if (typeof value !== 'string' || value.trim() === '') {
				continue;
			}

			const normalized = value.trim().toLowerCase();
			const hit = await this.count(rateLimit, ['identity', submission.formKey, name, normalized]);

			if (hit.blocked) {
				return blocked(PublicFormBlockReason.IDENTITY_RATE, hit.retryAfterSeconds);
			}
		}

		return null;
	}

	/**
	 * Past the policy's number of submissions from one address, each further one answers a challenge first:
	 * none sent gets one, a wrong one is refused, an expired or already spent one gets a new one.
	 */
	private async challengeVerdict(
		submission: IPublicFormSubmission,
		rules: ResolvedPublicFormDefencePolicy,
		addressHits: number
	): Promise<IPublicFormDefenceVerdict | null> {
		const challenge = rules.challenge;

		if (challenge === null || addressHits <= challenge.afterAddressHits) {
			return null;
		}

		const context = this.challengeContext(submission.formKey, challenge);
		const answer = submission.challengeAnswer;

		if (!answer) {
			return this.challenged(context);
		}

		const result = await this.challenges.verify(answer, context);

		if (result === PublicFormChallengeResult.WRONG) {
			return blocked(PublicFormBlockReason.CHALLENGE_FAILED);
		}

		if (result === PublicFormChallengeResult.EXPIRED) {
			return this.challenged(context);
		}

		const firstUse = await this.spend(answer, context);

		if (!firstUse) {
			return this.challenged(context);
		}

		return null;
	}

	/** A new challenge for the visitor. */
	private async challenged(context: IPublicFormChallengeContext): Promise<IPublicFormDefenceVerdict> {
		const challenge = await this.challenges.issue(context);

		return { outcome: PublicFormDefenceOutcome.CHALLENGE, challenge };
	}

	/** Spends a solved challenge; `false` when it was spent before, so one answer lets one submission through. */
	private async spend(answer: IPublicFormChallengeAnswer, context: IPublicFormChallengeContext): Promise<boolean> {
		const onePerLifetime: IPublicFormRateLimit = { limit: 1, windowMs: context.lifetimeMs };
		const hit = await this.count(onePerLifetime, ['challenge', context.formKey, answer.token]);

		return !hit.blocked;
	}

	private challengeContext(
		formKey: string,
		challenge: Required<IPublicFormChallengePolicy>
	): IPublicFormChallengeContext {
		return { formKey, difficultyBits: challenge.difficultyBits, lifetimeMs: challenge.lifetimeMs };
	}

	/** Counts one submission against a limit; a rule that is off counts nothing. */
	private async count(rateLimit: IPublicFormRateLimit | null, parts: readonly string[]): Promise<CountedHit> {
		if (rateLimit === null) {
			return NOT_COUNTED;
		}

		const record = await this.counters.increment(
			counterKey(parts),
			rateLimit.windowMs,
			rateLimit.limit,
			rateLimit.windowMs,
			COUNTER_NAME
		);

		return {
			hits: record.totalHits,
			blocked: record.isBlocked,
			retryAfterSeconds: record.timeToBlockExpire
		};
	}
}
