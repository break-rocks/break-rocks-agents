// The example drafts keep to the format of the visit draft (breakrocks.visit-draft/1) and to the limits the Break Rocks
// CLI checks (experiences visit build, then the experience template of visit/1): fields, 1 to 30 days and stages,
// texts in visible characters (title 100, instruction 500, notes 200), English always given.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', 'examples');
const TOP = ['format', 'name', 'owner', 'language', 'bounds', 'days', 'order', 'title', 'instruction', 'warnings', 'stages'];
const STAGE = ['name', 'wikidata', 'placeId', 'key', 'note', 'optional', 'radiusMetres'];
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const visible = (s: string) => [...segmenter.segment(s)].length;

function textProblems(path: string, text: unknown, max: number, language?: string): string[] {
  if (!text || typeof text !== 'object') return [`${path}: not a text map`];
  const map = text as Record<string, string>;
  const out = Object.entries(map).filter(([, v]) => typeof v !== 'string' || visible(v) < 1 || visible(v) > max).map(([k]) => `${path}/${k}: 1 to ${max} visible characters`);
  if (!map.en) out.push(`${path}: no "en"`);
  if (language && !map[language]) out.push(`${path}: no "${language}"`);
  return out;
}

describe('the example drafts', () => {
  const examples = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it('are there', () => expect(examples.sort()).toEqual(['lisbon-2-hours', 'paris-5-days']));
  for (const name of examples) {
    it(`${name} is a visit draft within the limits`, () => {
      const d = JSON.parse(readFileSync(join(root, name, 'draft.json'), 'utf8')) as Record<string, unknown> & { stages: Record<string, unknown>[] };
      const language = d.language as string | undefined;
      const problems = [
        ...Object.keys(d).filter((k) => !TOP.includes(k)).map((k) => `/${k}: unknown`),
        ...(d.format === 'breakrocks.visit-draft/1' ? [] : ['/format']),
        ...(Number.isInteger(d.days) && (d.days as number) >= 1 && (d.days as number) <= 30 ? [] : ['/days']),
        ...(typeof d.bounds === 'string' && d.bounds.split(',').length === 4 ? [] : ['/bounds']),
        ...textProblems('/title', d.title, 100, language), ...textProblems('/instruction', d.instruction, 500, language),
        ...(d.stages.length >= 1 && d.stages.length <= 30 ? [] : ['/stages: 1 to 30']),
        ...d.stages.flatMap((s, n) => [
          ...Object.keys(s).filter((k) => !STAGE.includes(k)).map((k) => `/stages/${n}/${k}: unknown`),
          ...(typeof s.name === 'string' && s.name.length ? [] : [`/stages/${n}/name`]),
          ...(s.note === undefined ? [] : textProblems(`/stages/${n}/note`, s.note, 200, language)),
          ...(s.wikidata === undefined || /^Q[1-9][0-9]*$/.test(String(s.wikidata)) ? [] : [`/stages/${n}/wikidata`]),
        ]),
      ];
      expect(problems).toEqual([]);
      // Within its box, as far as the names go: no duplicate stage.
      expect(new Set(d.stages.map((s) => s.name)).size).toBe(d.stages.length);
    });
  }
});

describe('the texts of the kit', () => {
  // The product is named Break Rocks in a sentence; its domain name appears only in an address (https://break.rocks).
  const kit = join(import.meta.dirname, '..');
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (['node_modules', 'dist'].includes(d.name) ? [] : d.isDirectory() ? files(join(dir, d.name)) : /\.(md|ts|json|yaml|toml|sh)$/.test(d.name) && d.name !== 'package-lock.json' ? [join(dir, d.name)] : []));
  it('never name the product by its domain name in a sentence', () => {
    const found = files(kit).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((line) => /(?<![/\w])break\.rocks(?![\w/.-]*\))/.test(line.replace(/https:\/\/break\.rocks\S*/g, ''))).map((line) => `${f}: ${line.trim()}`));
    expect(found).toEqual([]);
  });
});
