# Any MCP client

The kit needs no server of its own: the break.rocks CLI is the MCP server (`breakrocks mcp`), with the tools
`breakrocks_experiences_visit_prompt`, `breakrocks_experiences_visit_build` and `breakrocks_map_places_search`, and the
MCP prompt `visit-route-prompt` (English or French). Give your AI [`../../prompts/agent.md`](../../prompts/agent.md)
as its instructions.

- Claude Code: `claude mcp add breakrocks -- breakrocks mcp --work-dir ~/visit-routes`, then
  `claude "Plan Paris in 5 days: monuments and museums, in French (prompts/agent.md)."`
- Claude Desktop: [`claude_desktop_config.json`](claude_desktop_config.json); paste `prompts/agent.md` into the
  instructions of a project.
- Codex: [`codex-config.toml`](codex-config.toml), then `codex "Plan a 2-hour walk in Lisbon (prompts/agent.md)."`
- Cursor, Hermes and the others: the same command and arguments in their MCP settings.

The visit draft is passed to `breakrocks_experiences_visit_build` as JSON text (`draft`), so the client needs no file
access; `--work-dir` is only for the clients that prefer files. The build creates only with `"yes": true`, which the
instructions give only after the person's yes.
