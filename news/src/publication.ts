// What record_publication accepts: an id of break.rocks, and a post the platform really has. The AI says what it
// published; the kit reads the post back with the breakrocks CLI, so that an event is never taken for published on the
// word of the AI alone (a refusal it did not read, an id it made up).
import { showPost, type PostState } from './cli.js';
import { runnerEnv } from './loop.js';
import { recordPublication } from './service.js';
import type { Launch, PublicationStatus } from './types.js';

/**
 * An id of a post, a reply or a repost: 32 hexadecimal digits and the code of its cell, of 2 or 4 characters, after them
 * (before them on some ids); a UUID, with or without its code, on older ones. Nothing is read in it: it is only told from a
 * text that is no id.
 */
const HEX = '(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})';
const CODE = '(?:[a-z0-9]{2}|[a-z0-9]{4})';
const PLATFORM_ID = new RegExp(`^(?:${CODE}[_-])?${HEX}$|^${HEX}[_-]${CODE}$`);
export const isPlatformId = (id: string) => PLATFORM_ID.test(id);

export interface RecordInput { eventId: string; postId: string; summaryVersion: number; text: string; status: Exclude<PublicationStatus, 'drafted'> }
export interface RecordDeps { read?: (postId: string) => Promise<PostState>; sleep?: (ms: number) => Promise<void> }

/**
 * What the breakrocks CLI answers when it does not know the end of a request: no answer of the platform, or a request the
 * platform was still working on (CONFLICT with errorInfo.requestInProgress). The post may be out: recorded as failed, its
 * event would come back as new and go out twice.
 */
const END_NOT_KNOWN = /\bNETWORK_ERROR\b|\brequestInProgress\b/;

/** How many times a post that is not found is read again, 2 seconds apart: it was published a moment ago. */
const READS = 3;

function reader(launch: Launch): ((postId: string) => Promise<PostState>) | undefined {
  const agent = launch.config.agent;
  return agent && ((postId) => showPost(agent.breakrocks, postId, { agent: agent.identity.agent, environment: agent.identity.env }, runnerEnv(agent)));
}

/**
 * Records a publication once the platform shows its post. No such post: refused, nothing recorded. The platform could not
 * be asked (no CLI in a launch written by hand, no network): recorded, since a post may be out and must not go out twice,
 * with `confirmed: false`, which the loop reports.
 */
export async function recordChecked(launch: Launch, input: RecordInput, deps: RecordDeps = {}) {
  if (input.status === 'failed') {
    const unknown = END_NOT_KNOWN.exec(input.text)?.[0];
    if (unknown) throw new Error(`${unknown} is not a refusal: the post may be out or not. Nothing was recorded: never send it again, call mark_event(id, "needs_review") and say so in the report`);
    return recordPublication(launch, input);
  }
  if (!isPlatformId(input.postId)) throw new Error(`"${input.postId.slice(0, 80)}" is not the id of a break.rocks post: give the id breakrocks answered, or record the status failed if nothing went out`);
  const read = deps.read ?? reader(launch);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let unconfirmed = 'this launch has no agent block: the kit does not know which breakrocks CLI to ask';
  if (read) {
    try {
      let state = await read(input.postId);
      for (let i = 1; state === 'missing' && i < READS; i++) { await sleep(2_000); state = await read(input.postId); }
      if (state === 'missing') throw new MissingPost(input.postId);
      return { ...recordPublication(launch, { ...input, confirmed: true }), confirmed: true };
    } catch (e) {
      if (e instanceof MissingPost) throw e;
      unconfirmed = (e as Error).message;
    }
  }
  return { ...recordPublication(launch, { ...input, confirmed: false }), confirmed: false, reason: `The post could not be read back: ${unconfirmed}` };
}

class MissingPost extends Error {
  constructor(id: string) { super(`break.rocks has no post ${id}: nothing was recorded. Read the answer of the breakrocks tool again: record the id it gave, or the status failed if it refused`); }
}
