// The person's own AI: a command template (Claude Code, Codex, a local model through Ollama, or any other) rendered
// into an argv, never through a shell, and the visit draft taken out of its answer.

export const TEMPLATES = {
  claude: 'claude -p {prompt}',
  codex: 'codex exec --skip-git-repo-check -s read-only {prompt}',
  ollama: 'ollama run {model} {prompt}',
} as const;
export type Runner = keyof typeof TEMPLATES | 'custom';
export const RUNNERS: Runner[] = ['claude', 'codex', 'ollama', 'custom'];
export const DEFAULT_LOCAL_MODEL = 'llama3.1';

/** A command line split into words, quotes and backslashes honoured, no shell. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let cur = '', quote: '"' | "'" | undefined, has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) { if (c === quote) quote = undefined; else if (c === '\\' && quote === '"' && i + 1 < line.length) cur += line[++i]; else cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (c === '\\' && i + 1 < line.length) { cur += line[++i]; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (quote) throw new Error(`Unclosed quote in: ${line}`);
  if (has || cur) out.push(cur);
  return out;
}

/** The argv of [template]: each word split first, then its {prompt} and {model} replaced, so a value stays one argument. */
export function renderTemplate(template: string, vars: { prompt: string; model: string }): string[] {
  const out = splitCommand(template).map((word) => word.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (k !== 'prompt' && k !== 'model') throw new Error(`Unknown placeholder {${k}} in the runner template (known: {prompt} {model})`);
    return vars[k];
  }));
  if (!out.length) throw new Error('Empty runner template');
  if (!template.includes('{prompt}')) throw new Error('The runner template must hold {prompt}');
  return out;
}

/**
 * The JSON object of an AI answer: the whole answer, or the one inside a Markdown fence, or from its first "{" to its
 * last "}" (a model that talks around it despite the prompt). Throws when none parses.
 */
export function draftOf(answer: string): Record<string, unknown> {
  const text = answer.replace(/^\uFEFF/, '').trim();
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text)?.[1];
  const braces = text.indexOf('{') >= 0 ? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1) : '';
  for (const candidate of [text, fenced, braces]) {
    if (!candidate) continue;
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* the next form is tried; none parsing is the error thrown below */ }
  }
  throw new Error(`The AI answered no JSON object (its first 200 characters: ${JSON.stringify(text.slice(0, 200))})`);
}
