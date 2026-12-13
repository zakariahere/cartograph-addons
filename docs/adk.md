# Google ADK

An add-on that draws agents the way Google's Agent Development Kit (ADK 2.x) builds them. The
`agents` add-on is vendor-neutral on purpose; this one is the opposite. When a team has picked ADK,
its diagram should speak ADK: an `LlmAgent` box, not "an agent"; a `Workflow` with routes, not
arrows labelled "then"; `output_key` and `{key}` templates, not "passes context". Element kinds are
ADK classes, snake_cased. Edge kinds are the constructor arguments that wire them: `root_agent`,
`sub_agents`, `tools`, `model`, `plugins`, AgentTool's `agent`, a Workflow's `edges` and `START`.
Read the diagram aloud and it is the `agent.py`; `adk_python` writes that file.

The vocabulary was taken from adk.dev in December 2026 (ADK Python 2.x, with Go, TypeScript, Java
and Kotlin at 2.0).

## Kinds (`packages/adk`, id `adk`)

| Kind | ADK | Key props |
| --- | --- | --- |
| `app` | `App` and the `Runner` that serves it | `deploy`, `instances`, `users`, `exposed` (to_a2a, MCP, api_server), `streaming-mode`, `max-llm-calls` (500), `resumable`, `compaction`, `context-cache` |
| `llm_agent` | `LlmAgent` / `Agent` | `description`, `instruction`, `mode` (chat, single_turn, task), `output-key`, `output-schema`, `reads-state`, `include-contents`, `planner`, `code-executor`, `callbacks` |
| `workflow` | `Workflow`, the 2.x graph | wired with `start` and `edge` |
| `sequential_agent`, `parallel_agent`, `loop_agent` | the template workflows, deprecated in 2.x | `max-iterations` on the loop |
| `custom_agent` | a `BaseAgent` subclass | `writes-state` |
| `remote_a2a_agent` | `RemoteA2aAgent` | `agent-card`, `owner`, `use-legacy` (True by default), `timeout` |
| `function_node` | `FunctionNode` / `@node` | `routes` it emits, `rerun-on-resume`, `writes-state` |
| `request_input` | `RequestInput`: the graph waits for a person | `message`, `response-schema` |
| `llm` | a model string or `BaseLlm` | `class` (Gemini, Claude, AnthropicLlm, LiteLlm, ApigeeLlm), `model`, `timeout`, `retries`, `fallback` |
| `function_tool`, `long_running_function_tool` | `FunctionTool`, `LongRunningFunctionTool` | `effect` (required), `require-confirmation`, `escalates` (an exit_loop), `writes-state`, `idempotent` |
| `agent_tool` | `AgentTool` | `skip-summarization` |
| `built_in_tool` | `google_search`, `vertex_ai_search`, `url_context`, `load_memory`, `preload_memory`, `load_artifacts` | `bypass-multi-tools-limit` |
| `mcp_toolset`, `openapi_toolset`, `toolset` | `McpToolset`, `OpenAPIToolset`, any other `BaseToolset` | `connection`, `tool-filter`, `tool-count`, `effect`, `timeout` |
| `auth_credential` | `AuthCredential` with its scheme | `auth-type`, `per-user` |
| `plugin` | a `BasePlugin` on the App | `class`, `guards-tools`, `max-retries` |
| `session_service`, `memory_service`, `artifact_service` | the Runner's services | `class` (InMemory*, Database*, VertexAi*, Gcs*, File*) |
| `eval_set` | an `.evalset.json` that `adk eval` runs | `file`, `criteria` |

Edges: `root_agent` (app to agent), `sub_agents` (with `order`), `tools`, `model`, `agent`
(AgentTool to its agent), `start` (Workflow to its first nodes; several fan out), `edge` (node to
node, with `route` or `default`), `plugins`, `service` (app to its services), `auth_config`,
`evaluates`. With bridges in `cartograph.json`, `lands_as`, `reads_from` and `woken_by` reach other
add-ons' kinds, as in the `agents` add-on.

## Rules

