---
name: langchain-design
description: Design and review agents built on LangChain, LangGraph, Deep Agents (deepagents) or LangSmith with Cartograph, in the framework's own words (create_agent, create_deep_agent, StateGraph, nodes, conditional edges, Send, Command, interrupt, middleware, subagents, backends, checkpointers, stores, Agent Server, datasets, evaluators). Use when modelling such an agent, reviewing one, or writing its agent.py and langgraph.json from a design.
---

# LangChain, LangGraph, Deep Agents and LangSmith design with Cartograph

The diagram is the agent.py read aloud. Use the framework's names and nothing else. For Google's ADK
use `adk-design`; for a design that has not picked a framework, the `agents` add-on and `agent-design`.

The workspace's `cartograph.json` enables it with `"langchain": {}`; give it `effects`, `reads` and
`triggers` (full kinds of other add-ons) to let tools land as commands or topics and deployments wake on events.

1. Pick the smallest thing that works. `agent` (create_agent): a model and tools in a loop.
   `state_graph`: when you know the steps, or a person decides in the middle. `deep_agent`: long tasks
   that need files, planning and `subagents`. An agent can be a node of a graph.
2. Start from a `deployment` and say its `target`. On an Agent Server (langgraph-dev, langsmith-cloud,
   hybrid, self-hosted, standalone) never link a checkpointer or store to the graph: the server injects
   them. Draw them from the deployment with class `agent-server`. On `own-service`, bring a `PostgresSaver`.
   Self-hosted and standalone servers need `auth: custom`.
3. Write the State down: `state: "messages:add_messages, plan, findings:operator.add"`, and what each
   `node` `writes`. A channel two branches or a `send` write at once needs a reducer. A channel the State
   does not list is dropped without an error.
4. Choose the next step in one place per node: only `edge`, only `conditional_edge` with a `route`, or only
   `goto`. Mixed, they all run. Every cycle needs a route out: `end` points back at the graph.
5. Every tool says its `effect`. Irreversible ones go in `interrupt-on` (deep agents and subagents) or a
   `HumanInTheLoopMiddleware`. In a graph, ask in one node (`interrupt`) and act in the next: a node starts
   again from its first line on resume and on every retry.
6. Give each deployed agent a `ModelCallLimitMiddleware`, and `ToolErrorMiddleware` so a failing tool does not
   end the run. List the `tools` a `ToolRetryMiddleware` covers: with no list it retries all of them, the
   irreversible ones too.
7. Deep agents: files that stay go in a `StoreBackend` with `namespace: user`; shared ones get a `permission`
   that denies writes. No `LocalShellBackend` or `FilesystemBackend` on a server. A subagent does not inherit
   middleware or skills, and its own permissions replace its parent's.
8. Trace the deployment to a `tracing_project` and score it: a `dataset` with an `experiment` before a release,
   reference-free `evaluators` on live runs.
9. Run `model_validate`, fix errors, then `langchain_python` for agent.py, langgraph.json and evals.py. Report
   what the rules said and what you left as a decision for the person.
