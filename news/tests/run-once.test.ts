// `breakrocks-news run <launch> --once` as a scheduler runs it: the kit compiled, its real entry, its MCP server and its
// store; a fake breakrocks CLI, a fake AI (an MCP client that does what it is told) and a feed served on this machine.
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kitDir } from '../src/config.js';

const POST = '0193e2a47b7c7d31a5f04c1d2e3b4a59_k7f3';
const root = mkdtempSync(join(tmpdir(), 'news-e2e-'));
const kit = join(root, 'kit');
let feed: Server;

// doctor and posts show, the two commands the kit runs itself: break.rocks has the post it is asked for.
const FAKE_CLI = `const [cmd] = process.argv.slice(2);
if (cmd === 'doctor') console.log(JSON.stringify({ ok: true, version: process.env.FAKE_VERSION, checks: [{ name: 'api', status: 'ok', detail: '' }] }));
else if (cmd === 'posts') console.log(JSON.stringify({ post: { id: '${POST}' } }));
else process.exit(2);
`;

const FAKE_AI = `import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const [mcpConfig, launch] = process.argv.slice(2);
const { command, args, env } = JSON.parse(readFileSync(mcpConfig, 'utf8')).mcpServers['breakrocks-news'];
const client = new Client({ name: 'fake-ai', version: '1' });
await client.connect(new StdioClientTransport({ command, args, env }));
const call = async (name, input) => {
  const r = await client.callTool({ name, arguments: { launch, ...input } });
  console.log(name, r.content[0].text);
  return JSON.parse(r.content[0].text);
};
const { events } = await call('pending_events', { limit: 5 });
for (const e of events) {
  const record = (status, postId, text) => call('record_publication', { eventId: e.id, postId, summaryVersion: 1, text, status });
  // A crash comes before anything is sent; the others ask the id of their request first.
  if (!['crash', 'silent'].includes(process.env.FAKE_AI)) await call('request_id', { eventId: e.id, summaryVersion: e.nextSummaryVersion, act: 'post', universe: e.universes[0], text: 'The text' });
  if (process.env.FAKE_AI === 'publish') await record('published', '${POST}', 'The text');
  if (process.env.FAKE_AI === 'refused') await record('failed', '', 'RATE_LIMITED: try later');
}
await client.close();
if (process.env.FAKE_AI === 'crash') process.exit(7);
`;

beforeAll(async () => {
  mkdirSync(kit);
  execFileSync(process.execPath, [join(kitDir(), 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(kitDir(), 'tsconfig.build.json'), '--outDir', join(kit, 'dist')], { stdio: 'pipe' });
  for (const f of ['PROMPT.md', 'package.json']) copyFileSync(join(kitDir(), f), join(kit, f));
  symlinkSync(join(kitDir(), 'node_modules'), join(kit, 'node_modules'));
  writeFileSync(join(kit, 'fake-cli.mjs'), FAKE_CLI);
  writeFileSync(join(kit, 'fake-ai.mjs'), FAKE_AI);
  feed = createServer((_, res) => res.end(`<rss version="2.0"><channel><item><title>A critical flaw in a router</title><link>https://example.org/router</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`));
  await new Promise<void>((r) => feed.listen(0, '127.0.0.1', r));
}, 60_000);
afterAll(() => { feed?.close(); rmSync(root, { recursive: true, force: true }); });

/** One run of a new launch: its exit status, what it printed, its journal. */
async function runOnce(ai: string, version = '99.0.0') {
  const home = mkdtempSync(join(root, 'home-')), dir = join(home, 'launches', 'e2e');
  mkdirSync(dir, { recursive: true });
  const node = JSON.stringify(process.execPath);
  // JSON is YAML.
  writeFileSync(join(dir, 'config.yaml'), JSON.stringify({
    languages: ['en'], themes: ['tech'], universes: { default: ['%news'] },
    agent: { mode: 'live', runner: { kind: 'custom', template: `${node} ${JSON.stringify(join(kit, 'fake-ai.mjs'))} {mcpConfig} {launch}`, timeoutMinutes: 1 }, identity: { agent: 'herald', env: 'dev' }, breakrocks: `${node} ${JSON.stringify(join(kit, 'fake-cli.mjs'))}` },
  }));
  writeFileSync(join(dir, 'sources.yaml'), JSON.stringify({ sources: [{ id: 'local', url: `http://127.0.0.1:${(feed.address() as AddressInfo).port}/feed`, name: 'Local', country: 'US', language: 'en', category: 'tech', rights: 'links only' }] }));
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { 'breakrocks-news': { command: process.execPath, args: [join(kit, 'dist', 'index.js')], env: { BREAKROCKS_NEWS_HOME: home } } } }));
  const { code, out } = await new Promise<{ code: number; out: string }>((resolve) => {
    execFile(process.execPath, [join(kit, 'dist', 'index.js'), 'run', 'e2e', '--once'], { env: { ...process.env, BREAKROCKS_NEWS_HOME: home, FAKE_AI: ai, FAKE_VERSION: version } }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code ?? -1) : 0, out: stdout + stderr });
    });
  });
  const journal = () => JSON.parse(readFileSync(join(dir, 'data', 'runs.jsonl'), 'utf8').trim());
  return { code, out, journal };
}

describe('breakrocks-news run --once, end to end', () => {
  it('ends with 0 when the post is recorded and break.rocks shows it', async () => {
    const r = await runOnce('publish');
    expect(r.out).toContain('1 published');
    expect(r.journal()).toMatchObject({ errors: [], runner: { code: 0, recorded: { published: 1 } } });
    expect(r.code).toBe(0);
  }, 30_000);

  it.each([
    ['refused', /not published: ev_\S+: RATE_LIMITED/],
    ['silent', /handed out and never recorded, published or not: ev_/],
    ['offline', /no known end, sent again by a later run under the same request id: ev_\S+ \(post\)/],
    ['crash', /runner exited with 7/],
  ])('ends with 1, its reason told, when the AI is %s', async (ai, told) => {
    const r = await runOnce(ai);
    expect(r.out).toMatch(told);
    expect(r.code).toBe(1);
  }, 30_000);

  it('does not start with a breakrocks CLI it does not run with', async () => {
    const r = await runOnce('publish', '0.59.0');
    expect(r.out).toMatch(/^Error: the breakrocks CLI is 0\.59\.0, this kit needs a version later than 0\.68\.0/m);
    expect(r.code).toBe(1);
    expect(r.journal).toThrow(/ENOENT/);
  }, 30_000);
});
