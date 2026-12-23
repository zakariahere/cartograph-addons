# LangChain, LangGraph, Deep Agents and LangSmith

An add-on that draws agents the way the LangChain family builds them. Like the [ADK one](adk.md), it
speaks the framework's own language: a `StateGraph` with conditional edges and a `Send`, not boxes
and arrows labelled "then"; a deep agent with a `CompositeBackend` and `interrupt_on`, not "an agent
with memory and some approvals". Read the diagram aloud and it is the `agent.py`;
`langchain_python` writes that file.

It is one add-on, not four, because it is one stack: `create_deep_agent` is a harness on
`create_agent`, `create_agent` compiles to a LangGraph graph, and LangSmith deploys, traces and
evaluates graphs. Split up, every one of those joins would need a bridge.

The vocabulary was taken from docs.langchain.com in December 2026, and the behaviour the rules rely
on was checked by running langchain 1.7, langgraph 1.3 and deepagents 0.7 (Python).

## Kinds (`packages/langchain`, id `langchain`)

| Kind | In the framework | Key props |
| --- | --- | --- |
| `deployment` | an Agent Server and its `langgraph.json`, or your own service | `target` (local, langgraph-dev, langsmith-cloud, hybrid, self-hosted, standalone, own-service), `instances`, `users`, `auth`, `multitask-strategy`, `cron` |
| `agent` | `create_agent` | `system-prompt`, `response-format`, `recursion-limit` |
| `deep_agent` | `create_deep_agent` | the same, plus `interrupt-on`, `skills`, `memory` |
| `state_graph` | `StateGraph` | `state`: its channels, `name:reducer` when they have one |
| `node` | a node function | `writes`, `effect`, `idempotent`, `interrupt`, `async`, `timeout`, `max-attempts`, `error-handler`, `defer` |
| `remote_graph` | `RemoteGraph` | `graph-id`, `url`, `owner`, `timeout`, `effect` |
| `subagent`, `compiled_subagent`, `async_subagent` | `SubAgent`, `CompiledSubAgent`, `AsyncSubAgent` | `description`, `mode` (isolated, fork), `interrupt-on`, `skills`; `url`, `update-strategy` on the async one |
| `backend` | where a deep agent's files live | `class` (StateBackend, StoreBackend, FilesystemBackend, LocalShellBackend, CompositeBackend, sandboxes), `namespace`, `virtual-mode` |
| `permission` | `FilesystemPermission` | `operations`, `paths`, `mode` (allow, deny, interrupt) |
| `chat_model` | `init_chat_model` | `model` (`provider:name`), `timeout`, `max-retries` |
| `tool` | `@tool` | `effect` (required), `idempotent`, `interrupt`, `handles-errors`, `return-direct`, `timeout` |
| `mcp_adapter` | `MCPAdapter`, or the older `MultiServerMCPClient` | `target`, `tools` it keeps, `tool-count`, `effect`, `timeout` |
| `middleware` | any prebuilt middleware, or your own | `class`, `interrupt-on`, `tools`, `run-limit`, `thread-limit`, `max-retries`, `on-failure`, `execution-policy`, `guards-tools` |
| `vector_store` | what a retriever searches | `class`, `embeddings`, `k` |
| `checkpointer`, `store` | LangGraph persistence | `class`; `agent-server` is the one an Agent Server injects |
| `tracing_project`, `dataset`, `evaluator` | LangSmith | `sampling-rate`, `masking`; `examples`; `type`, `feedback-key`, `needs-reference` |

