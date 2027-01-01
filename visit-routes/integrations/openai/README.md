# ChatGPT and Codex

- **Codex CLI as the runner of the kit**:

  ```sh
  breakrocks-visit-routes plan --runner codex --days 1 \
    --request "A 2-hour walk in Lisbon: the cathedral, viewpoints, the castle" \
    --bounds 38.705,-9.140,38.720,-9.125
  ```

  The kit runs `codex exec --skip-git-repo-check -s read-only <prompt>`: Codex only writes the draft, in a read-only
  sandbox.

- **Codex with the MCP server of the CLI**: [`../mcp/codex-config.toml`](../mcp/codex-config.toml), then
  `codex "Plan a 2-hour walk in Lisbon (prompts/agent.md)"`.

- **ChatGPT** (the app or the web): `breakrocks experiences visit prompt --request "…" --out prompt.md`, paste it,
  save the answer as `draft.json`, then `breakrocks experiences visit build draft.json` and, when every stage is on
  the map, `breakrocks experiences visit build draft.json --yes`.

- **The OpenAI API, or any compatible endpoint**: `--runner custom --runner-template "<your command> {prompt}"`, a
  command of yours that prints the answer of the model. Its key stays in your environment, never in a file of the kit.
