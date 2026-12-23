// The publishing journey: what the kit takes for published, and what a run tells of it.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { showPost } from '../src/cli.js';
import { launchStatus, runCycle, runLoop, summary } from '../src/loop.js';
import { isPlatformId, recordChecked } from '../src/publication.js';
import { eventDetail, ingest, openStore, pendingForAi, purgeLaunch, recordPublication, saveDraft } from '../src/service.js';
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
  it('codes of 2 and of 4 characters, before or after, and the older UUIDs', () => {
    for (const id of [`${HEX}_eu`, `${HEX}_k7f3`, `us_${HEX}`, `zxw9_${HEX}`, '01a166cb-bfff-7237-81a6-fb564222fe97', 'eu-01a166cb-bfff-7237-81a6-fb564222fe97']) expect(isPlatformId(id), id).toBe(true);
  });
  it('a text that is no id is told from one', () => {
    for (const id of ['', 'TBD', 'post-1', 'the post was published', `${HEX}_k7f`, `https://break.rocks/p/${HEX}_eu`, `{"id":"${HEX}_eu"}`, `${POST}\n`]) expect(isPlatformId(id), id).toBe(false);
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

  it('a post whose end is not known is no failure: refused, so that its event never goes out twice as new', async () => {
    for (const text of ['NETWORK_ERROR: no answer from the platform', 'CONFLICT {"requestInProgress":true}', 'refused: CONFLICT, errorInfo.requestInProgress']) {
      const { launch, ids } = await withEvents(1);
      await expect(recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', text })), text).rejects.toThrow(/is not a refusal: .*needs_review/);
      expect(eventDetail(launch, ids[0]!).publications).toEqual([]);
    }
    const { launch, ids } = await withEvents(1);
    await recordChecked(launch, input(ids[0]!, { postId: '', status: 'failed', text: 'CONFLICT: the universe changed meanwhile' }));
    expect(eventDetail(launch, ids[0]!).publications).toMatchObject([{ status: 'failed' }]);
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

describe('what a run tells', () => {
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