Edges in a graph: `start`, `edge` (add_edge), `conditional_edge` (with `route`), `send`, `goto`
(`Command(goto)`, a handoff when it leaves an agent) and `end`, which points back at the graph.
Edges around it: `graphs`, `model`, `tools`, `uses_middleware`, `subagents`, `runnable`,
`uses_backend`, `routes` (a CompositeBackend's), `permissions`, `persistence`, `retriever`,
`traces_to`, `experiment`, `evaluators`. With bridges in `cartograph.json`, `lands_as`,
`reads_from` and `woken_by` reach other add-ons' kinds, as in the `agents` add-on.

## Rules

| Rule | Catches |
| --- | --- |
| `langchain.shape` | what a constructor requires and does not get: a runnable, a default backend, a namespace, a fallback model |
| `langchain.no-model` | `create_agent` without a model (an error), `create_deep_agent` on its deprecated default |
| `langchain.graph-shape` | no edge from START, a node nothing reaches, a cycle with no way out |
| `langchain.mixed-edges` | a plain edge next to a choice, or a `Command(goto)` next to any edge: both run |
| `langchain.undeclared-channel` | a node that writes a key the State does not declare: LangGraph drops it and raises nothing |
| `langchain.parallel-writes` | branches of a fork, or runs of a `Send`, that write one channel with no reducer: InvalidUpdateError |
| `langchain.sync-timeout` | a timeout on a sync node: refused at compile time |
| `langchain.rerun-side-effect` | a retried node, or one that calls `interrupt()`, that also changes something: it starts again from its first line |
| `langchain.needs-checkpointer` | an interrupt, `interrupt_on` or a thread limit with no checkpointer to resume from |
| `langchain.server-persistence` | a graph that brings its own checkpointer or store to an Agent Server |
| `langchain.ephemeral-persistence` | in-memory persistence in production, or SQLite with several instances |
| `langchain.ungated-irreversible` | an irreversible tool the model can call with nobody and nothing in between |
| `langchain.host-access` | LocalShellBackend, FilesystemBackend or a shell on HostExecutionPolicy, deployed |
| `langchain.shell-interrupt` | ShellToolMiddleware on an agent that pauses: its session does not survive |
| `langchain.shared-memory` | files every user shares and the agent can write |
| `langchain.permissions` | a rule an earlier one hides, a subagent's list that drops its parent's deny, permissions on a backend with a shell |
| `langchain.subagent-spec` | a subagent without a description, a fork with skills of its own |
| `langchain.async-subagent` | a co-deployed async subagent whose graph the server does not list |
| `langchain.uncapped-loop` | a deployed agent with no call limit and no lower recursion_limit: 9,999 steps |
| `langchain.tool-error` | tools whose exceptions end the run |
| `langchain.tool-overload` | more than 20 tools on one agent, unless something searches them |
| `langchain.double-texting` | `interrupt` or `rollback` over runs that do irreversible things |
| `langchain.open-server` | a self-hosted or standalone Agent Server with no authentication |
| `langchain.evaluator-reference` | an evaluator that needs a reference, or a second experiment, on live runs |
| `langchain.unobserved` | a deployment that is not traced, or never evaluated |
| `langchain.legacy-mcp` | langchain-mcp-adapters |

## The overlay and the lens

The overlay badges each conditional edge with its route, each `Send` with `× n`, each node with the
channels it updates (red when the State does not have them), CompositeBackend routes with their
prefix, and what asks a person first (red when it could never resume).

The reliability adapter maps model, tool, MCP and remote graph calls, vector stores and the
checkpointer as calls. Nodes, subagents and compiled graphs run in one process, so they are handoffs.
A flow starts at the deployment once its checkpointer is drawn. The adapter knows what the
framework does unasked: ToolRetryMiddleware retries every tool twice unless given a list (which the
lens then checks against each tool's `effect`), a node's RetryPolicy repeats every call in the node,
the Anthropic and OpenAI clients retry twice, MCPAdapter waits 300s, and ModelFallbackMiddleware is
a fallback.

## `langchain_python`

Writes the design as `agent.py` (imports, chat models, tools, middleware, agents, deep agents with
their subagents, backends and permissions, StateGraphs with typed State, routing functions and
handoff tools), the `langgraph.json` of each Agent Server deployment, and `evals.py` when a dataset
runs experiments. Bodies are TODOs. It is a first commit, not a build step: the design keeps the
structure and the code keeps the behaviour. An MCP server's tools load on import, which suits a
script; on an Agent Server, build that graph in an async factory.

## The sample

[`examples/langchain`](../examples/langchain) is a workspace with one model, `incident-desk`: a
fictional freight company's on-call desk. A StateGraph grades an alert, sends one investigator per
service with `Send`, hands the findings to a deep agent (a log reader, a commit historian and a
postmortem writer in the background as subagents; runbooks and team memory behind a
CompositeBackend), asks a person, then rolls the release back. Twelve findings are planted, and the
lens shows ToolRetryMiddleware paging people twice. The snapshot is written by
`packages/langchain/test/sample.ts` (`UPDATE=1 npm test` rewrites it).

To look at it in the live view, from this repo with the host built in `.host/`:

```
node scripts/host.mjs main; npm install; npm run build; cd .host; node scripts/build.mjs; cd ..
CARTOGRAPH_WORKSPACE_ADDONS=1 node .host/dist/cartograph.mjs --root examples/langchain --ui-only --open
```

## Not here yet

An importer that reads a compiled graph back into the model; a TypeScript export; LangSmith Managed
Agents (in beta), prompts and annotation queues; the functional API (`@entrypoint`, `@task`).
