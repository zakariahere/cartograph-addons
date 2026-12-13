import type { EdgeType, ElementType } from "@cartograph/core";
import { z } from "zod";

/**
 * Google's Agent Development Kit (ADK 2.x), in its own words. Element kinds are ADK classes
 * (LlmAgent, Workflow, FunctionNode, RequestInput, McpToolset, VertexAiSessionService...), snake_cased.
 * Edge kinds are the constructor arguments that wire them (root_agent, sub_agents, tools, model,
 * plugins, AgentTool's agent, a Workflow's edges), so a diagram reads like the agent.py it stands for.
 */
export const K = {
  app: "adk.app",
  llmAgent: "adk.llm_agent",
  workflow: "adk.workflow",
  sequential: "adk.sequential_agent",
  parallel: "adk.parallel_agent",
  loop: "adk.loop_agent",
  custom: "adk.custom_agent",
  remote: "adk.remote_a2a_agent",
  functionNode: "adk.function_node",
  requestInput: "adk.request_input",
  llm: "adk.llm",
  functionTool: "adk.function_tool",
  longRunning: "adk.long_running_function_tool",
  agentTool: "adk.agent_tool",
  builtIn: "adk.built_in_tool",
  mcp: "adk.mcp_toolset",
  openapi: "adk.openapi_toolset",
  toolset: "adk.toolset",
  credential: "adk.auth_credential",
  plugin: "adk.plugin",
  sessions: "adk.session_service",
  memory: "adk.memory_service",
  artifacts: "adk.artifact_service",
  evalSet: "adk.eval_set",
  // Edges: the arguments that wire them.
  rootAgent: "adk.root_agent",
  subAgents: "adk.sub_agents",
  tools: "adk.tools",
  model: "adk.model",
  agent: "adk.agent",
  start: "adk.start",
  edge: "adk.edge",
  plugins: "adk.plugins",
  service: "adk.service",
  authConfig: "adk.auth_config",
  evaluates: "adk.evaluates",
  landsAs: "adk.lands_as",
  readsFrom: "adk.reads_from",
  wokenBy: "adk.woken_by",
} as const;

/** Everything ADK runs as an agent: what root_agent, sub_agents and AgentTool may point at. */
export const AGENTS = [K.llmAgent, K.workflow, K.sequential, K.parallel, K.loop, K.custom, K.remote] as const;
/** SequentialAgent, ParallelAgent and LoopAgent: ADK calls them template workflows, superseded by Workflow in 2.x. */
export const TEMPLATE_WORKFLOWS = [K.sequential, K.parallel, K.loop] as const;
/** Agents that hold sub_agents. */
export const PARENTS = [K.llmAgent, K.sequential, K.parallel, K.loop, K.custom] as const;
/** What a Workflow's edges connect: agents used as nodes, FunctionNodes and RequestInput. */
export const NODES = [...AGENTS, K.functionNode, K.requestInput] as const;
/** What goes in an LlmAgent's tools list. */
export const TOOLS = [K.functionTool, K.longRunning, K.agentTool, K.builtIn, K.mcp, K.openapi, K.toolset] as const;
export const TOOLSETS = [K.mcp, K.openapi, K.toolset] as const;
export const SERVICES = [K.sessions, K.memory, K.artifacts] as const;

/** The callbacks ADK exposes, by their Python argument names. The first two are on every agent, the rest on LlmAgent. */
export const CALLBACKS = [
  "before_agent_callback",
  "after_agent_callback",
  "before_model_callback",
  "after_model_callback",
  "on_model_error_callback",
  "before_tool_callback",
  "after_tool_callback",
  "on_tool_error_callback",
] as const;

/** Built-in tools: the first two (and code execution) must be an agent's only tool unless bypass-multi-tools-limit is set. */
export const BUILT_IN = ["google_search", "vertex_ai_search", "url_context", "load_memory", "preload_memory", "load_artifacts"] as const;
export const SOLO_BUILT_IN: readonly string[] = ["google_search", "vertex_ai_search"];

/** RunConfig.max_llm_calls when nobody sets it. */
export const MAX_LLM_CALLS = 500;
/** OpenAPIToolset's RestApiTools call through httpx with this timeout. */
export const OPENAPI_TIMEOUT = "600s";

export const duration = z.string().regex(/^\d+(ms|s|m|h|d)$/, "use a duration like 500ms, 30s, 5m or 2h");

/** A comma-separated list, each item checked. */
const list = (ok: (s: string) => boolean, what: string) =>
  z.string().refine((v) => v.split(",").every((s) => ok(s.trim())), what);
