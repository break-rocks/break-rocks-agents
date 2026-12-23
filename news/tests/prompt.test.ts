import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kitDir } from '../src/config.js';
import { allowedTools, buildPrompt } from '../src/runner.js';
import { tmpLaunch } from './helpers.js';

const prompt = readFileSync(join(kitDir(), 'PROMPT.md'), 'utf8');

// The tools the MCP server of the breakrocks CLI lists since 0.25 (`breakrocks schema all --json`, mcpTool and input), among
// those this kit names: a name the server does not list is a tool the AI does not have. A post is addressed by `id`,
// never by `postId`, or the tool refuses the call with INVALID_INPUT.
const TOOLS: Record<string, string[]> = {
  breakrocks_posts_create: ['text', 'source', 'in', 'image', 'video'],
  breakrocks_posts_edit: ['id', 'text', 'source'],
  breakrocks_posts_reply: ['id', 'text', 'source', 'image', 'video'],
  breakrocks_posts_repost: ['id', 'universe'],
  breakrocks_posts_show: ['id'],
  breakrocks_universes_show: ['universe'],
  breakrocks_universes_private_conditions: ['universe'],
  breakrocks_whoami: [],
};
const NAMED = /\bbreakrocks_[a-z_]+/g;

describe('the breakrocks MCP tools this kit names', () => {
  it('are all listed by the CLI: in PROMPT.md, README.md, agent.yaml and the read-only tools of a dry run', () => {
    // The former names are told once, as such, in the platform rules.
    const current = prompt.replace(/\(`breakrocks_post`.*are former ones\)/s, '');
    for (const [where, text] of Object.entries({
      'PROMPT.md': current, 'README.md': readFileSync(join(kitDir(), 'README.md'), 'utf8'), 'agent.yaml': readFileSync(join(kitDir(), 'agent.yaml'), 'utf8'),
      'the dry run': allowedTools('dry_run').replaceAll('mcp__breakrocks__', ''), 'the run context': buildPrompt({ ...tmpLaunch(), config: { ...tmpLaunch().config, agent: { mode: 'dry_run' } as never } }, 1, ''),
    })) {
      const names = [...new Set(text.match(NAMED) ?? [])];
      expect(names.length, where).toBeGreaterThan(0);
      expect(names.filter((n) => !(n in TOOLS)), where).toEqual([]);
    }
  });

  it('are called with the inputs they have', () => {
    const calls = [...prompt.matchAll(/(breakrocks_\w+)\(\{([^}]*)\}\)/g)];
    expect(new Set(calls.map((c) => c[1]))).toEqual(new Set(['breakrocks_posts_create', 'breakrocks_posts_repost', 'breakrocks_posts_edit', 'breakrocks_posts_reply']));
    for (const [call, tool, inputs] of calls) {
      const given = inputs!.split(',').map((i) => i.split(':')[0]!.trim());
      expect(given.filter((i) => !TOOLS[tool!]!.includes(i)), call).toEqual([]);
      if (TOOLS[tool!]!.includes('id')) expect(given, call).toContain('id');
    }
  });

  it('gives the sources beside the text, and never writes them in it', () => {
    expect(prompt).toContain('breakrocks_posts_create({ text, source, in: "<main universe>" })');
    expect(prompt).not.toMatch(/Sources ?:/);
  });

  it('tells apart a post refused, a post whose end is not known, and an id to keep whole', () => {
    const unknown = /An answer with an `error` published\s+nothing, two apart,.*?needs_review/s.exec(prompt)?.[0].replace(/\s+/g, ' ');
    expect(unknown).toContain('`NETWORK_ERROR`, and `CONFLICT` whose `errorInfo` has `requestInProgress: true`');
    expect(unknown).toContain('never send the post again then, never record it `failed`');
    for (const code of ['RATE_LIMITED', 'UNIVERSE_AGENTS_FORBIDDEN', 'POST_CHANGE_WINDOW_PASSED']) expect(prompt).toContain(`\`${code}\``);
    expect(prompt).toMatch(/Keep every id as it was answered, whole/);
  });
});
