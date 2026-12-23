// The check of the hidden failures (scripts/check-swallowed-failures.mjs), run on a small repository made for each case.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../scripts/check-swallowed-failures.mjs', import.meta.url));
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'swallowed-'));
  execFileSync('git', ['init', '-q', root]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const check = (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
    execFileSync('git', ['-C', root, 'add', '--', name]);
  }
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' });
  return { status, output: stdout + stderr };
};

describe('check-swallowed-failures', () => {
  it.each([
    ['a.sh', 'deploy || true'], ['a.sh', 'deploy || :; next'], ['a.sh', 'deploy || echo failed'], ['a.sh', 'set +e'],
    ['a.ts', 'try { f(); } catch {}'], ['a.mjs', 'try {\n  f();\n} catch (error) {\n}'], ['a.ts', 'try { f(); } catch {\n  // It may fail.\n}'],
    ['a.ts', 'await f().catch(() => {});'], ['a.ts', 'await f().catch((e) => undefined);'], ['a.ts', 'await f().catch(() => null)'],
    ['.github/workflows/ci.yml', '    continue-on-error: true'], ['.github/workflows/ci.yml', '      - run: npm test || exit 0'], ['.github/workflows/ci.yml', '      - run: npm test || true'],
    ['package.json', '{ "scripts": { "lint": "eslint . || true" } }'],
  ])('refuses in %s: %s', (name, text) => {
    const { status, output } = check({ [name]: text });
    expect(output).toContain(`${name}:`);
    expect(status).toBe(1);
  });

  it('accepts a failure handled, and a best effort that says why on its line or the one before', () => {
    const { status, output } = check({
      'a.sh': 'deploy || exit 1\nrm -f x || true # best-effort: a leftover, listed by the next run\n',
      'a.ts': 'try { f(); } catch (e) { log(e); }\ntry { f(); } catch {\n  // best-effort: a cache, read again below\n}\n// best-effort: the page is closing\nf().catch(() => {});\n',
      'notes.md': 'never write `|| true`',
    });
    expect(output).toBe('No hidden failure in 2 tracked files\n');
    expect(status).toBe(0);
  });

  it('an annotation without a reason, or two lines away, does not count', () => {
    expect(check({ 'a.ts': 'f().catch(() => {}); // best-effort:' }).status).toBe(1);
    expect(check({ 'a.ts': '// best-effort: seen elsewhere\ng();\nf().catch(() => {});' }).status).toBe(1);
  });

  it('a repository where nothing is checked is a failure of the check, never a success', () => {
    expect(check({ 'notes.md': 'nothing' }).status).toBe(1);
  });
});
