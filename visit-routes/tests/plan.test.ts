import { describe, expect, it } from 'vitest';
import { draftOf, renderTemplate } from '../src/ai.js';
import { plan, type Io, type PlanOptions } from '../src/plan.js';

const DRAFT = {
  format: 'breakrocks.visit-draft/1', language: 'fr', bounds: '38.70,-9.15,38.73,-9.12', days: 1,
  title: { fr: "L'Alfama vue d'en haut", en: 'Alfama from above' }, instruction: { fr: 'Deux heures.', en: 'Two hours.' },
  stages: [{ name: 'Sé de Lisboa' }, { name: 'Miradouro da Graça' }],
};
const found = { stage: 0, name: 'Sé de Lisboa', status: 'found', place: { id: 'overture:se', name: 'Sé de Lisboa' } };
const ambiguous = { stage: 1, name: 'Miradouro da Graça', status: 'ambiguous', reason: '2 places', candidates: [{ id: 'overture:graca-1', name: 'Miradouro da Graça', kind: 'tourism:viewpoint' }, { id: 'overture:graca-2', name: 'Miradouro da Graça', kind: 'amenity:cafe' }] };

/** A fake breakrocks CLI and AI: [builds] answered in turn to experiences visit build; every argv kept. */
function fakeIo(builds: unknown[], answers: string[] | undefined, aiAnswer = JSON.stringify(DRAFT)) {
  const calls: string[][] = [];
  const files: Record<string, string> = {};
  const lines: string[] = [];
  const io: Io = {
    exec: async (argv) => {
      calls.push(argv);
      if (argv[0] === 'claude' || argv[0] === 'ollama') return { code: 0, stdout: aiAnswer, stderr: '' };
      if (argv.slice(1, 4).join(' ') === 'experiences visit prompt') return { code: 0, stdout: JSON.stringify({ prompt: 'THE PROMPT', language: 'fr' }), stderr: '' };
      if (argv.slice(1, 4).join(' ') === 'experiences visit build') {
        const next = builds.shift() as { result: string };
        return { code: next.result === 'checked' || next.result === 'created' ? 0 : 1, stdout: JSON.stringify(next), stderr: '' };
      }
      throw new Error(`unexpected ${argv.join(' ')}`);
    },
    print: (line) => lines.push(line),
    write: (path, text) => { files[path] = text; },
    ...(answers ? { ask: async () => answers.shift() ?? '' } : {}),
  };
  return { io, calls, files, lines };
}
const options = (over: Partial<PlanOptions> = {}): PlanOptions => ({ request: 'Deux heures à Lisbonne', language: 'fr', runner: 'claude', breakrocks: 'breakrocks', draftFile: 'draft.json', yes: false, rounds: 3, ...over });

