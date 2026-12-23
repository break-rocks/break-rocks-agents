// What record_publication accepts: an id of break.rocks, and a post the platform really has. The AI says what it
// published; the kit reads the post back with the breakrocks CLI, so that an event is never taken for published on the
// word of the AI alone (a refusal it did not read, an id it made up).
import { showPost, type PostState } from './cli.js';
import { runnerEnv } from './loop.js';
import { REFUSALS, SETTLING } from './request-id.js';
import { recordPublication, requestOf } from './service.js';
import type { Launch, PublicationStatus } from './types.js';

/** An id of break.rocks is opaque: this only tells one from a sentence, a code, an address or a JSON text. The post is read back anyway. */
export const isPlatformId = (id: string) => /^(?=.*\d)[A-Za-z0-9_-]{16,80}$/.test(id) && !id.endsWith('\n');

export interface RecordInput { eventId: string; postId: string; summaryVersion: number; text: string; status: Exclude<PublicationStatus, 'drafted'>; requestId?: string; code?: string }
export interface RecordDeps { read?: (postId: string) => Promise<PostState>; sleep?: (ms: number) => Promise<void> }

/** The code of a refusal: given as such, else the one the text starts with. */
const codeOf = (input: Pick<RecordInput, 'code' | 'text'>) => input.code?.trim() || /^[A-Z][A-Z0-9_]+\b/.exec(input.text)?.[0];

/**
 * A failure is recorded only when nothing went out for sure: its event comes back as new. The code must be a refusal this kit
 * knows, and hold for every try of the request: after a try without an answer, the refusal of a later one says nothing of it.
 */
function recordFailure(launch: Launch, input: RecordInput) {
  const code = codeOf(input);
  const again = 'Nothing was recorded: ask request_id again and send the same request with the id and the text it gives; without an answer still, leave the event as it is, it comes back at a later run';
  if (!code || !REFUSALS.has(code)) throw new Error(`${code ?? 'This text'} is not a refusal this kit knows, the post may be out. ${again}`);
  const request = requestOf(launch, input);
  if (request && request.tries > 1 && !SETTLING.has(code)) throw new Error(`${code} refused this try, but an earlier one of the same request had no answer and may be out. ${again}`);
  return recordPublication(launch, { eventId: input.eventId, postId: input.postId, summaryVersion: input.summaryVersion, status: 'failed', text: input.text.startsWith(code) ? input.text : `${code}: ${input.text}`, ...(request ? { requestId: request.requestId } : {}) });
}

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
  if (input.status === 'failed') return recordFailure(launch, input);
  if (!isPlatformId(input.postId)) throw new Error(`"${input.postId.slice(0, 80)}" is not the id of a break.rocks post: give the id breakrocks answered, or record the status failed if nothing went out`);
  const request = requestOf(launch, input);
  const record = { eventId: input.eventId, postId: input.postId, summaryVersion: input.summaryVersion, text: input.text, status: input.status, ...(request ? { requestId: request.requestId } : {}) };
  const read = deps.read ?? reader(launch);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let unconfirmed = 'this launch has no agent block: the kit does not know which breakrocks CLI to ask';
  if (read) {
    try {
      let state = await read(input.postId);
      for (let i = 1; state === 'missing' && i < READS; i++) { await sleep(2_000); state = await read(input.postId); }
      if (state === 'missing') throw new MissingPost(input.postId);
      return { ...recordPublication(launch, { ...record, confirmed: true }), confirmed: true };
    } catch (e) {
      if (e instanceof MissingPost) throw e;
      unconfirmed = (e as Error).message;
    }
  }
  return { ...recordPublication(launch, { ...record, confirmed: false }), confirmed: false, reason: `The post could not be read back: ${unconfirmed}` };
}

class MissingPost extends Error {
  constructor(id: string) { super(`break.rocks has no post ${id}: nothing was recorded. Read the answer of the breakrocks tool again: record the id it gave, or the status failed if it refused`); }
}