export const listOf = (v: unknown): string[] =>
  typeof v === "string" ? v.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];

/** A state key, optionally with ADK's scope prefix: none (session), user:, app: or temp:. */
const STATE_KEY = /^((user|app|temp):)?[A-Za-z_][A-Za-z0-9_.]*$/;
const stateKeys = list((s) => STATE_KEY.test(s), "state keys, comma-separated, e.g. category, user:tier, temp:draft");
/** Keys an instruction reads: {key} must exist, {key?} may not. */
const readKeys = list((s) => STATE_KEY.test(s.replace(/\?$/, "")), "state keys an instruction reads, comma-separated; key? when optional");
const route = z.union([z.string(), z.number(), z.boolean()]);

const critical = z.boolean().default(false);
const effect = (fallback?: "read" | "write" | "irreversible") => {
  const e = z
    .enum(["read", "write", "irreversible"])
    .describe("What a call changes: read (nothing), write (state you can fix), irreversible (money moved, mail sent, data deleted).");
  return fallback ? e.default(fallback) : e;
};
const description = z.string().optional().describe("The agent's description: what a parent LlmAgent reads to decide whether to transfer to it.");
const writesState = stateKeys.optional().describe("State keys it writes through tool_context.state / ctx.state, comma-separated.");
const functionTool = {
  effect: effect(),
  "require-confirmation": z
    .boolean()
    .default(false)
    .describe("FunctionTool(require_confirmation=True), or a callable threshold: ADK pauses and asks (adk_request_confirmation) before the call."),
  idempotent: z.boolean().default(false).describe("True when calling it twice with the same input changes nothing more."),
  "writes-state": writesState,
  timeout: duration.optional(),
  impl: z.string().optional().describe("What it wraps, e.g. 'GET /orders/{id}' or a Python function."),
  critical,
};

