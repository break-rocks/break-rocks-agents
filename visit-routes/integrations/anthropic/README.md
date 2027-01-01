# Claude

Three ways, from the simplest.

1. **The kit, with Claude Code as the runner** (Claude writes the draft; the kit and the CLI do the rest):

   ```sh
   breakrocks-visit-routes plan --runner claude --language fr --days 5 \
     --request "Paris en 5 jours : monuments, musées, un marché pour déjeuner" \
     --bounds 48.815,2.224,48.902,2.470
   ```

   The kit runs `claude -p <prompt>` (no shell) and reads the JSON it answers.

2. **Claude Code or Claude Desktop with the MCP server of the CLI**: see [`../mcp/`](../mcp/). Claude follows
   [`prompts/agent.md`](../../prompts/agent.md), asks you about each ambiguous stage and creates the visit experience
   after your yes.

3. **By hand, in any Claude chat**: `breakrocks experiences visit prompt --request "…" --language fr --out prompt.md`,
   paste the prompt, save the answer as `draft.json`, then `breakrocks experiences visit build draft.json`, then the
   same with `--yes`.

What Claude costs is yours: the platform's visit generator is not used.
