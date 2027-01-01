# A local model

Nothing leaves your machine but the searches of the map and the visit experience itself.

```sh
ollama pull llama3.1
breakrocks-visit-routes plan --runner ollama --model llama3.1 --days 1 \
  --request "A 2-hour walk in Lisbon: the cathedral, viewpoints, the castle" \
  --bounds 38.705,-9.140,38.720,-9.125
```

The kit runs `ollama run <model> <prompt>`. Any other local runner works with a template that prints only the
answer, for instance llama.cpp (its options depend on its version):

```sh
breakrocks-visit-routes plan --runner custom \
  --runner-template "llama-cli -m /path/to/model.gguf -p {prompt}" \
  --request "…"
```

A small model often writes names a map does not know, or approximate ones: they come back as ambiguous or not found,
and you choose. Models of 8 billion parameters or more, or a model that knows the city, do better; the kit never
lets the model choose a place for you.
