# @cartograph/addon-langchain

The LangChain family for Cartograph, in its own words. LangChain: `create_agent`, chat models, `@tool`, middleware, `MCPAdapter`, retrievers. LangGraph: `StateGraph`, nodes, conditional edges, `Send`, `Command(goto)`, `interrupt()`, checkpointers and stores. Deep Agents: `create_deep_agent`, subagents (compiled and async too), backends, filesystem permissions. LangSmith: Agent Server deployments, tracing projects, datasets, evaluators. Twenty-six rules, an overlay for routes, channels and pauses, `langchain_python` (agent.py, langgraph.json and evals.py skeletons from the design) and a reliability lens adapter.

An add-on for [Cartograph](https://github.com/zakariahere/cartograph). Install it next to the server and name it in your workspace's `cartograph.json`:

```json
{ "addons": { "langchain": {} } }
```

See [the design notes](https://github.com/zakariahere/cartograph-addons/blob/main/docs/langchain.md) for the kinds, the rules and a sample.
