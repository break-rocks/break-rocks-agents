// The loop of the visit routes agent: the prompt of the Break Rocks CLI (experiences visit prompt), one run of the
// person's own AI, the draft saved, then experiences visit build, which finds each stage on the map. An ambiguous or
// unknown stage is the person's choice, asked in the terminal (never picked by the agent nor by the AI); without a
// terminal the run stops with the list. The visit experience is created, private, only after the person says yes
// (or --yes): publishing it stays their own gesture, in the app or with experiences publish.
import { renderTemplate, draftOf, TEMPLATES, DEFAULT_LOCAL_MODEL, type Runner } from './ai.js';

export type Exec = (argv: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
export type Io = {
  exec: Exec;
  /** A question to the person; undefined when nobody can answer (no terminal). */
  ask?: (question: string) => Promise<string>;
  print: (line: string) => void;
  write: (path: string, text: string) => void;
};
export type PlanOptions = {
  request: string; area?: string; bounds?: string; days?: number; stages?: number; language: 'en' | 'fr';
  runner: Runner; runnerTemplate?: string; model?: string;
  breakrocks: string; agent?: string; env?: string;
  draftFile: string; yes: boolean; rounds: number;
};

type Candidate = { id: string; name: string; localName?: string; kind?: string; address?: string };
type Stage = { stage: number; name: string; status: 'found' | 'chosen' | 'ambiguous' | 'not found'; place?: Candidate; candidates?: Candidate[]; reason?: string };
export type BuildResult = {
  result: 'invalid' | 'unresolved' | 'checked' | 'refused' | 'created'; resolved: number; total: number; stages: Stage[];
  draftProblems?: { path: string; message: string }[]; problems?: { code: string; path: string; message: string }[];
  experience?: { address?: string; id?: string; visibility?: string };
};
export type PlanOutcome = { status: 'created' | 'checked' | 'stopped' | 'failed'; draftFile: string; address?: string; id?: string; why?: string };

/** The global options of every breakrocks call: the local agent and the environment, when given. */
const globals = (o: PlanOptions) => [...(o.agent ? ['--agent', o.agent] : []), ...(o.env ? ['--env', o.env] : [])];

/** A breakrocks command answered in JSON: its answer, the exit code kept (1 is an answer too: a report of problems). */
async function breakrocks<T>(io: Io, o: PlanOptions, args: string[]): Promise<{ code: number; answer: T }> {
  const argv = [o.breakrocks, ...args, ...globals(o), '--json'];
  const { code, stdout, stderr } = await io.exec(argv);
  let answer: unknown;
  try { answer = JSON.parse(stdout); } catch {
    throw new Error(`breakrocks ${args.slice(0, 3).join(' ')} answered no JSON (exit ${code}): ${(stderr || stdout).trim().slice(0, 300)}`);
  }
  const error = (answer as { error?: { code: string; message?: string } }).error;
  if (error) throw new Error(`breakrocks ${args.slice(0, 3).join(' ')}: ${error.code}${error.message ? `: ${error.message}` : ''}`);
  return { code, answer: answer as T };
}

const candidateLine = (c: Candidate, n: number) => `  ${n}. ${c.name}${c.localName && c.localName !== c.name ? ` (${c.localName})` : ''}${c.kind ? `, ${c.kind}` : ''}${c.address ? `, ${c.address}` : ''}`;

/**
 * Asks the person about each stage the map did not resolve: a number among the candidates (its placeId goes into the
 * draft), a new name (searched again), or nothing to leave the stage out. Returns the draft changed, or undefined
 * when nobody can answer.
 */
async function choose(io: Io, draft: Record<string, unknown>, stages: Stage[]): Promise<Record<string, unknown> | undefined> {
  if (!io.ask) return undefined;
  const list = [...(draft.stages as Record<string, unknown>[])];
  const drop = new Set<number>();
  for (const s of stages.filter((x) => !x.place)) {
    io.print(`Stage ${s.stage + 1}, "${s.name}": ${s.status}${s.reason ? ` (${s.reason})` : ''}`);
    (s.candidates ?? []).forEach((c, n) => io.print(candidateLine(c, n + 1)));
    const answer = (await io.ask(s.candidates?.length ? `Choose 1 to ${s.candidates.length}, type another name, or press Enter to leave it out: ` : 'Type the name as the map writes it, or press Enter to leave it out: ')).trim();
    const n = Number(answer);
    if (!answer) drop.add(s.stage);
    else if (s.candidates?.length && Number.isInteger(n) && n >= 1 && n <= s.candidates.length) list[s.stage] = { ...list[s.stage], placeId: s.candidates[n - 1]!.id };
    else { const { placeId: _gone, ...rest } = list[s.stage]!; list[s.stage] = { ...rest, name: answer }; }
  }
  return { ...draft, stages: list.filter((_, n) => !drop.has(n)) };
}

function problemsText(r: BuildResult): string[] {
  return [...(r.draftProblems ?? []).map((p) => `  ${p.path || '(draft)'}: ${p.message}`), ...(r.problems ?? []).map((p) => `  ${p.code} ${p.path || '(document)'}: ${p.message}`)];
}

/** One plan, from the request to the visit experience (or to the list of what the person has to settle). */
export async function plan(io: Io, o: PlanOptions): Promise<PlanOutcome> {
  const promptArgs = ['experiences', 'visit', 'prompt', '--request', o.request, '--language', o.language,
    ...(o.area ? ['--area', o.area] : []), ...(o.bounds ? ['--bounds', o.bounds] : []), ...(o.days ? ['--days', String(o.days)] : []), ...(o.stages ? ['--stages', String(o.stages)] : [])];
  const { answer: prompt } = await breakrocks<{ prompt: string }>(io, o, promptArgs);

  const template = o.runner === 'custom' ? o.runnerTemplate : TEMPLATES[o.runner];
  if (!template) throw new Error('--runner custom needs --runner-template "<command with {prompt}>"');
  io.print(`Asking your AI (${o.runner}) for the visit draft…`);
  const ai = await io.exec(renderTemplate(template, { prompt: prompt.prompt, model: o.model ?? DEFAULT_LOCAL_MODEL }));
  if (ai.code !== 0) return { status: 'failed', draftFile: o.draftFile, why: `the AI runner exited ${ai.code}: ${ai.stderr.trim().slice(0, 300)}` };
  let draft = draftOf(ai.stdout);
  // A place is the person's choice, never the AI's: a placeId in its answer is taken out (the map search decides, then
  // the person for an ambiguous stage).
  if (Array.isArray(draft.stages)) draft = { ...draft, stages: draft.stages.map((s: unknown) => { if (!s || typeof s !== 'object' || Array.isArray(s)) return s; const { placeId: _ai, ...rest } = s as Record<string, unknown>; return rest; }) };
  if (o.bounds && !draft.bounds) draft = { ...draft, bounds: o.bounds };

  for (let round = 1; ; round++) {
    io.write(o.draftFile, `${JSON.stringify(draft, null, 2)}\n`);
    const { answer: r } = await breakrocks<BuildResult>(io, o, ['experiences', 'visit', 'build', o.draftFile]);
    io.print(`Round ${round}: ${r.resolved} of ${r.total} stages on the map (${r.result}).`);
    if (r.result === 'invalid' || r.result === 'refused') {
      io.print('The draft needs a fix (the draft is kept):');
      for (const line of problemsText(r)) io.print(line);
      return { status: 'stopped', draftFile: o.draftFile, why: r.result === 'invalid' ? 'the AI answer is not a valid visit draft' : 'the visit experience document has problems' };
    }
    if (r.result === 'unresolved') {
      if (round >= o.rounds) return { status: 'stopped', draftFile: o.draftFile, why: `stages still to choose after ${o.rounds} rounds` };
      const changed = await choose(io, draft, r.stages);
      if (!changed) {
        for (const s of r.stages.filter((x) => !x.place)) { io.print(`Stage ${s.stage + 1}, "${s.name}": ${s.status}${s.reason ? ` (${s.reason})` : ''}`); (s.candidates ?? []).forEach((c, n) => io.print(`${candidateLine(c, n + 1)}  placeId "${c.id}"`)); }
        return { status: 'stopped', draftFile: o.draftFile, why: 'stages to choose: set "placeId" (or another name) in the draft, then run breakrocks experiences visit build on it' };
      }
      if (!(changed.stages as unknown[]).length) return { status: 'stopped', draftFile: o.draftFile, why: 'every stage was left out' };
      draft = changed;
      continue;
    }
    // checked: every stage on the map, the platform's check passed, nothing created yet. What would be created is
    // shown before the question: its address (its owner) and the place of the map of each stage.
    io.print(`Would create ${r.experience?.address ?? 'the visit experience'}, ${r.experience?.visibility ?? 'PRIVATE'}, with ${r.stages.length} stage${r.stages.length === 1 ? '' : 's'}:`);
    for (const s of r.stages) io.print(`  ${s.stage + 1}. ${s.name}: ${s.place?.name ?? '?'}${s.place?.id ? ` [${s.place.id}]` : ''}`);
    const go = o.yes || (io.ask ? /^(y|yes|o|oui)$/i.test((await io.ask('Create this visit experience, private? [y/N] ')).trim()) : false);
    if (!go) return { status: 'checked', draftFile: o.draftFile, why: 'nothing created: run it again with --yes, or breakrocks experiences visit build <draft> --yes' };
    const { code, answer: made } = await breakrocks<BuildResult>(io, o, ['experiences', 'visit', 'build', o.draftFile, '--yes']);
    if (code !== 0 || made.result !== 'created') {
      for (const line of problemsText(made)) io.print(line);
      return { status: 'failed', draftFile: o.draftFile, why: `not created (${made.result})` };
    }
    return { status: 'created', draftFile: o.draftFile, address: made.experience?.address, id: made.experience?.id };
  }
}
