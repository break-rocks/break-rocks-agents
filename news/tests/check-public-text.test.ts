// The guard of the public text, on a repository of its own.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kitDir } from '../src/config.js';

/** The guard run over a repository that holds [text]. */
function check(text: string) {
  const root = mkdtempSync(join(tmpdir(), 'public-text-'));
  mkdirSync(join(root, 'scripts'));
  copyFileSync(join(kitDir(), 'scripts', 'check-public-text.mjs'), join(root, 'scripts', 'check-public-text.mjs'));
  writeFileSync(join(root, 'scripts', 'public-text-allowlist.txt'), 'scripts/check-public-text.mjs :: * :: its own patterns\n');
  writeFileSync(join(root, 'a.md'), text);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'check-public-text.mjs')], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe('check-public-text', () => {
  // Written in two parts: this file is checked too.
  it.each([
    ['e-mail address', `write to someone@${'some-company.com'}`],
    ['development host', `https://api.${'staging'}.break.rocks/graphql`],
    ['development host', `https://${'dev'}-eu.break.rocks`],
    ['development host', `https://api-${'dev'}.break.rocks`],
  ])('finds an %s', (name, text) => {
    const r = check(text);
    expect(r.out).toContain(`a.md:1: ${name}`);
    expect(r.code).toBe(1);
  });

  it('lets the public addresses, the packages and the examples through', () => {
    const r = check('https://break.rocks/p/1 and https://api.break.rocks, npm i breakrocks@0.59.0 @scope/pkg@4.3.1, me@example.org, 1+x@users.noreply.github.com, --env staging');
    expect(r.out).toContain('No internal reference');
    expect(r.code).toBe(0);
  });
});
