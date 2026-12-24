// The ids of the requests the AI sends to break.rocks. The kit makes them, before the first try, and keeps them until the end
// of the request is known: a request sent again under the same id is never done twice, so a lost answer is settled by
// sending it again, in this run or in a later one, and never by a new id.
import { randomBytes } from 'node:crypto';

/** What a request does: the post of an event, its change, an "Update" reply, a repost into another universe. */
export const ACTS = ['post', 'edit', 'reply', 'repost'] as const;
export type Act = (typeof ACTS)[number];

export interface OpenRequest {
  requestId: string; eventId: string; version: number; act: Act;
  /** The universe of the post or of the repost. */
  universe?: string;
  /** What the first try sent: a later try sends the same. */
  text?: string; source?: string[];
  firstAt: string; at: string; tries: number;
}

/** A UUIDv7 of [now]: break.rocks reads its date, and refuses (CLOCK_SKEW) one it does not know that is minutes old. */
export function uuidv7(now: number): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = 0x70 | (b[6]! & 0x0f);
  b[8] = 0x80 | (b[8]! & 0x3f);
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A try without an answer may still be running for this long: a new id waits for it, even when the platform does not know the former one. */
export const TRY_RUNS_MS = 60_000;

/** Beyond this, a request without a known end is no longer sent again by the kit: a human looks at the account and decides. */
export const RETRY_HOURS = 24;

/** The refusals that hold for the whole account now: the run stops. */
export const STOP_CODES = ['USAGE_LIMIT', 'USAGE_CONTENTION', 'AUDIENCE_QUOTA', 'RATE', 'RATE_LIMITED', 'PLATFORM_POSTING_BANNED', 'ACCOUNT_BANNED', 'DELEGATED_AGENT_NOT_ALLOWED'] as const;
/** The refusals of one universe: it is left out for the rest of the run. */
export const UNIVERSE_CODES = [
  'UNIVERSE_AGENTS_FORBIDDEN', 'POSTING_BANNED', 'DELEGATED_AGENT_UNIVERSE_NOT_ALLOWED', 'BANNED', 'MEMBERS_ONLY', 'ROLES_ONLY', 'NOT_MEMBER', 'CONDITIONS_NOT_ACCEPTED',
  'PRIVATE_UNIVERSE_ARCHIVED', 'PRIVATE_UNIVERSE_READ_ONLY', 'NOT_ACTIVE', 'REPOST_NEEDS_APPROVAL', 'REPOST_APPROVAL_REQUIRED',
] as const;
/** The refusals of what was sent. */
const CONTENT_CODES = [
  'TEXT_TOO_LONG', 'POST_TEXT_TOO_LONG', 'EMPTY_POST', 'TOO_MANY_TAGS', 'SOURCES_INVALID', 'POST_SOURCES_LIMIT', 'LINK_INVALID', 'EDIT_WINDOW_PASSED', 'NOT_AUTHOR',
  'REPLIES_LIMITED', 'ANSWERED_POST_DELETED', 'ALREADY_REPOSTED', 'NOT_FOUND', 'BLOCKED', 'LOCKED', 'INVALID_INPUT', 'INVALID_REQUEST_ID', 'CLOCK_SKEW',
] as const;

/**
 * The codes that say for sure that nothing went out. Every other one (no answer, a server error, a dependency out of reach,
 * a request still in progress, a code this kit does not know) leaves the end unknown: the post may be out.
 */
export const REFUSALS: ReadonlySet<string> = new Set([...STOP_CODES, ...UNIVERSE_CODES, ...CONTENT_CODES]);

/** The refusals that say it for the earlier tries of the same id too: the id is not known, or the repost is there. */
export const SETTLING: ReadonlySet<string> = new Set(['CLOCK_SKEW', 'ALREADY_REPOSTED']);