export const elementTypes: ElementType[] = [
  {
    kind: K.app,
    doc:
      "An App (root_agent, plugins, events compaction, resumability, context cache) and the Runner that serves it with its " +
      "session, memory and artifact services. Deployed to Agent Runtime on Agent Platform, Cloud Run, GKE or any container.",
    props: z.object({
      deploy: z.enum(["local", "agent-runtime", "cloud-run", "gke", "container"]).default("local").describe("Where it runs: local is adk web / adk run."),
      instances: z.int().min(1).optional(),
      users: z.enum(["single", "many"]).default("many").describe("many: several end users, each with their own user_id."),
      exposed: z
        .enum(["none", "a2a", "mcp", "api-server"])
        .default("none")
        .describe("How others reach it: to_a2a() (agent card at /.well-known/agent-card.json), to_mcp_server, or adk api_server."),
      "streaming-mode": z.enum(["NONE", "SSE", "BIDI"]).default("NONE").describe("RunConfig.streaming_mode; BIDI is run_live."),
      "max-llm-calls": z.int().min(1).default(MAX_LLM_CALLS).describe("RunConfig.max_llm_calls: the run stops after this many model calls (500 by default)."),
      resumable: z.boolean().default(false).describe("App(resumability_config=...): a paused or failed invocation resumes where it stopped."),
      compaction: z.enum(["none", "token", "sliding-window"]).default("none").describe("App(events_compaction_config=...): token_threshold or compaction_interval."),
      "context-cache": z.boolean().default(false).describe("App(context_cache_config=ContextCacheConfig(...)): Gemini 2.0+ context caching."),
      critical,
    }),
    short: { "max-llm-calls": "llm-calls", "streaming-mode": "streaming" },
  },
  {
    kind: K.llmAgent,
    doc:
      "An LlmAgent (Agent): a model, an instruction and tools. With sub_agents it may transfer_to_agent; as a Workflow node it runs " +
      "single_turn unless mode says chat (only directly after START). output_key saves its final reply to state.",
    props: z.object({
      description,
      instruction: z.string().optional().describe("Its instruction, or a short summary of it."),
      mode: z.enum(["chat", "single_turn", "task"]).optional().describe("ADK 2.x agent mode: chat, single_turn (the default as a Workflow node) or task."),
      "output-key": z
        .string()
        .regex(STATE_KEY, "a state key, optionally with user:, app: or temp:")
        .optional()
        .describe("output_key: its final reply lands in state under this key."),
      "output-schema": z.string().optional().describe("output_schema: the reply is JSON matching this schema (a Pydantic model name)."),
      "input-schema": z.string().optional().describe("input_schema: what it takes when called as a tool."),
      "reads-state": readKeys.optional().describe("State its instruction templates: {key} must exist when it runs, {key?} may not. Comma-separated, key? for optional."),
      "include-contents": z.enum(["default", "none"]).default("default").describe("none: it sees no conversation history, only its instruction and this turn."),
      planner: z.enum(["BuiltInPlanner", "PlanReActPlanner"]).optional(),
      "code-executor": z.string().optional().describe("code_executor, e.g. BuiltInCodeExecutor."),
      callbacks: list((s) => (CALLBACKS as readonly string[]).includes(s), `callbacks, comma-separated: ${CALLBACKS.join(", ")}`)
        .optional()
        .describe("The callbacks it sets, e.g. before_tool_callback."),
      "disallow-transfer-to-parent": z.boolean().default(false),
      "disallow-transfer-to-peers": z.boolean().default(false),
      critical,
    }),
    short: { "output-key": "out", "reads-state": "reads", "include-contents": "contents" },
  },
  {
    kind: K.workflow,
    doc:
      "A Workflow (ADK 2.x): a graph of nodes wired by edges from START. Nodes are agents, FunctionNodes and RequestInput; a node's " +
      "Event(route=...) picks the edges that fire, several routes fan out. It runs like any other agent.",
    props: z.object({ description, critical }),
  },
  {
    kind: K.sequential,
    doc: "SequentialAgent: runs its sub_agents in order, sharing state. A template workflow: superseded by Workflow in ADK 2.x.",
    props: z.object({ description }),
  },
  {
    kind: K.parallel,
    doc: "ParallelAgent: runs its sub_agents at once on the same state; their events interleave. A template workflow: superseded by Workflow in ADK 2.x.",
    props: z.object({ description }),
  },
  {
    kind: K.loop,
    doc:
      "LoopAgent: runs its sub_agents in order, again and again, until max_iterations or an event escalates " +
      "(tool_context.actions.escalate = True, e.g. an exit_loop tool). A template workflow: superseded by Workflow in ADK 2.x.",
    props: z.object({
      description,
      "max-iterations": z.int().min(1).optional().describe("max_iterations. None by default: then only an escalation stops it."),
    }),
    short: { "max-iterations": "max" },
  },
  {
    kind: K.custom,
    doc: "A custom agent: a BaseAgent subclass with its own _run_async_impl, for control flow no workflow expresses.",
    props: z.object({ description, "writes-state": writesState, impl: z.string().optional(), critical }),
  },
  {
    kind: K.remote,
    doc: "A RemoteA2aAgent: an agent elsewhere, reached over A2A from its agent card. It goes in sub_agents like a local one.",
    props: z.object({
      description,
      "agent-card": z.string().optional().describe("URL or path of its AgentCard, served at /.well-known/agent-card.json."),
      owner: z.enum(["internal", "partner", "public"]).default("partner"),
      "use-legacy": z.boolean().default(true).describe("use_legacy, True by default; False selects the newer A2A integration."),
      timeout: duration.optional(),
      effect: effect("write"),
      critical,
    }),
  },
  {
    kind: K.functionNode,
    doc: "A FunctionNode in a Workflow: a plain function (@node). Its return is the next node's input; Event(route=...) picks branches.",
    props: z.object({
      routes: list((s) => s.length > 0, "route values, comma-separated").optional().describe("The route values it can emit, e.g. BUG, FEATURE."),
      "rerun-on-resume": z.boolean().default(false).describe("rerun_on_resume: after a RequestInput it runs again instead of handing the reply on."),
      "writes-state": writesState,
      impl: z.string().optional(),
    }),
  },
  {
    kind: K.requestInput,
    doc: "RequestInput: the Workflow pauses here and asks a person (message, response_schema). The reply goes to the next node.",
    props: z.object({ message: z.string().optional(), "response-schema": z.string().optional() }),
  },
  {
    kind: K.llm,
    doc: "A model, as LlmAgent.model takes it: a model string or a BaseLlm (Gemini, Claude, AnthropicLlm, LiteLlm, ApigeeLlm).",
    props: z.object({
      class: z.enum(["Gemini", "Claude", "AnthropicLlm", "LiteLlm", "ApigeeLlm", "other"]).default("Gemini"),
      model: z.string().optional().describe("e.g. gemini-flash-latest, claude-sonnet-4-6, openai/gpt-4o"),
      timeout: duration.optional(),
      retries: z.int().min(0).optional(),
      fallback: z.string().optional().describe("What happens when it is down, e.g. a model routing function with failover."),
    }),
  },
  {
    kind: K.functionTool,
    doc: "A FunctionTool: a Python function in tools. effect is required: what a call can break is the first thing to know about a tool.",
    props: z.object({
      ...functionTool,
      escalates: z.boolean().default(false).describe("Sets tool_context.actions.escalate = True, like an exit_loop tool: it ends a LoopAgent."),
    }),
  },
  {
    kind: K.longRunning,
    doc: "A LongRunningFunctionTool: returns at once, the run pauses, and the client sends the result back on resume.",
    props: z.object(functionTool),
  },
  {
    kind: K.agentTool,
    doc: "An AgentTool: an agent called like a function. Its parent stays in charge, unlike a transfer to a sub-agent.",
    props: z.object({ "skip-summarization": z.boolean().default(false) }),
  },
  {
    kind: K.builtIn,
    doc:
      "A built-in tool. google_search and vertex_ai_search must be an agent's only tool and cannot sit in a sub-agent, unless " +
      "built with bypass_multi_tools_limit=True; wrap them in an AgentTool otherwise.",
    props: z.object({
      tool: z.enum(BUILT_IN),
      "bypass-multi-tools-limit": z.boolean().default(false).describe("GoogleSearchTool(bypass_multi_tools_limit=True) / VertexAiSearchTool(...)."),
    }),
  },
  {
    kind: K.mcp,
    doc: "An McpToolset: the tools of an MCP server, connected on first use. tool_filter keeps the list short.",
    props: z.object({
      connection: z.enum(["StdioConnectionParams", "SseConnectionParams", "StreamableHTTPConnectionParams"]).default("StreamableHTTPConnectionParams"),
      url: z.string().optional(),
      "tool-filter": z.string().optional().describe("tool_filter: the tools it exposes, comma-separated."),
      "tool-count": z.int().min(0).optional().describe("Tools the server has, when there is no tool_filter."),
      effect: effect("write").describe("The worst effect among its tools. Defaults to write: unknown remote tools are assumed to change things."),
      timeout: duration.optional(),
      critical,
    }),
    short: { "tool-filter": "filter", "tool-count": "tools" },
  },
  {
    kind: K.openapi,
    doc: "An OpenAPIToolset: one RestApiTool per operation of an OpenAPI spec, called through httpx (600s timeout unless set).",
    props: z.object({
      spec: z.string().optional(),
      "tool-count": z.int().min(0).optional().describe("Operations in the spec."),
      effect: effect("write"),
      timeout: duration.optional(),
      critical,
    }),
    short: { "tool-count": "tools" },
  },
  {
    kind: K.toolset,
    doc: "Another BaseToolset: APIHubToolset, ApplicationIntegrationToolset, CalendarToolset, BigQuery, Spanner...",
    props: z.object({
      class: z.string().optional().describe("e.g. APIHubToolset, ApplicationIntegrationToolset, CalendarToolset"),
      "tool-count": z.int().min(0).optional(),
      effect: effect("write"),
      timeout: duration.optional(),
      critical,
    }),
    short: { "tool-count": "tools" },
  },
  {
    kind: K.credential,
    doc: "An AuthCredential (with its auth_scheme): how a tool or toolset proves who it is.",
    props: z.object({
      "auth-type": z.enum(["API_KEY", "HTTP", "OAUTH2", "OPEN_ID_CONNECT", "SERVICE_ACCOUNT"]).describe("AuthCredentialTypes."),
      "per-user": z.boolean().default(false).describe("True when each end user signs in (OAuth2 per user), not a shared service credential."),
    }),
  },
  {
    kind: K.plugin,
    doc: "A plugin (BasePlugin): callbacks registered once on the App that run for every agent, model and tool call, before their own callbacks.",
    props: z.object({
      class: z.string().optional().describe("e.g. LoggingPlugin, ReflectAndRetryToolPlugin, GlobalInstructionPlugin, ContextFilterPlugin, or your own"),
      "guards-tools": z.boolean().default(false).describe("True when its before_tool_callback can block or rewrite a tool call: a guardrail."),
      "max-retries": z.int().min(0).optional().describe("Tool retries it adds (ReflectAndRetryToolPlugin)."),
    }),
  },
  {
    kind: K.sessions,
    doc: "Where sessions, their events and their state live: InMemorySessionService, DatabaseSessionService or VertexAiSessionService.",
    props: z.object({
      class: z.enum(["InMemorySessionService", "DatabaseSessionService", "VertexAiSessionService"]).default("InMemorySessionService"),
      db: z.string().optional().describe("DatabaseSessionService: the database, e.g. Cloud SQL Postgres."),
    }),
  },
  {
    kind: K.memory,
    doc: "Long-term memory across sessions, searched by load_memory / preload_memory: InMemoryMemoryService, VertexAiMemoryBankService or VertexAiRagMemoryService.",
    props: z.object({
      class: z.enum(["InMemoryMemoryService", "VertexAiMemoryBankService", "VertexAiRagMemoryService"]).default("InMemoryMemoryService"),
    }),
  },
  {
    kind: K.artifacts,
    doc: "Where artifacts (files, versioned) live: InMemoryArtifactService, GcsArtifactService or FileArtifactService.",
    props: z.object({
      class: z.enum(["InMemoryArtifactService", "GcsArtifactService", "FileArtifactService"]).default("InMemoryArtifactService"),
      bucket: z.string().optional(),
    }),
  },
  {
    kind: K.evalSet,
    doc: "An eval set (.evalset.json or .test.json) that adk eval runs against an agent, with its criteria.",
    props: z.object({
      file: z.string().optional(),
      criteria: z.string().optional().describe("e.g. tool_trajectory_avg_score, response_match_score, hallucinations_v1"),
    }),
  },
];

