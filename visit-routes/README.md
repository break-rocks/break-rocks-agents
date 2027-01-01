# Visit routes agent kit

A prototype kit to plan **visit routes** on [Break Rocks](https://break.rocks) with **your own AI**: "Paris in 5 days:
monuments, museums", "a 2-hour walk in Lisbon". Your AI writes the plan; the Break Rocks CLI finds every stage on the
map of the platform, checks it, and, once you say yes, keeps it as a **private visit experience** of yours. You
publish it yourself, when you want, after the experience check of the platform.

| Part | Who | What |
|---|---|---|
| your AI (Claude, ChatGPT or Codex, a local model) | follows the prompt of `breakrocks experiences visit prompt` | writes a visit draft: a title, an instruction, the days, the stages by name, short notes |
| `breakrocks experiences visit build` (the Break Rocks CLI, 0.69 or later) | the map and the platform | finds each stage with the places search, lists what you must choose, checks, and creates with `--yes`, private |
| `breakrocks-visit-routes` (this kit, optional) | a small runner, no AI of its own | runs your AI, asks you about ambiguous stages in the terminal, asks before creating |

Status: **prototype**. Read [Limits](#limits) first.

## Quick start

```sh
npm i -g breakrocks && breakrocks login          # or: a delegated agent, below
git clone https://github.com/break-rocks/break-rocks-agents && cd break-rocks-agents/visit-routes && npm ci && npm run build
node dist/index.js plan --runner claude --language fr --days 5 \
  --request "Paris en 5 jours : monuments, musées, un marché pour déjeuner" \
  --bounds 48.815,2.224,48.902,2.470
```

What happens:

1. `breakrocks experiences visit prompt` writes the prompt (its rules: real points of interest named as a map writes
   them, your AI's own words, notes of 200 characters at most, no opening hours, prices or bookings promised, honest
   warnings).
2. Your AI answers a visit draft (`breakrocks.visit-draft/1`), saved as `visit-draft.json`.
3. `breakrocks experiences visit build visit-draft.json` searches each stage on the map: **found** when exactly one
   point of interest of that name lies in the area; **ambiguous** or **not found** otherwise. The kit shows you the
   candidates and you choose (a number), rename, or leave the stage out; it never chooses for you.
4. Once every stage is on the map, the platform checks the visit experience (a dry run: nothing is created).
5. `Create this visit experience, private? [y/N]`: with yes (or `--yes`), it is created, private.

Without a terminal (cron, CI), an ambiguous stage stops the run with the candidates and their `placeId`: set it in
the draft and build it again.

## Without the kit

The CLI alone does everything; the kit only saves you the copy and paste:

```sh
breakrocks experiences visit prompt --request "A 2-hour walk in Lisbon" --bounds 38.705,-9.140,38.720,-9.125 --out prompt.md
# give prompt.md to your AI, save its answer as draft.json
breakrocks experiences visit build draft.json          # dry run: the stages on the map, the check
breakrocks experiences visit build draft.json --yes    # creates it, private
```

Or with an MCP client (Claude Code, Claude Desktop, Codex, Cursor): the CLI is the MCP server and
[`prompts/agent.md`](prompts/agent.md) the instructions of your AI; see [`integrations/mcp/`](integrations/mcp/).

## Examples

| Example | Request | Draft |
|---|---|---|
| [`paris-5-days`](examples/paris-5-days/) | Paris in 5 days: monuments, museums, a market, in French | 20 stages, 4 a day, French and English |
| [`lisbon-2-hours`](examples/lisbon-2-hours/) | A 2-hour walk in Lisbon: the cathedral, viewpoints, the castle | 4 stages in a strict order, English |

Build one as it is: `breakrocks experiences visit build examples/lisbon-2-hours/draft.json`.

Integrations: [Claude](integrations/anthropic/), [ChatGPT and Codex](integrations/openai/),
[a local model](integrations/ollama/) (Ollama, llama.cpp), [any MCP client](integrations/mcp/), [a shell
script](integrations/shell/plan.sh).

## Options

```
breakrocks-visit-routes plan --request "<what>" [--area <text>] [--bounds <s,w,n,e>] [--days <n>] [--stages <n>]
  [--language en|fr] [--runner claude|codex|ollama|custom] [--runner-template "<cmd {prompt}>"] [--model <name>]
  [--agent <local agent>] [--env dev|staging|prod] [--breakrocks <cmd>] [--draft <file>] [--rounds <n>] [--yes]
```

Runner templates (rendered word by word, never through a shell; `{prompt}` and `{model}`):

```
claude: claude -p {prompt}
codex:  codex exec --skip-git-repo-check -s read-only {prompt}
ollama: ollama run {model} {prompt}
```

## Permissions

- **Who acts**: you, with your own sign-in (`breakrocks login`), or a **delegated agent** of yours
  (`breakrocks agents create guide --interactions post`, then `--agent guide`): it creates the visit experience for
  you, with the Automated mark, and can never make it public. It needs the agent right `post` (which covers the
  experiences) and no other.
- **What it does**: reads the map (one places search per stage, 10 places at most each, one at a time; 30 stages at
  most), checks the document (writes nothing), creates one private visit experience after your yes.
- **What it never does**: publish; choose a place for you; call the visit generator of the platform.
- **Tokens and keys**: those of your AI stay in its own configuration; the breakrocks session stays in the CLI (the
  key of a local agent in the system keychain). The kit writes no secret anywhere.

## Costs

- Your AI: what your provider charges for one prompt of about 3,000 tokens and an answer of 1,000 to 3,000; a local
  model costs nothing but your machine.
- The platform: the searches and the check count in the usual limits of your account (a delegated agent, in its own
  quota); an account creates 20 experiences a day at most (`EXPERIENCE_RATE_LIMITED` beyond, with the time it opens
  again).

## Development

```sh
npm ci && npm run lint && npm run typecheck && npm test && npm run build
```

Dependencies: none at run time (Node's own modules); the development ones pinned, as old as those of the news kit.

## Limits

- The places search of the map serves no Wikidata id yet: a `wikidata` in the draft is shown beside the stage to help
  you choose, never used to decide.
- A stage is found only by the same name (accents, case and punctuation aside) or its local name: an AI that writes
  "Louvre" for "Musée du Louvre" gets a choice to make, by design.
- The draft has no field for a day: the example writes "Day 1" in the notes, the order of the stages does the rest.
- On Windows, pass the CLI as a program (`--breakrocks breakrocks.exe`, the standalone build): a `.cmd` shim is not
  run without a shell.
- Opening hours, prices and accessibility are never written: check them before you go.
