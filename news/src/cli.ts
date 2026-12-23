// The breakrocks CLI as the kit uses it: its local agents (`agents local --json`), creating one
// (`agents create`, the operator signed in), and `doctor --json` before the loop. The CLI holds the keys:
// the kit never reads nor writes one.
import { execFile, spawn } from 'node:child_process';
import { splitCommand } from './setup.js';

export interface LocalAgent { name: string; operatorId: string; agentId: string; env: 'dev' | 'staging' | 'prod'; keyStorage: string }
export interface DoctorCheck { name: string; status: 'ok' | 'warn' | 'fail' | 'skip'; detail: string; code?: string }
export interface DoctorReport { ok: boolean; version?: string; checks: DoctorCheck[]; missingFields?: string[] }

/** The first CLI whose MCP server lists the tools PROMPT.md names, and takes the sources beside the text. */
export const MIN_CLI = '0.25.0';

/** Whether [version] ("0.25.0", "0.25.0-beta.1") is before [min], by its three numbers; undefined when it is no version. */
export function olderThan(version: string, min: string): boolean | undefined {
  const [v, m] = [version, min].map((x) => /^(\d+)\.(\d+)\.(\d+)/.exec(x)?.slice(1).map(Number));
  if (!v || !m) return undefined;
  const i = v.findIndex((n, k) => n !== m[k]);
  return i >= 0 && v[i]! < m[i]!;
}

export interface Cli {
  localAgents(): Promise<LocalAgent[]>;
  /** Creates a delegated agent as a local agent, the person at the terminal (the operator signed in). */
  createAgent(name: string): Promise<void>;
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
      if (!Array.isArray(r)) throw new Error(r.error?.code === 'UNKNOWN_COMMAND' ? `${cmd} has no local agents: update the breakrocks CLI to ${MIN_CLI} or later` : r.error?.message ?? 'agents local failed');
      return r;
    },
    createAgent: (name) => new Promise((res, rej) => {
      const [bin, ...pre] = splitCommand(cmd);
      spawn(bin!, [...pre, 'agents', 'create', name], { env, stdio: 'inherit' }).on('exit', (code) => (code === 0 ? res() : rej(new Error(`breakrocks agents create ${name} failed (exit ${code})`)))).on('error', rej);
    }),
    doctor: async (agent, environment) => {
      const r = await json(cmd, ['doctor', '--json', ...(agent ? ['--agent', agent] : []), ...(environment ? ['--env', environment] : [])], env) as DoctorReport | { error?: { code?: string; message?: string } };
      if (!('checks' in r)) {
        const e = (r as { error?: { code?: string; message?: string } }).error;
        if (e?.code === 'UNKNOWN_COMMAND') return { ok: false, checks: [{ name: 'version', status: 'fail', detail: `${cmd} has no doctor: update the breakrocks CLI to ${MIN_CLI} or later` }] };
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
  if (report.version !== undefined && olderThan(report.version, MIN_CLI)) throw new Error(`the breakrocks CLI is ${report.version}, this kit needs ${MIN_CLI} or later, the loop does not start: breakrocks update (or npm i -g breakrocks)`);
  if (report.ok && olderThan(report.version ?? '', MIN_CLI) === undefined) throw new Error(`the breakrocks CLI does not tell its version (${report.version ?? 'none'}), this kit needs ${MIN_CLI} or later, the loop does not start`);
  if (!report.ok) throw new Error(`breakrocks doctor failed${agent ? ` for the agent "${agent}"` : ''}, the loop does not start:\n  ${doctorFailures(report).join('\n  ')}\nFix it, then check with: breakrocks doctor${agent ? ` --agent ${agent}` : ''}`);
  return report;
}
