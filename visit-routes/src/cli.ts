// breakrocks-visit-routes: plans a visit route with your own AI and makes it a private visit experience of break.rocks
// through the break.rocks CLI. Usage: breakrocks-visit-routes plan --request "<what>" [options] (--help).
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { RUNNERS, type Runner } from './ai.js';
import { plan, type Exec, type Io } from './plan.js';

export const HELP = `breakrocks-visit-routes plan --request "<what>" [options]

Plans a visit route with your own AI, finds each stage on the map of break.rocks, and creates it as a
private visit experience of yours once you say yes (nothing is ever published by this kit).

  --request <text>          what the visit is ("Paris in 5 days: monuments, museums")
  --area <text>             where, in words (a city, a district)
  --bounds <s,w,n,e>        the box of the area, in degrees (else the AI gives it in the draft)
  --days <n>                1 to 30
  --stages <n>              about how many stages, 1 to 30
  --language en|fr          the language of the prompt and of the texts besides English (en)
  --runner <name>           claude, codex, ollama or custom (claude)
  --runner-template <cmd>   with custom: a command holding {prompt} (and {model}), run without a shell
  --model <name>            with ollama: the local model (llama3.1)
  --agent <name>            a local agent of the breakrocks CLI, acting for you (else your own sign-in)
  --env <env>               the breakrocks environment (the profile's otherwise)
  --breakrocks <cmd>        the breakrocks CLI (breakrocks, 0.69 or later)
  --draft <file>            where the draft is kept (visit-draft.json)
  --rounds <n>              rounds of choices at most (3)
  --yes                     create without asking (still private)
`;

/** A child process, no shell; its output collected. */
export const exec: Exec = (argv) => new Promise((resolve, reject) => {
  const child = spawn(argv[0]!, argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
  child.on('error', (e) => reject(new Error(`Could not run ${argv[0]}: ${e.message}`)));
  child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
});

export async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, strict: true,
    options: {
      request: { type: 'string' }, area: { type: 'string' }, bounds: { type: 'string' }, days: { type: 'string' }, stages: { type: 'string' },
      language: { type: 'string', default: 'en' }, runner: { type: 'string', default: 'claude' }, 'runner-template': { type: 'string' }, model: { type: 'string' },
      agent: { type: 'string' }, env: { type: 'string' }, breakrocks: { type: 'string', default: 'breakrocks' }, draft: { type: 'string', default: 'visit-draft.json' },
      rounds: { type: 'string', default: '3' }, yes: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
    },
  });
  if (values.help || positionals[0] !== 'plan') { process.stdout.write(HELP); return values.help ? 0 : 2; }
  const int = (v: string | undefined, name: string, max: number) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name}: an integer from 1 to ${max}`);
    return n;
  };
  if (!values.request?.trim()) throw new Error('--request: what the visit is');
  if (values.language !== 'en' && values.language !== 'fr') throw new Error('--language: en or fr');
  if (!RUNNERS.includes(values.runner as Runner)) throw new Error(`--runner: ${RUNNERS.join(', ')}`);
  const terminal = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  const io: Io = { exec, print: (line) => process.stdout.write(`${line}\n`), write: (path, text) => writeFileSync(path, text), ...(terminal ? { ask: (q: string) => terminal.question(q) } : {}) };
  try {
    const outcome = await plan(io, {
      request: values.request, area: values.area, bounds: values.bounds, days: int(values.days, 'days', 30), stages: int(values.stages, 'stages', 30),
      language: values.language, runner: values.runner as Runner, runnerTemplate: values['runner-template'], model: values.model,
      breakrocks: values.breakrocks!, agent: values.agent, env: values.env, draftFile: values.draft!, yes: values.yes!, rounds: int(values.rounds, 'rounds', 10)!,
    });
    if (outcome.status === 'created') io.print(`Created ${outcome.address ?? ''} [${outcome.id ?? ''}], private. Publishing it is your own gesture: in the app, or breakrocks experiences publish ${outcome.id ?? '<id>'} --visibility PUBLIC.`);
    else io.print(`${outcome.status.toUpperCase()}: ${outcome.why ?? ''} (draft: ${outcome.draftFile})`);
    return outcome.status === 'created' || outcome.status === 'checked' ? 0 : 1;
  } finally {
    terminal?.close();
  }
}
