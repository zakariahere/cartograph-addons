---
name: adk-design
description: Design and review agents built on Google's Agent Development Kit (ADK 2.x) with Cartograph, in ADK's own words (App, Runner, LlmAgent, Workflow, FunctionNode, RequestInput, AgentTool, McpToolset, session, memory and artifact services, state with output_key). Use when modelling an ADK agent, reviewing one, or writing its agent.py from a design.
---

# ADK design with Cartograph

The diagram is the agent.py read aloud. Use ADK's names and nothing else. For agents on another
framework, or a design that has not picked one, use the `agents` add-on and `agent-design`.

The workspace's `cartograph.json` enables it with `"adk": {}`; give it `effects`, `reads` and
`triggers` (full kinds of other add-ons) to let tools land as commands or topics and apps wake on events.

1. Start from an `app` with one `root_agent`, and its Runner's services: a deployed App gets
   `VertexAiSessionService` or `DatabaseSessionService`, never in-memory, and `GcsArtifactService`
   for files. Say `deploy` and `instances`.
2. Prefer a `workflow` over SequentialAgent, ParallelAgent and LoopAgent (deprecated in 2.x). Wire
   `start` to the first node, `edge` between nodes, `route` on edges out of a `function_node` that
   lists the `routes` it emits. Only the node right after START may be `mode: chat`.
3. Every `llm_agent` gets a `model` (or sits under an LlmAgent that has one) and, when a parent may
   transfer to it, a `description`.
4. Write state down: `output-key` on the agent that produces a value, `reads-state` on the one whose
   instruction templates it (`key?` when it may be missing). Parallel branches write different keys.
   `app:` is everyone's, `user:` one user's, `temp:` this invocation's.
5. Every tool says its `effect`. Irreversible ones get `require-confirmation: true`, or the agent a
   `before_tool_callback`, or the App a plugin with `guards-tools`. google_search and code
   execution stand alone on their agent: wrap them in an `agent_tool`.
6. Give `mcp_toolset` a `tool-filter`, models and tools a `timeout`. A `ReflectAndRetryToolPlugin`
   with `max-retries` retries every tool: make writes `idempotent` or the lens says why not.
7. Run `model_validate`, fix errors, then `adk_python` for the skeleton. Report what the rules said
   and what you left as a decision for the person.
