import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { kitDir } from '../src/config.js';
import { REFUSALS, STOP_CODES, UNIVERSE_CODES } from '../src/request-id.js';
import { allowedTools, buildPrompt, PUBLISH_TOOLS } from '../src/runner.js';
import { tmpLaunch } from './helpers.js';

const prompt = readFileSync(join(kitDir(), 'PROMPT.md'), 'utf8');

// The tools the MCP server of the breakrocks CLI lists (`breakrocks schema all --json`, mcpTool and input), among
// those this kit names: a name the server does not list is a tool the AI does not have. A post is addressed by `id`,
// never by `postId`, or the tool refuses the call with INVALID_INPUT.
const TOOLS: Record<string, string[]> = {
  breakrocks_posts_create: ['requestId', 'text', 'source', 'in', 'image', 'video'],
  breakrocks_posts_edit: ['requestId', 'id', 'text', 'source'],
  breakrocks_posts_reply: ['requestId', 'id', 'text', 'source', 'image', 'video'],
  breakrocks_posts_repost: ['requestId', 'id', 'universe'],
  breakrocks_posts_show: ['id'],
  breakrocks_universes_show: ['universe'],
  breakrocks_universes_private_conditions: ['universe'],
  breakrocks_whoami: [],
  breakrocks_me_capabilities: ['universe'],
};
const NAMED = /\bbreakrocks_[a-z_]+/g;

describe('the breakrocks MCP tools this kit names', () => {
  it('are all listed by the CLI: in PROMPT.md, README.md, agent.yaml and the read-only tools of a dry run', () => {
    // The former names are told once, as such, in the platform rules.
    const current = prompt.replace(/\(`breakrocks_post`.*are former ones\)/s, '');
    for (const [where, text] of Object.entries({
      'PROMPT.md': current, 'README.md': readFileSync(join(kitDir(), 'README.md'), 'utf8'), 'agent.yaml': readFileSync(join(kitDir(), 'agent.yaml'), 'utf8'),
      'the dry run': allowedTools('dry_run').replaceAll('mcp__breakrocks__', ''), 'a live run': allowedTools('live').replaceAll('mcp__breakrocks__', ''), 'the run context': buildPrompt({ ...tmpLaunch(), config: { ...tmpLaunch().config, agent: { mode: 'dry_run' } as never } }, 1, ''),
    })) {
      const names = [...new Set(text.match(NAMED) ?? [])];
      expect(names.length, where).toBeGreaterThan(0);
      expect(names.filter((n) => !(n in TOOLS)), where).toEqual([]);
    }
  });

  it('are called with the inputs they have', () => {
    const calls = [...prompt.matchAll(/(breakrocks_\w+)\(\{([^}]*)\}\)/g)];
    expect(new Set(calls.map((c) => c[1]))).toEqual(new Set(PUBLISH_TOOLS));
    for (const [call, tool, inputs] of calls) {
      const given = inputs!.split(',').map((i) => i.split(':')[0]!.trim());
      expect(given.filter((i) => !TOOLS[tool!]!.includes(i)), call).toEqual([]);
      expect(given, call).toContain('requestId');
      if (TOOLS[tool!]!.includes('id')) expect(given, call).toContain('id');
    }
  });

  it('gives the sources beside the text, and never writes them in it', () => {
    expect(prompt).toContain('breakrocks_posts_create({ requestId, text, source, in: "<main universe>" })');
    expect(prompt).not.toMatch(/Sources ?:/);
  });

  it('sends the same request again after an error that leaves the end unknown, and never takes one for a refusal', () => {
    const flat = prompt.replace(/\s+/g, ' ');
    expect(flat).toContain('**Any other error leaves the end unknown**, the post may be out: no answer (`NETWORK_ERROR`), a server error (`SERVER_ERROR`, `INTERNAL`, a time-out, the name of a dependency), `CONFLICT`, a code that is not in Refusals.');
    expect(flat).toContain('send the same request, up to twice more; never without its id, never with another, never as `failed`');
    expect(flat).not.toMatch(/never send the post again/);
    expect(prompt).toMatch(/Keep every id as it was answered, whole/);
  });

  it('names the refusals the kit accepts, all of them and no other, those of the account apart from those of a universe', () => {
    const [account, universe, content] = /## Refusals([\s\S]*?)## The post/.exec(prompt)![1]!.split(/^- /m).slice(1).map((p) => [...p.matchAll(/`([A-Z][A-Z_]+)`/g)].map((m) => m[1]!));
    expect(account).toEqual([...STOP_CODES]);
    expect(universe).toEqual([...UNIVERSE_CODES]);
    expect(new Set([...account!, ...universe!, ...content!])).toEqual(REFUSALS);
    // Never answered to a post, or a former name.
    for (const code of ['PAYMENT_REQUIRED', 'POST_CHANGE_WINDOW_PASSED']) expect(prompt).not.toContain(code);
  });
});

describe('what an unattended AI may use', () => {
  const NAMED_TOOLS = /"(mcp__breakrocks[^"]*)"/g;
  it('in a live run: the tools of agent.yaml, one by one, never the whole breakrocks server', () => {
    const live = allowedTools('live').split(',');
    expect(live).not.toContain('mcp__breakrocks');
    const manifest = parse(readFileSync(join(kitDir(), 'agent.yaml'), 'utf8')) as { mcp: { publishes_with: string[]; reads_with: string[] } };
    expect(live).toEqual(['mcp__breakrocks-news', ...[...manifest.mcp.publishes_with, ...manifest.mcp.reads_with].map((t) => `mcp__breakrocks__${t}`)]);
    expect(allowedTools('dry_run').split(',')).toEqual(['mcp__breakrocks-news', ...manifest.mcp.reads_with.map((t) => `mcp__breakrocks__${t}`)]);
  });

  it('in the lines to copy of the docs too, and an agent held to the kit', () => {
    const readme = readFileSync(join(kitDir(), 'README.md'), 'utf8');
    const lines = [...prompt.matchAll(NAMED_TOOLS), ...readme.matchAll(NAMED_TOOLS)].map((m) => m[1]);
    expect(lines).toHaveLength(3);
    for (const l of lines) expect(l).toBe(allowedTools('live'));
    expect(JSON.parse(/^enabled_tools = (.*)$/m.exec(readme)![1]!)).toEqual(allowedTools('live').split(',').slice(1).map((t) => t.replace('mcp__breakrocks__', '')));
    const created = [...readme.matchAll(/^breakrocks agents create .*$/gm)].map((m) => m[0]);
    expect(created.length).toBeGreaterThan(0);
    for (const c of created) expect(c).toMatch(/--interactions post,reply,repost --universes %/);
  });
});
