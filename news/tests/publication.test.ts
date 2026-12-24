// The publishing journey: what the kit takes for published, and what a run tells of it.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { showPost } from '../src/cli.js';
import { launchStatus, runCycle, runLoop, summary } from '../src/loop.js';
import { isPlatformId, recordChecked } from '../src/publication.js';
import { uuidv7 } from '../src/request-id.js';
import { eventDetail, ingest, markEvent, openStore, pendingEvents, pendingForAi, purgeLaunch, recordPublication, reopenEvent, requestFor, saveDraft } from '../src/service.js';
import type { AgentSettings, Launch } from '../src/types.js';
import { art, tmpLaunch } from './helpers.js';

const HEX = '0193e2a47b7c7d31a5f04c1d2e3b4a59';
const POST = `${HEX}_k7f3`;
const agent = (over: Partial<AgentSettings> = {}): AgentSettings => ({
  mode: 'live', every: '1h', scope: { kind: 'world', values: [] }, limits: { perHour: 5, perDay: 20, batch: 5 },
  runner: { kind: 'custom', template: 'ai {prompt}', timeoutMinutes: 1 }, identity: { agent: 'herald', env: 'dev' }, breakrocks: 'breakrocks', ...over,
});

async function withEvents(n: number, over: Partial<AgentSettings> = {}): Promise<{ launch: Launch; ids: string[] }> {
  const titles = ['Une faille critique dans un routeur', 'Apple sort un casque', 'La banque centrale garde ses taux'];
  const launch = tmpLaunch({ agent: agent(over) });
  writeFileSync(join(launch.dir, '.mcp.json'), JSON.stringify({ mcpServers: {} }));
  const store = openStore(launch);
  try {
    await ingest(store, launch, titles.slice(0, n).map((t, i) => art(t, `https://a.fr/${i}`)));
    return { launch, ids: store.allEvents().map((e) => e.id) };
  } finally { store.close(); }
}
const collectFn = (async () => ({ sources: { fetched: 1, notModified: 0, notDue: 0, errors: [] }, articles: { added: 0 }, events: { created: 0 } })) as never;
const ran = { code: 0, signal: null, durationMs: 5, timedOut: false };
const input = (eventId: string, over: object = {}) => ({ eventId, postId: POST, summaryVersion: 1, text: 'The text', status: 'published' as const, ...over });

describe('the ids of break.rocks', () => {
  it('any single plain token, whatever its shape: an id is opaque', () => {
    for (const id of [`${HEX}_eu`, `${HEX}_k7f3`, `us_${HEX}`, `zxw9_${HEX}`, '01a166cb-bfff-7237-81a6-fb564222fe97', 'eu-01a166cb-bfff-7237-81a6-fb564222fe97', 'p_9XkQ2mVt7LrB4sNw']) expect(isPlatformId(id), id).toBe(true);
  });
  it('a text that is no id is told from one', () => {
    for (const id of ['', 'TBD', 'post-1', 'the post was published', 'UNIVERSE_AGENTS_FORBIDDEN', `https://break.rocks/p/${HEX}_eu`, `{"id":"${HEX}_eu"}`, `${POST}\n`]) expect(isPlatformId(id), id).toBe(false);
  });
});

