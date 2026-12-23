// The breakrocks CLI as the kit uses it: its local agents (`agents local --json`), creating one
// (`agents create`, the operator signed in), and `doctor --json` before the loop. The CLI holds the keys:
// the kit never reads nor writes one.
import { execFile, spawn } from 'node:child_process';
import { splitCommand } from './setup.js';

export interface LocalAgent { name: string; operatorId: string; agentId: string; env: 'dev' | 'staging' | 'prod'; keyStorage: string }
export interface DoctorCheck { name: string; status: 'ok' | 'warn' | 'fail' | 'skip'; detail: string; code?: string }
export interface DoctorReport { ok: boolean; version?: string; checks: DoctorCheck[]; missingFields?: string[] }

/**
 * The last breakrocks CLI this kit does not run with. The next one speaks to the platform as it is now, with its refusals, and
 * sends a request still in progress again under the same id; it is not published yet, so it has no number to write here.
 */
export const TOO_OLD_CLI = '0.68.0';
const NEEDED = `a version later than ${TOO_OLD_CLI}`;

/** Whether [version] ("0.70.0", "0.70.0-beta.1") is after [other], by its three numbers; undefined when it is no version. */
export function laterThan(version: string, other: string): boolean | undefined {
  const [v, o] = [version, other].map((x) => /^(\d+)\.(\d+)\.(\d+)/.exec(x)?.slice(1).map(Number));
  if (!v || !o) return undefined;
  const i = v.findIndex((n, k) => n !== o[k]);
  return i >= 0 && v[i]! > o[i]!;
}

/** The restrictions of the delegated agent of a launch, held by break.rocks itself: the kinds of interaction, and where. */
export interface AgentLimits { interactions: string[]; universes: string[] }
/** A post and its changes, the "Update" replies, the reposts. */
export const KIT_INTERACTIONS = ['post', 'reply', 'repost'];
/** The options of `breakrocks agents create` and `breakrocks agents restrict` for [limits]. */
export const limitFlags = (l: AgentLimits) => ['--interactions', l.interactions.join(','), '--universes', l.universes.join(',')];

export interface Cli {
  localAgents(): Promise<LocalAgent[]>;
  /** Creates a delegated agent as a local agent, restricted to [limits], the person at the terminal (the operator signed in). */
  createAgent(name: string, limits: AgentLimits): Promise<void>;
  doctor(agent: string | undefined, env: string | undefined): Promise<DoctorReport>;
}

const json = (cmd: string, args: string[], env: NodeJS.ProcessEnv, timeout = 120_000) => new Promise<unknown>((res, rej) => {
  const [bin, ...pre] = splitCommand(cmd);
  execFile(bin!, [...pre, ...args], { env, timeout, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
    if (stdout.trim()) { try { return res(JSON.parse(stdout)); } catch { /* best-effort: an answer that is not JSON is the error below, with what the CLI said */ } }
    rej(new Error((stderr || err?.message || 'the CLI did not answer JSON').trim().split('\n').at(-1)));
  });
});

export function cliOf(cmd: string, env: NodeJS.ProcessEnv = process.env): Cli {
  return {
    localAgents: async () => {
      const r = await json(cmd, ['agents', 'local', '--json'], env) as LocalAgent[] | { error?: { code?: string; message?: string } };
      if (!Array.isArray(r)) throw new Error(r.error?.code === 'UNKNOWN_COMMAND' ? `${cmd} has no local agents: this kit needs ${NEEDED} of the breakrocks CLI` : r.error?.message ?? 'agents local failed');
      return r;
    },
    createAgent: (name, limits) => new Promise((res, rej) => {
      const [bin, ...pre] = splitCommand(cmd);
      spawn(bin!, [...pre, 'agents', 'create', name, ...limitFlags(limits)], { env, stdio: 'inherit' }).on('exit', (code) => (code === 0 ? res() : rej(new Error(`breakrocks agents create ${name} failed (exit ${code})`)))).on('error', rej);
    }),
    doctor: async (agent, environment) => {
      const r = await json(cmd, ['doctor', '--json', ...(agent ? ['--agent', agent] : []), ...(environment ? ['--env', environment] : [])], env) as DoctorReport | { error?: { code?: string; message?: string } };
      if (!('checks' in r)) {
        const e = (r as { error?: { code?: string; message?: string } }).error;
        if (e?.code === 'UNKNOWN_COMMAND') return { ok: false, checks: [{ name: 'version', status: 'fail', detail: `${cmd} has no doctor: this kit needs ${NEEDED} of the breakrocks CLI` }] };
        return { ok: false, checks: [{ name: 'doctor', status: 'fail', detail: `${e?.code ?? 'error'}: ${e?.message ?? ''}` }] };
      }
      return r;
    },
  };
}

export type PostState = 'found' | 'missing';

/** Whether break.rocks shows the post [id] to the account of the launch; throws when the CLI could not tell. */
export async function showPost(cmd: string, id: string, as: { agent?: string; environment?: string }, env: NodeJS.ProcessEnv = process.env): Promise<PostState> {
  const r = await json(cmd, ['posts', 'show', id, '--json', ...(as.agent ? ['--agent', as.agent] : []), ...(as.environment ? ['--env', as.environment] : [])], env, 15_000) as { post?: { id?: string } | null; error?: { code?: string; message?: string } } | null;
  if (r?.post?.id) return 'found';
  if (r?.post === null || r?.error?.code === 'POST_NOT_FOUND') return 'missing';
  throw new Error(r?.error ? `${r.error.code ?? 'error'}: ${r.error.message ?? ''}` : 'posts show answered no post');
}

/** The failures of a doctor report, one line each, for the message that stops the loop. */
export const doctorFailures = (r: DoctorReport) => r.checks.filter((c) => c.status === 'fail').map((c) => `${c.name}: ${c.detail}`);

/** Runs doctor; throws a clear message when the CLI is too old or a check fails (the loop does not start). */
export async function doctorGate(cli: Cli, agent: string | undefined, env: string | undefined): Promise<DoctorReport> {
  const report = await cli.doctor(agent, env);
  // Told once, before any other check: an older CLI refuses the posts one by one (a tool it does not have, no `source`).
  const later = laterThan(report.version ?? '', TOO_OLD_CLI);
  if (later === false) throw new Error(`the breakrocks CLI is ${report.version}, this kit needs ${NEEDED}, the loop does not start: breakrocks update (or npm i -g breakrocks) once it is published (README.md, Setup)`);
  if (report.ok && later === undefined) throw new Error(`the breakrocks CLI does not tell its version (${report.version ?? 'none'}), this kit needs ${NEEDED}, the loop does not start`);
  if (!report.ok) throw new Error(`breakrocks doctor failed${agent ? ` for the agent "${agent}"` : ''}, the loop does not start:\n  ${doctorFailures(report).join('\n  ')}\nFix it, then check with: breakrocks doctor${agent ? ` --agent ${agent}` : ''}`);
  return report;
}
