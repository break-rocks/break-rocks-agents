#!/usr/bin/env node
// Fails when a tracked file hides a failure: a shell command followed by "or true", an empty catch (a comment alone in it
// is an empty catch too), a rejection given to a function that does nothing, a CI step allowed to fail. A failure is
// handled, reported or propagated. A line that is really best effort says why, and where the failure is seen, on its own
// line or on the one before: `best-effort: <why, where seen>`. Run by npm run lint, so in CI.
// Usage: node scripts/check-swallowed-failures.mjs [root of a git repository]
/* global console, process, URL */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHELL = [
  { name: 'exit status ignored', re: /\|\|\s*(?:true|:)(?=\s*(?:$|[;)"'`&|}]))/gm },
  { name: 'failure replaced by a message', re: /\|\|\s*echo\b/g },
  { name: 'errors no longer stop the script', re: /\bset \+e\b/g },
];
const CODE = [
  { name: 'empty catch', re: /\bcatch\s*(?:\([^)]*\))?\s*\{(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*\}/g },
  { name: 'rejection ignored', re: /\.catch\(\s*(?:async\s*)?\(?\s*\w*\s*\)?\s*=>\s*(?:\{(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*\}|undefined|null|void 0)\s*\)/g },
];
const CI = [
  ...SHELL,
  { name: 'step allowed to fail', re: /continue-on-error:\s*true/g },
  { name: 'failure turned into a success', re: /\|\|\s*exit 0\b/g },
];

const patternsOf = (file) => {
  if (/^\.github\/.*\.ya?ml$/.test(file)) return CI;
  if (/\.(?:sh|bash|zsh)$/.test(file) || /(?:^|\/)package\.json$/.test(file)) return SHELL;
  return /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file) ? CODE : [];
};
const ANNOTATED = /best-effort: \S/;

const root = process.argv[2] ?? execFileSync('git', ['-C', fileURLToPath(new URL('.', import.meta.url)), 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
// The cases of its own test are not failures of this repository.
const OWN = /(?:^|\/)check-swallowed-failures\.(?:mjs|test\.ts)$/;
const files = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => f && !OWN.test(f) && patternsOf(f).length);
const problems = [];
let read = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(join(root, file), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') continue; // deleted in the working tree, not committed yet
    throw error;
  }
  read++;
  const lines = text.split('\n');
  for (const { name, re } of patternsOf(file)) {
    for (const match of text.matchAll(re)) {
      const first = text.slice(0, match.index).split('\n').length - 1;
      const last = first + match[0].split('\n').length - 1;
      if (ANNOTATED.test(lines.slice(Math.max(0, first - 1), last + 1).join('\n'))) continue;
      problems.push(`${file}:${first + 1}: ${name}: ${lines[first].trim().slice(0, 120)}`);
    }
  }
}
if (!read) problems.push(`no file to check in ${root}`);
if (problems.length) {
  console.error(`${problems.length} hidden failure(s): handle, report or propagate each, or say why on the line (best-effort: <why, where seen>):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`No hidden failure in ${read} tracked files`);
