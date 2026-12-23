#!/usr/bin/env node
// Fails when a tracked file of this public repository (every kit, not only this one) carries a reference that stays
// out of it: the ids of the platform's internal notes, its planning markers, the code names of the former backend and
// of the server, private checkout paths, AWS account ids. Run by npm run lint, so in CI. A justified exception goes in
// scripts/public-text-allowlist.txt, one per line: `<path from the repository root> :: <text matched, or *> :: <reason>`.
// Usage: node scripts/check-public-text.mjs
/* global console, process, URL */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PATTERNS = [
  { name: 'decision id', re: /(?<![\w-])[DAPSG]-\d+\b/g },
  { name: 'confirmation marker', re: /TO-CONFIRM/g },
  { name: 'former backend code name', re: /talc/gi },
  { name: 'server code name', re: /native-sulfur/gi },
  { name: 'private checkout path', re: /(?<![\w./-])(?:local\/(?:reframing|decider|notes|audits)|frontends\/(?:react|flutter)|\.\.\/server\b)/g },
  { name: 'AWS account id', re: /\barn:aws[\w-]*:[\w-]*:[\w-]*:\d{12}\b/g },
];

const here = fileURLToPath(new URL('.', import.meta.url));
const root = execFileSync('git', ['-C', here, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ALLOWLIST = join(here, 'public-text-allowlist.txt');

const allowed = readFileSync(ALLOWLIST, 'utf8').split('\n')
  .map((line, i) => ({ line: line.trim(), number: i + 1 }))
  .filter(({ line }) => line && !line.startsWith('#'))
  .map(({ line, number }) => {
    const [path, text, reason] = line.split(' :: ').map((p) => p?.trim());
    if (!path || !text || !reason) throw new Error(`public-text-allowlist.txt:${number}: expected "<path> :: <text or *> :: <reason>"`);
    return { path, text, used: false };
  });

const files = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const problems = [];
for (const file of files) {
  const path = join(root, file);
  let text;
  try {
    if (!statSync(path).isFile()) continue;
    const bytes = readFileSync(path);
    if (bytes.includes(0)) continue; // a binary file
    text = bytes.toString('utf8');
  } catch (error) {
    if (error.code === 'ENOENT') continue; // deleted in the working tree, not committed yet
    throw error;
  }
  for (const [where, content] of [[file, file], ...text.split('\n').map((l, i) => [`${file}:${i + 1}`, l])]) {
    for (const { name, re } of PATTERNS) {
      for (const m of content.matchAll(new RegExp(re.source, re.flags))) {
        const exception = allowed.find((a) => a.path === file && (a.text === '*' || a.text === m[0]));
        if (exception) { exception.used = true; continue; }
        problems.push(`${where}: ${name} "${m[0]}"`);
      }
    }
  }
}
for (const a of allowed) if (!a.used) problems.push(`public-text-allowlist.txt: "${a.path} :: ${a.text}" matches nothing: remove it`);
if (problems.length) {
  console.error(`${problems.length} internal reference(s) in tracked files (exceptions: news/scripts/public-text-allowlist.txt):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`No internal reference in ${files.length} tracked files`);
