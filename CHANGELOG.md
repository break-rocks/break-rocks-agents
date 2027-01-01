# Changelog

All notable changes of the agent kits, newest first ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/)).

## Unreleased

### Added

- `visit-routes` 0.1.0 (prototype): a visit route planned by your own AI and kept as a private visit experience.
  `breakrocks-visit-routes plan` runs your AI (Claude Code, Codex, Ollama, or any command) on the prompt of
  `breakrocks experiences visit prompt`, builds the draft with `breakrocks experiences visit build` (each stage found
  on the map, never guessed: an ambiguous one is your choice in the terminal), and creates it, private, only after
  your yes. The instructions for an AI with the MCP server of the CLI (`prompts/agent.md`), integrations for Claude,
  ChatGPT and Codex, a local model and a shell script, and two examples (Paris in 5 days, a 2-hour walk in Lisbon).
  Needs the Break Rocks CLI 0.69.0 or later.