| Rule | Catches |
| --- | --- |
| `adk.root-agent` | an App with no root_agent, or two |
| `adk.single-parent` | an agent in two `sub_agents` lists: ADK raises ValueError |
| `adk.shape` | a Sequential or Parallel agent with one step, a Loop over nothing, a Workflow with no START, an AgentTool without its agent |
| `adk.no-model` | an LlmAgent with no model and no LlmAgent ancestor that has one: it runs on whatever the default is |
| `adk.built-in-tool-alone` | google_search, vertex_ai_search or BuiltInCodeExecutor next to other tools, or inside a sub-agent, without `bypass_multi_tools_limit` |
| `adk.loop-exit` | a LoopAgent with no max_iterations: an error with nothing that escalates, a warning when only the model's exit_loop stops it |
| `adk.template-workflow` | SequentialAgent, ParallelAgent and LoopAgent, with the Workflow that replaces each |
| `adk.state-unwritten` | an instruction that reads `{key}` nothing writes: KeyError at run time (`{key?}` is fine; `user:` and `app:` keys may be seeded elsewhere) |
| `adk.parallel-state-clash` | two branches of a ParallelAgent, or of a START fan-out, writing the same key |
| `adk.shared-state` | an `app:` key written in a multi-user App: every user reads it |
| `adk.ephemeral-services` | a deployed App on in-memory sessions (an error when it has several instances), artifacts or memory |
| `adk.unconfirmed-irreversible` | an irreversible tool with no `require_confirmation`, no `before_tool_callback` and no guarding plugin |
| `adk.transfer-description` | a sub-agent of an LlmAgent with no description: transfer_to_agent picks by description |
| `adk.tool-overload` | more than 20 tools on one agent, counting a toolset's tools unless `tool_filter` narrows it |
| `adk.graph-shape` | an edge on a route its node never emits, an emitted route with no edge, a chat-mode agent that is not right after START |
| `adk.a2a-legacy` | a RemoteA2aAgent still on `use_legacy=True` |

## The overlay and the lens

A box cannot show which route fires an edge or how state moves. The ADK overlay badges each
Workflow edge with its route, each writer with `→ key` and each reader with `{key}` (red when nothing
writes it), FunctionNodes with the routes they emit, and tools that ask first.

The reliability adapter maps model calls, toolsets, A2A agents and the session service as calls,
and sub-agents, AgentTools and Workflow edges as in-process handoffs, so a flow starts at the App.
It knows what ADK does by default: OpenAPIToolset waits 600s, ReflectAndRetryToolPlugin retries
every tool call of the App (which the lens then checks against each tool's `effect`), agents run
as many instances as their App, and the Vertex AI and GCS services keep their data on Google's
side while the in-memory ones keep one copy.

## `adk_python`

Writes the design as an `agent.py` skeleton: imports, FunctionTools (with `require_confirmation`),
toolsets, LlmAgents in dependency order, Workflows with their edges breadth first from START and
routes as dicts, the App with its plugins and the Runner with its services, `to_a2a` when the App
is exposed. Bodies are TODOs. It is a first commit, not a build step: the design keeps the
structure and the code keeps the behaviour. Import paths follow the ADK Python docs; check them
against the version you pin.

## The sample

[`examples/adk`](../examples/adk) is a workspace with one model, `repair-concierge`: a fictional
retailer's repair desk on Agent Runtime. A Workflow greets the customer, a FunctionNode triages by
route (screen, battery, water damage), a ParallelAgent prices parts and labour, a LoopAgent runs
battery diagnostics until exit_loop, a RequestInput waits for photos, an assessor can hand over
to a partner over A2A, and a payout agent on Claude refunds (after asking), sends vouchers (without
asking) and books a courier through an MCP toolset. Eleven findings are planted, and the lens
shows ReflectAndRetryToolPlugin retrying an irreversible refund. The snapshot is written by
`packages/adk/test/sample.ts` (`UPDATE=1 npm test` rewrites it).

To look at it in the live view, from this repo with the host built in `.host/`:

```
node scripts/host.mjs main; npm install; npm run build; cd .host; node scripts/build.mjs; cd ..
CARTOGRAPH_WORKSPACE_ADDONS=1 node .host/dist/cartograph.mjs --root examples/adk --ui-only --open
```

## Not here yet

An importer that reads an `agent.py` back into the model; Go, TypeScript and Java exports; the
2.x Task API and dynamic workflows as their own kinds (a dynamic workflow is a FunctionNode for
now); evaluation criteria checked against the agent's tools.