describe('the visit routes agent', () => {
  it('asks the AI with the prompt of the CLI, builds, and creates only once the person says yes, private', async () => {
    const { io, calls, files } = fakeIo([
      { result: 'checked', resolved: 1, total: 1, stages: [found] },
      { result: 'created', resolved: 1, total: 1, stages: [found], experience: { address: '@alice*alfama', id: 'eu-1', visibility: 'PRIVATE' } },
    ], ['y']);
    const out = await plan(io, options({ agent: 'guide', days: 1 }));
    expect(out).toEqual({ status: 'created', draftFile: 'draft.json', address: '@alice*alfama', id: 'eu-1' });
    expect(calls[0]).toEqual(['breakrocks', 'experiences', 'visit', 'prompt', '--request', 'Deux heures à Lisbonne', '--language', 'fr', '--days', '1', '--agent', 'guide', '--json']);
    expect(calls[1]).toEqual(['claude', '-p', 'THE PROMPT']);
    expect(calls[2]).toEqual(['breakrocks', 'experiences', 'visit', 'build', 'draft.json', '--agent', 'guide', '--json']);
    expect(calls[3]).toEqual(['breakrocks', 'experiences', 'visit', 'build', 'draft.json', '--yes', '--agent', 'guide', '--json']);
    expect(JSON.parse(files['draft.json']!)).toEqual(DRAFT);
    // Never a visibility: publishing is the person's own gesture.
    expect(calls.flat()).not.toContain('--visibility');
  });

  it('shows the person what would be created, its address and each place of the map, before asking', async () => {
    const { io, lines } = fakeIo([
      { result: 'checked', resolved: 1, total: 1, stages: [found], experience: { address: '%paris*alfama', visibility: 'PRIVATE' } },
    ], ['n']);
    expect((await plan(io, options())).status).toBe('checked');
    const text = lines.join('\n');
    expect(text).toContain('Would create %paris*alfama, PRIVATE, with 1 stage:');
    expect(text).toContain('  1. Sé de Lisboa: Sé de Lisboa [overture:se]');
  });

  it('never lets the AI choose a place: a placeId in its answer is taken out before the map is searched', async () => {
    const withIds = { ...DRAFT, stages: [{ name: 'Sé de Lisboa' }, { name: 'Miradouro da Graça', placeId: 'overture:graca-2' }] };
    const { io, files } = fakeIo([{ result: 'unresolved', resolved: 1, total: 2, stages: [found, ambiguous] }], undefined, JSON.stringify(withIds));
    expect((await plan(io, options())).status).toBe('stopped');
    expect(JSON.parse(files['draft.json']!).stages).toEqual([{ name: 'Sé de Lisboa' }, { name: 'Miradouro da Graça' }]);
  });

  it('creates nothing when the person says no, or without a terminal and without --yes', async () => {
    const no = fakeIo([{ result: 'checked', resolved: 1, total: 1, stages: [found] }], ['n']);
    expect((await plan(no.io, options())).status).toBe('checked');
    expect(no.calls.some((c) => c.includes('--yes'))).toBe(false);
    const none = fakeIo([{ result: 'checked', resolved: 1, total: 1, stages: [found] }], undefined);
    expect((await plan(none.io, options())).status).toBe('checked');
    expect(none.calls.some((c) => c.includes('--yes'))).toBe(false);
  });

  it('lets the person choose an ambiguous stage, puts its placeId in the draft, and builds again', async () => {
    const { io, calls, files } = fakeIo([
      { result: 'unresolved', resolved: 1, total: 2, stages: [found, ambiguous] },
      { result: 'checked', resolved: 2, total: 2, stages: [found, { ...ambiguous, status: 'chosen', place: ambiguous.candidates[0] }] },
      { result: 'created', resolved: 2, total: 2, stages: [], experience: { address: '@alice*alfama', id: 'eu-1' } },
    ], ['1']);
    expect((await plan(io, options({ yes: true }))).status).toBe('created');
    expect(JSON.parse(files['draft.json']!).stages[1]).toEqual({ name: 'Miradouro da Graça', placeId: 'overture:graca-1' });
    expect(calls.filter((c) => c[3] === 'build')).toHaveLength(3);
  });

  it('never chooses for the person: without a terminal it stops with the candidates and their placeId', async () => {
    const { io, calls, lines } = fakeIo([{ result: 'unresolved', resolved: 1, total: 2, stages: [found, ambiguous] }], undefined);
    const out = await plan(io, options({ yes: true }));
    expect(out.status).toBe('stopped');
    expect(lines.join('\n')).toContain('placeId "overture:graca-2"');
    expect(calls.filter((c) => c[3] === 'build')).toHaveLength(1);
  });

  it('leaves a stage out on an empty answer, and renames one the map does not know', async () => {
    const { io, files } = fakeIo([
      { result: 'unresolved', resolved: 0, total: 2, stages: [{ stage: 0, name: 'Sé de Lisboa', status: 'not found' }, ambiguous] },
      { result: 'checked', resolved: 1, total: 1, stages: [found] },
    ], ['Sé Catedral de Lisboa', '']);
    expect((await plan(io, options())).status).toBe('checked');
    expect(JSON.parse(files['draft.json']!).stages).toEqual([{ name: 'Sé Catedral de Lisboa' }]);
  });

  it('stops and shows the problems of an invalid draft, and fails on an AI that exits with an error', async () => {
    const bad = fakeIo([{ result: 'invalid', resolved: 0, total: 0, stages: [], draftProblems: [{ path: '/openingHours', message: 'no field' }] }], undefined);
    expect(await plan(bad.io, options())).toMatchObject({ status: 'stopped' });
    expect(bad.lines.join('\n')).toContain('/openingHours: no field');
    const failing = fakeIo([], undefined);
    failing.io.exec = async (argv) => (argv[0] === 'claude' ? { code: 1, stdout: '', stderr: 'not signed in' } : { code: 0, stdout: JSON.stringify({ prompt: 'P' }), stderr: '' });
    expect(await plan(failing.io, options())).toMatchObject({ status: 'failed', why: expect.stringMatching(/exited 1: not signed in/) });
  });

  it('runs a local model through Ollama, and a refusal of the CLI is an error, never a success', async () => {
    const { io, calls } = fakeIo([{ error: { code: 'SIGN_IN_REQUIRED', message: 'sign in' } }], undefined);
    io.exec = ((inner) => async (argv: string[]) => (argv[3] === 'build' ? { code: 1, stdout: JSON.stringify({ error: { code: 'SIGN_IN_REQUIRED', message: 'sign in' } }), stderr: '' } : inner(argv)))(io.exec);
    await expect(plan(io, options({ runner: 'ollama', model: 'qwen2.5' }))).rejects.toThrow(/SIGN_IN_REQUIRED/);
    expect(calls[1]).toEqual(['ollama', 'run', 'qwen2.5', 'THE PROMPT']);
  });
});

describe('the AI answer', () => {
  it('is the JSON object, even inside a fence or with words around it', () => {
    expect(draftOf(JSON.stringify(DRAFT))).toEqual(DRAFT);
    expect(draftOf(`Here it is:\n\`\`\`json\n${JSON.stringify(DRAFT)}\n\`\`\`\nEnjoy.`)).toEqual(DRAFT);
    expect(draftOf(`Sure! ${JSON.stringify(DRAFT)} Bon voyage.`)).toEqual(DRAFT);
    expect(() => draftOf('I cannot help with that.')).toThrow(/no JSON object/);
  });
  it('comes from a template rendered word by word, never through a shell', () => {
    expect(renderTemplate('my-ai --model {model} --ask {prompt}', { prompt: 'a b; rm -rf /', model: 'm' })).toEqual(['my-ai', '--model', 'm', '--ask', 'a b; rm -rf /']);
    expect(() => renderTemplate('my-ai {other}', { prompt: 'p', model: 'm' })).toThrow(/Unknown placeholder/);
    expect(() => renderTemplate('my-ai', { prompt: 'p', model: 'm' })).toThrow(/must hold \{prompt\}/);
  });
});