describe('record_publication', () => {
  it('records the post break.rocks shows, confirmed', async () => {
    const { launch, ids } = await withEvents(1);
    expect(await recordChecked(launch, input(ids[0]!), { read: async () => 'found' })).toMatchObject({ confirmed: true, event: { status: 'published' } });
    expect(eventDetail(launch, ids[0]!).publications).toMatchObject([{ postId: POST, confirmed: true }]);
  });

  it('a post break.rocks does not have is refused, and its event is not published', async () => {
    const { launch, ids } = await withEvents(1);
    let reads = 0;
    await expect(recordChecked(launch, input(ids[0]!), { read: async () => { reads++; return 'missing'; }, sleep: async () => undefined })).rejects.toThrow(/has no post .*nothing was recorded/);
    expect(reads).toBe(3);
    expect(eventDetail(launch, ids[0]!)).toMatchObject({ event: { status: 'open' }, publications: [] });
  });

  it('a post that shows a moment later is recorded', async () => {
    const { launch, ids } = await withEvents(1);
    const states = ['missing', 'found'] as const;
    let i = 0;
    expect(await recordChecked(launch, input(ids[0]!), { read: async () => states[i++]!, sleep: async () => undefined })).toMatchObject({ confirmed: true });
  });

  it('what is no id is refused before anything is asked', async () => {
    const { launch, ids } = await withEvents(1);
    await expect(recordChecked(launch, input(ids[0]!, { postId: 'RATE_LIMITED: try later' }), { read: async () => { throw new Error('asked'); } })).rejects.toThrow(/is not the id of a break.rocks post/);
    expect(eventDetail(launch, ids[0]!).publications).toEqual([]);
  });

  it('the platform out of reach: recorded, so that it never goes out twice, and told not confirmed', async () => {
    const { launch, ids } = await withEvents(1);
    expect(await recordChecked(launch, input(ids[0]!), { read: async () => { throw new Error('NETWORK_ERROR: no answer'); } })).toMatchObject({ confirmed: false, reason: expect.stringContaining('NETWORK_ERROR') });
    expect(eventDetail(launch, ids[0]!)).toMatchObject({ event: { status: 'published' }, publications: [{ confirmed: false }] });
  });

  it('a failure needs no id and publishes nothing', async () => {
    const { launch, ids } = await withEvents(1);
    await recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', text: 'UNIVERSE_AGENTS_FORBIDDEN' }));
    expect(eventDetail(launch, ids[0]!)).toMatchObject({ event: { status: 'open' }, publications: [{ status: 'failed' }] });
  });

  it('an error that leaves the end unknown is no failure: refused, so that its event never comes back as new', async () => {
    for (const text of [
      'NETWORK_ERROR: no answer from the platform', 'SERVER_ERROR: the server answered 504', 'INTERNAL', 'TIMEOUT', 'dynamodb: unavailable', 'TOO_MANY_REQUESTS', 'A_CODE_OF_LATER',
      'CONFLICT: Not confirmed yet: the platform is still working on this request', 'CONFLICT {"requestInProgress":true}', 'No answer from the platform: fetch failed', 'it was refused, UNIVERSE_AGENTS_FORBIDDEN I think',
    ]) {
      const { launch, ids } = await withEvents(1);
      await expect(recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', text })), text).rejects.toThrow(/is not a refusal this kit knows, the post may be out.*request_id/);
      expect(eventDetail(launch, ids[0]!).publications).toEqual([]);
    }
    const { launch, ids } = await withEvents(1);
    await expect(recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', code: 'SERVER_ERROR', text: 'USAGE_LIMIT' }))).rejects.toThrow(/^SERVER_ERROR is not/);
    await recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', code: 'USAGE_LIMIT', text: 'the limit of the hour' }));
    expect(eventDetail(launch, ids[0]!).publications).toMatchObject([{ status: 'failed', text: 'USAGE_LIMIT: the limit of the hour' }]);
  });

  it('reads the post with the CLI, as the agent of the launch: found, missing, or an error that is neither', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cli-'));
    const cli = join(dir, 'breakrocks');
    const answers = (json: string, exit = 0) => {
      writeFileSync(cli, `#!/bin/sh\necho "$@" > '${dir}/args'\ncat <<'JSON'\n${json}\nJSON\nexit ${exit}\n`);
      chmodSync(cli, 0o755);
      return showPost(cli, POST, { agent: 'herald', environment: 'dev' });
    };
    expect(await answers(`{"post":{"id":"${POST}"}}`)).toBe('found');
    expect(await answers('{"post":null}')).toBe('missing');
    expect(await answers('{"error":{"code":"POST_NOT_FOUND","message":"x"}}', 1)).toBe('missing');
    await expect(answers('{"error":{"code":"NETWORK_ERROR","message":"no answer"}}', 3)).rejects.toThrow('NETWORK_ERROR: no answer');
    await expect(answers('{}')).rejects.toThrow(/answered no post/);
    expect((await import('node:fs')).readFileSync(join(dir, 'args'), 'utf8').trim()).toBe(`posts show ${POST} --json --agent herald --env dev`);
  });
});

describe('a request sent again', () => {
  const T0 = Date.parse('2026-12-23T10:00:00Z');
  const at = (minutes: number) => new Date(T0 + minutes * 60_000);
  const post = (eventId: string, over: object = {}) => ({ eventId, summaryVersion: 1, act: 'post' as const, universe: '%news', text: 'The text', source: ['https://a.fr/0=A'], ...over });
  const ask = (launch: Launch, i: Parameters<typeof requestFor>[1], minutes = 0) => requestFor(launch, i, { now: () => at(minutes), sleep: async () => undefined });
  const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('an id is a UUIDv7 dated now', () => {
    const id = uuidv7(T0);
    expect(id).toMatch(UUID7);
    expect(parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toBe(T0);
    expect(uuidv7(T0)).not.toBe(id);
  });

  it('keeps its id and what was sent, in the run and in a later one, until its end is known', async () => {
    const { launch, ids } = await withEvents(1);
    const first = await ask(launch, post(ids[0]!));
    expect(first).toMatchObject({ act: 'post', universe: '%news', text: 'The text', source: ['https://a.fr/0=A'], again: false });
    // Another text, another universe: the first try may have made the post, which is one.
    expect(await ask(launch, post(ids[0]!, { text: 'Better', universe: '%tech' }), 200)).toEqual({ ...first, again: true });
    await recordChecked(launch, input(ids[0]!, { requestId: first.requestId }), { read: async () => 'found' });
    const reposts = [await ask(launch, { eventId: ids[0]!, summaryVersion: 1, act: 'repost', universe: '%a' }), await ask(launch, { eventId: ids[0]!, summaryVersion: 1, act: 'repost', universe: '%b' })];
    expect(new Set([first, ...reposts].map((r) => r.requestId)).size).toBe(3);
    // Two of them open: which one is recorded has to be said.
    await expect(recordChecked(launch, input(ids[0]!, { status: 'reposted' }), { read: async () => 'found' })).rejects.toThrow(/Several requests.*requestId/);
    await recordChecked(launch, input(ids[0]!, { status: 'reposted', requestId: reposts[0]!.requestId }), { read: async () => 'found' });
    expect(pendingEvents(launch)).toMatchObject([{ kind: 'retry', requests: [{ act: 'repost', universe: '%b', summaryVersion: 1 }] }]);
  });

  it('a refusal after a try without an answer says nothing of that try; after a first try, it ends the request', async () => {
    const { launch, ids } = await withEvents(1);
    const refused = input(ids[0]!, { postId: '', status: 'failed', code: 'USAGE_LIMIT', text: 'later' });
    const { requestId } = await ask(launch, post(ids[0]!));
    await ask(launch, post(ids[0]!));
    await expect(recordChecked(launch, refused)).rejects.toThrow(/an earlier one of the same request had no answer/);
    expect((await ask(launch, post(ids[0]!))).requestId).toBe(requestId);
    const other = await withEvents(1);
    await ask(other.launch, post(other.ids[0]!));
    await recordChecked(other.launch, refused);
    expect(pendingEvents(other.launch)).toMatchObject([{ kind: 'new' }]);
  });

  it('a new id only for one break.rocks does not know, a minute at least after the last try', async () => {
    const { launch, ids } = await withEvents(1);
    await expect(ask(launch, post(ids[0]!, { clockSkew: true }))).rejects.toThrow(/No request without a known end/);
    const { requestId } = await ask(launch, post(ids[0]!));
    await expect(ask(launch, post(ids[0]!, { clockSkew: true }), 0.5)).rejects.toThrow(/may still be running: ask again in 30 s/);
    const fresh = await ask(launch, { eventId: ids[0]!, summaryVersion: 1, act: 'post', clockSkew: true }, 1);
    expect(fresh).toMatchObject({ text: 'The text', universe: '%news', again: false });
    expect(fresh.requestId).not.toBe(requestId);
    expect((await ask(launch, post(ids[0]!), 2)).requestId).toBe(fresh.requestId);
  });

  it('an event whose post may be out comes back as a request to send again, never as new', async () => {
    const { launch, ids } = await withEvents(1);
    expect(pendingForAi(launch, 5, at(0)).events).toMatchObject([{ kind: 'new' }]);
    await ask(launch, post(ids[0]!));
    expect(() => markEvent(launch, ids[0]!, 'skipped')).toThrow(/may be out/);
    expect(() => markEvent(launch, ids[0]!, 'given_back')).toThrow(/may be out/);
    expect(pendingForAi(launch, 5, at(60)).events).toEqual([]);
    expect(pendingForAi(launch, 5, at(180)).events).toMatchObject([{ kind: 'retry', nextSummaryVersion: 1, requests: [{ act: 'post', universe: '%news', text: 'The text' }] }]);
    // Handed out again, it is held again.
    expect(pendingForAi(launch, 5, at(210)).events).toEqual([]);
    // A day without an end: a human decides, and says when nothing is out.
    expect(pendingForAi(launch, 5, at(25 * 60))).toMatchObject({ events: [], withheld: { needsReview: [ids[0]] } });
    await expect(ask(launch, post(ids[0]!))).rejects.toThrow(/needs_review/);
    expect(reopenEvent(launch, ids[0]!).status).toBe('open');
    expect(pendingForAi(launch, 5, at(25 * 60)).events).toMatchObject([{ kind: 'new' }]);
  });

  it('an event handed out, never recorded, without a request id: left to a human, never new again; given back, or in a dry run, it comes back', async () => {
    const { launch, ids } = await withEvents(1);
    pendingForAi(launch, 5, at(0));
    expect(pendingForAi(launch, 5, at(180))).toMatchObject({ events: [], withheld: { needsReview: ids } });
    expect(() => reopenEvent(launch, 'ev_unknown')).toThrow(/Unknown event/);
    const back = await withEvents(1);
    pendingForAi(back.launch, 5, at(0));
    markEvent(back.launch, back.ids[0]!, 'given_back');
    expect(pendingForAi(back.launch, 5, at(1)).events).toMatchObject([{ kind: 'new' }]);
    const dry = await withEvents(1, { mode: 'dry_run' });
    pendingForAi(dry.launch, 5, at(0));
    expect(pendingForAi(dry.launch, 5, at(180)).events).toMatchObject([{ kind: 'new' }]);
    await expect(ask(dry.launch, post(dry.ids[0]!))).rejects.toThrow(/Dry run/);
    // Gone live: what a dry run was handed is out nowhere.
    dry.launch.config.agent!.mode = 'live';
    expect(pendingForAi(dry.launch, 5, at(360)).events).toMatchObject([{ kind: 'new' }]);
  });

  it('merged into another event, it is neither new nor forgotten', async () => {
    const { launch, ids } = await withEvents(2);
    await ask(launch, post(ids[0]!));
    pendingForAi(launch, 5, at(0));
    const store = openStore(launch);
    try { store.mergeEvents(ids[1]!, ids[0]!, at(1).toISOString()); } finally { store.close(); }
    expect(pendingForAi(launch, 5, at(1)).events).toEqual([]);
    expect(pendingForAi(launch, 5, at(180)).events).toMatchObject([{ id: ids[1], kind: 'retry' }]);
  });

  it('a store of a former version: what was recorded stays recorded', async () => {
    const { launch, ids } = await withEvents(2);
    const store = openStore(launch);
    store.db.exec('DROP TABLE handouts; CREATE TABLE handouts (key TEXT PRIMARY KEY, event_id TEXT NOT NULL, at TEXT NOT NULL)');
    recordPublicationOld(store, ids[0]!);
    for (const id of ids) store.db.prepare('INSERT INTO handouts VALUES (?,?,?)').run(`${id}:v1`, id, at(0).toISOString());
    store.close();
    const again = openStore(launch);
    try { expect(again.unrecordedHandouts().map((h) => h.eventId)).toEqual([ids[1]]); } finally { again.close(); }
  });
  const recordPublicationOld = (store: ReturnType<typeof openStore>, id: string) =>
    store.db.prepare("INSERT INTO publications (event_id, post_id, summary_version, text, status, verification, sources, recorded_at) VALUES (?, 'p', 1, 't', 'published', 'to_confirm', '[]', 'x')").run(id);
});

describe('what a run tells', () => {
  it('stories dropped by an outage are an error of the run, then sent again by a later one under the same id', async () => {
    const { launch, ids } = await withEvents(3);
    let clock = new Date('2026-12-23T10:00:00Z');
    const now = () => clock;
    const sent: string[] = [];
    const first = await runCycle(launch, { collectFn, now, run: async () => {
      for (const e of pendingForAi(launch, 3, clock).events) sent.push((await requestFor(launch, { eventId: e.id, summaryVersion: 1, act: 'post', universe: '%news', text: 'T' }, { now })).requestId);
      return ran;
    } });
    expect(first.errors).toEqual([expect.stringMatching(/^no known end, sent again by a later run under the same request id: ev_.* \(post\), ev_.*, ev_/)]);
    clock = new Date('2026-12-23T13:00:00Z');
    const second = await runCycle(launch, { collectFn, now, run: async () => {
      const again = [];
      for (const e of pendingForAi(launch, 3, clock).events) {
        expect(e.kind).toBe('retry');
        const { requestId } = await requestFor(launch, { eventId: e.id, summaryVersion: 1, act: 'post' }, { now });
        again.push(requestId);
        await recordChecked(launch, input(e.id, { requestId }), { read: async () => 'found' });
      }
      expect(new Set(again)).toEqual(new Set(sent));
      return ran;
    } });
    expect(second).toMatchObject({ errors: [], runner: { recorded: { published: 3 } } });
    expect(ids).toHaveLength(3);
  });

  it('an event never recorded is an error of each run that is handed it or leaves it to a human', async () => {
    const { launch, ids } = await withEvents(1);
    let clock = new Date('2026-12-23T10:00:00Z');
    let runs = 0;
    const cycle = () => runCycle(launch, { collectFn, now: () => clock, run: async () => { runs++; pendingForAi(launch, 1, clock); return ran; } });
    expect((await cycle()).errors).toEqual([expect.stringMatching(/^handed out and never recorded/)]);
    clock = new Date('2026-12-23T11:00:00Z');
    expect(await cycle()).toMatchObject({ errors: [] });
    expect(runs).toBe(1); // held: no AI is called for nothing
    clock = new Date('2026-12-23T13:00:00Z');
    expect((await cycle()).errors).toEqual([expect.stringMatching(new RegExp(`^may be out or not, left to a human .*${ids[0]}$`))]);
    expect(runs).toBe(1);
    expect(launchStatus(launch).events).toEqual({ needs_review: 1 });
  });

  it('a request without a known end left to a human by the AI is an error too; a doubt on the story is not', async () => {
    const { launch, ids } = await withEvents(2);
    const entry = await runCycle(launch, { collectFn, run: async () => {
      pendingForAi(launch, 2);
      await requestFor(launch, { eventId: ids[0]!, summaryVersion: 1, act: 'post', text: 'T' });
      for (const id of ids) markEvent(launch, id, 'needs_review');
      return ran;
    } });
    expect(entry.errors).toEqual([expect.stringMatching(new RegExp(`^may be out or not, left to a human [^:]*: ${ids[0]}$`))]);
  });

  it('counts what was recorded, never what was handed out, and names what is not known', async () => {
    const { launch, ids } = await withEvents(3);
    const entry = await runCycle(launch, { collectFn, run: async () => {
      const events = pendingForAi(launch, 3).events.map((e) => e.id);
      expect(events).toHaveLength(3);
      recordPublication(launch, input(events[0]!, { confirmed: false }));
      recordPublication(launch, input(events[1]!, { status: 'failed', text: 'refused: RATE_LIMITED' }));
      return ran;
    } });
    expect(entry.runner).toMatchObject({ counted: 3, recorded: { published: 1, failed: 1 } });
    expect(summary(entry)).toContain('1 published, 1 failed');
    expect(summary(entry)).not.toMatch(/3 posts/);
    expect(entry.errors).toEqual([
      expect.stringMatching(/^not published: .*refused: RATE_LIMITED/), `recorded but not read back on break.rocks: ${POST}`, expect.stringMatching(/^handed out and never recorded, published or not: ev_/),
    ]);
    expect(ids).toContain(entry.errors[2]!.split(': ')[1]);
  });

  it('an AI that ends well without recording anything is not a run without a problem; drafts are', async () => {
    const { launch } = await withEvents(1);
    const silent = await runLoop(launch, { once: true, out: () => undefined, deps: { collectFn, run: async () => { pendingForAi(launch, 1); return ran; } } });
    expect(silent?.errors).toHaveLength(1);
    expect(summary(silent!)).toContain('nothing recorded');
    const dry = await withEvents(1, { mode: 'dry_run' });
    const drafted = await runLoop(dry.launch, { once: true, out: () => undefined, deps: { collectFn, run: async () => {
      const [e] = pendingForAi(dry.launch, 1).events;
      saveDraft(dry.launch, { eventId: e!.id, kind: 'new', text: 'Draft', universes: ['%news'] });
      return ran;
    } } });
    expect(drafted).toMatchObject({ errors: [], runner: { recorded: { drafted: 1 } } });
    expect(summary(drafted!)).toContain('1 drafts');
  });

  it('an embedder out of reach is told in the errors of the collect', async () => {
    const { launch } = await withEvents(0);
    const broken = (async () => ({ sources: { fetched: 1, notModified: 0, notDue: 0, errors: [] }, articles: { added: 0 }, events: { created: 0 }, embedding: { error: 'connect ECONNREFUSED' } })) as never;
    expect((await runCycle(launch, { collectFn: broken })).collect?.errors).toEqual([{ id: 'embedding', error: 'connect ECONNREFUSED (grouped lexically)' }]);
  });

  it('one unreadable line of the journal hides neither the others nor itself', async () => {
    const { launch } = await withEvents(0);
    expect(launchStatus(launch)).toMatchObject({ runs: 0, recentErrors: [] });
    await runCycle(launch, { collectFn });
    const file = join(launch.dir, 'data', 'runs.jsonl');
    writeFileSync(file, '{"at":"2026-', { flag: 'a' });
    expect(launchStatus(launch)).toMatchObject({ runs: 1, lastRun: { launch: 'test' }, recentErrors: [`1 unreadable line(s) in ${file}`] });
  });

  it('a journal that cannot be purged is an error, never "no logs"', async () => {
    const { launch } = await withEvents(0);
    const { mkdirSync, rmSync } = await import('node:fs');
    const file = join(launch.dir, 'data', 'runs.jsonl');
    rmSync(file, { force: true });
    const store = openStore(launch);
    try {
      expect(purgeLaunch(launch, store)).toMatchObject({ logs: 0 });
      mkdirSync(file);
      expect(() => purgeLaunch(launch, store)).toThrow(/EISDIR/);
    } finally { store.close(); }
  });
});