const order = z.object({ order: z.int().min(1).optional().describe("Its place in the list.") });

export const edgeTypes: EdgeType[] = [
  { kind: K.rootAgent, doc: "App(root_agent=...): the agent a run starts at.", from: [K.app], to: [...AGENTS] },
  {
    kind: K.subAgents,
    doc: "sub_agents=[...]. Under an LlmAgent: agents it may transfer_to_agent. Under a template workflow: its steps, in order.",
    from: [...PARENTS],
    to: [...AGENTS],
    props: order,
  },
  { kind: K.tools, doc: "tools=[...]: what the LlmAgent may call.", from: [K.llmAgent], to: [...TOOLS] },
  { kind: K.model, doc: "model=...: the model it runs on. Without one, an LlmAgent takes its nearest LlmAgent ancestor's.", from: [K.llmAgent], to: [K.llm] },
  { kind: K.agent, doc: "AgentTool(agent=...): the agent the tool runs.", from: [K.agentTool], to: [...AGENTS] },
  { kind: K.start, doc: '("START", node) in a Workflow\'s edges: where it begins. Several fan out.', from: [K.workflow], to: [...NODES] },
  {
    kind: K.edge,
    doc: "(a, b) in a Workflow's edges, or (a, {route: b}) when route is set: b runs when a emits that route.",
    from: [...NODES],
    to: [...NODES],
    props: z.object({
      route: route.optional().describe("The route value that fires this edge."),
      default: z.boolean().default(false).describe("The default route (DEFAULT_ROUTE, workflow.Default): fires when no other route matches."),
    }),
  },
  { kind: K.plugins, doc: "App(plugins=[...]).", from: [K.app], to: [K.plugin], props: order },
  { kind: K.service, doc: "Runner(session_service=..., memory_service=..., artifact_service=...).", from: [K.app], to: [...SERVICES] },
  { kind: K.authConfig, doc: "auth_scheme and auth_credential: calls to it authenticate with this.", from: [K.functionTool, K.longRunning, ...TOOLSETS], to: [K.credential] },
  { kind: K.evaluates, doc: "adk eval runs this eval set against it.", from: [K.evalSet], to: [K.app, ...AGENTS] },
];

/**
 * Where an ADK agent meets the systems around it: what a tool call lands as, what a read tool
 * reads, what wakes an app (an ambient agent). Those are other add-ons' kinds, so cartograph.json
 * names them and this add-on imports none.
 */
export interface Bridges {
  readonly effects?: readonly string[];
  readonly reads?: readonly string[];
  readonly triggers?: readonly string[];
}

const callers = [K.functionTool, K.longRunning, ...TOOLSETS, K.remote];

export const bridgeEdges = (b: Bridges): EdgeType[] => [
  ...(b.effects?.length ? [{ kind: K.landsAs, doc: "A call to this tool lands as that command, or as a record on that topic.", from: callers, to: [...b.effects] }] : []),
  ...(b.reads?.length ? [{ kind: K.readsFrom, doc: "This tool reads that query or read model.", from: callers, to: [...b.reads] }] : []),
  ...(b.triggers?.length ? [{ kind: K.wokenBy, doc: "An ambient agent: this app runs once per event or message.", from: [K.app], to: [...b.triggers] }] : []),
];
