import type { EdgeType, ElementType } from "@cartograph/core";
import { z } from "zod";

/**
 * The LangChain family in its own words. Deep Agents is a harness built on LangChain's create_agent,
 * which compiles to a LangGraph graph, which LangSmith deploys, traces and evaluates: one stack, so
 * one add-on. Element kinds are the classes and factories of the Python packages (create_agent,
 * create_deep_agent, StateGraph, SubAgent, MCPAdapter, CompositeBackend...), snake_cased. Edge kinds
 * are the arguments and calls that wire them (tools, subagents, add_edge, add_conditional_edges,
 * Send, langgraph.json's graphs), so a diagram reads like the agent.py it stands for.
 */
export const K = {
  // LangGraph and LangChain: what runs.
  deployment: "langchain.deployment",
  agent: "langchain.agent",
  deepAgent: "langchain.deep_agent",
  stateGraph: "langchain.state_graph",
  node: "langchain.node",
  remoteGraph: "langchain.remote_graph",
  // Deep Agents.
  subagent: "langchain.subagent",
  compiledSubagent: "langchain.compiled_subagent",
  asyncSubagent: "langchain.async_subagent",
  backend: "langchain.backend",
  permission: "langchain.permission",
  // LangChain: what agents are made of.
  chatModel: "langchain.chat_model",
  tool: "langchain.tool",
  mcp: "langchain.mcp_adapter",
  middleware: "langchain.middleware",
  vectorStore: "langchain.vector_store",
  // LangGraph persistence.
  checkpointer: "langchain.checkpointer",
  store: "langchain.store",
  // LangSmith.
  project: "langchain.tracing_project",
  dataset: "langchain.dataset",
  evaluator: "langchain.evaluator",
  // Edges: the arguments and calls that wire them.
  graphs: "langchain.graphs",
  model: "langchain.model",
  tools: "langchain.tools",
  usesMiddleware: "langchain.uses_middleware",
  subagents: "langchain.subagents",
  runnable: "langchain.runnable",
  usesBackend: "langchain.uses_backend",
  routes: "langchain.routes",
  permissions: "langchain.permissions",
  persistence: "langchain.persistence",
  retriever: "langchain.retriever",
  start: "langchain.start",
  edge: "langchain.edge",
  conditional: "langchain.conditional_edge",
  send: "langchain.send",
  goto: "langchain.goto",
  end: "langchain.end",
  tracesTo: "langchain.traces_to",
  experiment: "langchain.experiment",
  evaluators: "langchain.evaluators",
  landsAs: "langchain.lands_as",
  readsFrom: "langchain.reads_from",
  wokenBy: "langchain.woken_by",
} as const;

/** Everything that compiles to, or stands for, a graph you can invoke. */
export const RUNNABLES = [K.agent, K.deepAgent, K.stateGraph, K.remoteGraph] as const;
/** What create_deep_agent(subagents=[...]) takes. */
export const SUBAGENTS = [K.subagent, K.compiledSubagent, K.asyncSubagent] as const;
/** What a StateGraph's edges connect: node functions, and compiled graphs added as nodes. */
export const NODES = [K.node, ...RUNNABLES] as const;
/** What a model calls through. */
export const TOOLS = [K.tool, K.mcp] as const;
/** Agents whose own model picks among tools. */
export const MODEL_DRIVEN = [K.agent, K.deepAgent, K.subagent] as const;
/** Edges a run follows from one node to the next. */
export const FLOW = [K.edge, K.conditional, K.send, K.goto] as const;

/** The prebuilt middleware classes, plus the ones Deep Agents adds. Anything else goes under "custom". */
export const MIDDLEWARE = [
  "HumanInTheLoopMiddleware",
  "ModelCallLimitMiddleware",
  "ToolCallLimitMiddleware",
  "ModelRetryMiddleware",
  "ToolRetryMiddleware",
  "ToolErrorMiddleware",
  "ModelFallbackMiddleware",
  "ModelRefusalMiddleware",
  "ModelRouterMiddleware",
  "AutoModeMiddleware",
  "SummarizationMiddleware",
  "ContextEditingMiddleware",
  "PIIMiddleware",
  "TodoListMiddleware",
  "LLMToolSelectorMiddleware",
  "ToolSearchMiddleware",
  "ProviderToolSearchMiddleware",
  "ShellToolMiddleware",
  "FilesystemFileSearchMiddleware",
  "LLMToolEmulator",
  "FilesystemMiddleware",
  "SubAgentMiddleware",
  "SkillsMiddleware",
  "MemoryMiddleware",
  "RubricMiddleware",
  "custom",
] as const;
/** Middleware that keeps a long tool list out of the prompt. */
export const TOOL_PICKERS: readonly string[] = ["LLMToolSelectorMiddleware", "ToolSearchMiddleware", "ProviderToolSearchMiddleware"];

export const BACKENDS = [
  "StateBackend",
  "StoreBackend",
  "FilesystemBackend",
  "LocalShellBackend",
  "CompositeBackend",
  "ContextHubBackend",
  "LangSmithSandbox",
  "DaytonaSandbox",
  "other-sandbox",
] as const;
/** Backends that give the agent an execute tool. LocalShellBackend runs it on the host, the others in a sandbox. */
export const EXECUTES: readonly string[] = ["LocalShellBackend", "LangSmithSandbox", "DaytonaSandbox", "other-sandbox"];

/** Targets served by an Agent Server, which brings its own checkpointer, store and task queue. */
export const AGENT_SERVER: readonly string[] = ["langgraph-dev", "langsmith-cloud", "hybrid", "self-hosted", "standalone"];
/** Targets that only a developer reaches. */
export const LOCAL: readonly string[] = ["local", "langgraph-dev"];
/** Agent Servers with no authentication until you write a handler. */
export const OPEN_BY_DEFAULT: readonly string[] = ["self-hosted", "standalone"];

/** Steps create_agent and create_deep_agent run before GraphRecursionError when nobody lowers it. */
export const RECURSION_LIMIT = 9999;
/** MCPAdapter's request timeout when it creates the client. */
export const MCP_TIMEOUT = "300s";
/** max_retries of the Anthropic and OpenAI clients when nobody sets it. */
export const CLIENT_RETRIES = 2;
/** ToolRetryMiddleware and ModelRetryMiddleware: max_retries when nobody sets it. */
export const MIDDLEWARE_RETRIES = 2;

export const duration = z.string().regex(/^\d+(ms|s|m|h|d)$/, "use a duration like 500ms, 30s, 5m or 2h");

/** A comma-separated list, each item checked. */
const list = (ok: (s: string) => boolean, what: string) => z.string().refine((v) => v.split(",").every((s) => ok(s.trim())), what);
export const listOf = (v: unknown): string[] =>
  typeof v === "string" ? v.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];

const CHANNEL = /^[A-Za-z_][A-Za-z0-9_]*$/;
const channels = list((s) => CHANNEL.test(s), "State channels, comma-separated, e.g. messages, plan");
/** name, or name:reducer for Annotated[..., reducer]. */
const stateSchema = list((s) => /^[A-Za-z_][A-Za-z0-9_]*(:[A-Za-z_][A-Za-z0-9_.]*)?$/.test(s), "channels, comma-separated, name:reducer when it has one, e.g. messages:add_messages, plan");
const paths = list((s) => s.startsWith("/") && !s.includes(".."), "absolute paths or globs, comma-separated, e.g. /memories/**");
const names = list((s) => s.length > 0, "names, comma-separated");

const critical = z.boolean().default(false);
const effect = (fallback?: "read" | "write" | "irreversible") => {
  const e = z
    .enum(["read", "write", "irreversible"])
    .describe("What running it changes: read (nothing), write (state you can fix), irreversible (money moved, mail sent, data deleted).");
  return fallback ? e.default(fallback) : e;
};
const interruptOn = names
  .optional()
  .describe("interrupt_on: ids of the tools a person approves first, comma-separated. Needs a checkpointer.");
const prompt = z.string().optional().describe("Its system_prompt, or a short summary of it.");
const responseFormat = z.string().optional().describe("response_format: the schema its structured_response follows (a Pydantic model name).");
const recursionLimit = z.int().min(1).optional().describe(`recursion_limit in its config. ${RECURSION_LIMIT} steps unless set.`);
const subagentDescription = z.string().optional().describe("Required by Deep Agents: what the main agent reads to decide when to delegate to it.");

export const elementTypes: ElementType[] = [
  {
    kind: K.deployment,
    doc:
      "Where graphs run. Every target but local and own-service is an Agent Server: it serves the graphs of a langgraph.json " +
      "with assistants, threads, runs, crons, MCP and A2A endpoints, and brings its own PostgreSQL checkpointer and store.",
    props: z.object({
      target: z
        .enum(["local", "langgraph-dev", "langsmith-cloud", "hybrid", "self-hosted", "standalone", "own-service"])
        .default("langgraph-dev")
        .describe("local: a script or notebook. own-service: your FastAPI or worker invokes the graph, with no Agent Server."),
      instances: z.int().min(1).optional(),
      users: z.enum(["single", "many"]).default("many").describe("many: several end users share the deployment."),
      auth: z.enum(["none", "langsmith-api-key", "custom"]).optional().describe("custom: an @auth.authenticate handler. Cloud and hybrid check LangSmith API keys when unset, self-hosted and standalone check nothing."),
      "multitask-strategy": z
        .enum(["enqueue", "reject", "interrupt", "rollback"])
        .default("enqueue")
        .describe("Double texting: what happens to a run when the user writes again before it ends."),
      cron: z.string().optional().describe("The schedule a cron job runs a graph on, if any."),
      critical,
    }),
    short: { "multitask-strategy": "multitask" },
  },
  {
    kind: K.agent,
    doc: "create_agent(model, tools, middleware=[...]): LangChain's agent, a model calling tools in a loop. It compiles to a LangGraph graph.",
    props: z.object({
      "system-prompt": prompt,
      "response-format": responseFormat,
      "recursion-limit": recursionLimit,
      critical,
    }),
  },
  {
    kind: K.deepAgent,
    doc:
      "create_deep_agent(...): create_agent with a harness: a virtual filesystem on a backend, a task tool that delegates to subagents " +
      "(a general-purpose one is always there), summarization, skills and memory files.",
    props: z.object({
      "system-prompt": prompt,
      "interrupt-on": interruptOn,
      skills: paths.optional().describe("skills: directories of SKILL.md folders, loaded when needed."),
      memory: paths.optional().describe("memory: AGENTS.md files always in the prompt."),
      "response-format": responseFormat,
      "recursion-limit": recursionLimit,
      critical,
    }),
  },
  {
    kind: K.stateGraph,
    doc: "A LangGraph StateGraph: nodes that read and write shared State, wired from START to END. Compiled, it is a graph, a node of another graph, or a subagent.",
    props: z.object({
      state: stateSchema.optional().describe("Its State channels, name:reducer when Annotated with one, e.g. messages:add_messages, findings:operator.add, plan."),
      "recursion-limit": z.int().min(1).optional().describe("recursion_limit in its config: super-steps before GraphRecursionError."),
      critical,
    }),
  },
  {
    kind: K.node,
    doc: "A node function of a StateGraph: takes the State, returns the channels it updates. It runs again from its first line after an interrupt or a retry.",
    props: z.object({
      writes: channels.optional().describe("The State channels its return value updates."),
      effect: effect("read"),
      idempotent: z.boolean().default(false).describe("True when running it twice with the same State changes nothing more."),
      interrupt: z.string().optional().describe("interrupt(...): what it asks a person before going on. Needs a checkpointer."),
      async: z.boolean().default(false).describe("An async def node. Node timeouts only work on these."),
      timeout: duration.optional().describe("add_node(timeout=...)."),
      "max-attempts": z.int().min(1).optional().describe("add_node(retry_policy=RetryPolicy(max_attempts=...)), the first try included."),
      "error-handler": z.boolean().default(false).describe("add_node(error_handler=...): runs once retries are spent."),
      defer: z.boolean().default(false).describe("defer=True: waits until every other branch is done."),
      impl: z.string().optional(),
    }),
    short: { "max-attempts": "attempts" },
  },
  {
    kind: K.remoteGraph,
    doc: "RemoteGraph: a graph on another Agent Server, invoked like a local one or added as a node.",
    props: z.object({
      "graph-id": z.string().optional().describe("The graph or assistant id on that server."),
      url: z.string().optional(),
      owner: z.enum(["internal", "partner", "public"]).default("internal"),
      timeout: duration.optional(),
      effect: effect("write"),
      critical,
    }),
  },
  {
    kind: K.subagent,
    doc:
      "A SubAgent of a deep agent, called through the task tool with its own context window. It inherits the model, the tools and " +
      "interrupt_on; it does not inherit middleware or skills, and its permissions replace the parent's.",
    props: z.object({
      description: subagentDescription,
      "system-prompt": prompt,
      mode: z.enum(["isolated", "fork"]).default("isolated").describe("fork (beta): starts from the parent's conversation and skills."),
      "interrupt-on": interruptOn,
      skills: paths.optional().describe("Skills are not inherited: list its own."),
      "response-format": responseFormat,
      critical,
    }),
  },
  {
    kind: K.compiledSubagent,
    doc: "A CompiledSubAgent: any compiled graph used as a subagent of a deep agent.",
    props: z.object({ description: subagentDescription }),
  },
  {
    kind: K.asyncSubagent,
    doc:
      "An AsyncSubAgent: runs in the background on an Agent Protocol server while the main agent goes on " +
      "(start, check, update, cancel_async_task). Without a url, its graph is another one of the same langgraph.json.",
    props: z.object({
      description: subagentDescription,
      "graph-id": z.string().optional(),
      url: z.string().optional().describe("The Agent Protocol server it runs on. Omitted: co-deployed, over ASGI."),
      "update-strategy": z.enum(["interrupt", "enqueue"]).default("interrupt"),
      timeout: duration.optional(),
      effect: effect("write"),
    }),
  },
  {
    kind: K.backend,
    doc:
      "Where a deep agent's files live. StateBackend: this thread. StoreBackend: a LangGraph store, across threads. FilesystemBackend and " +
      "LocalShellBackend: the host itself. Sandboxes add an execute tool. CompositeBackend routes path prefixes to others.",
    props: z.object({
      class: z.enum(BACKENDS).default("StateBackend"),
      namespace: z
        .enum(["user", "thread", "assistant", "org", "global"])
        .optional()
        .describe("StoreBackend(namespace=...), which it requires: who shares these files."),
      "root-dir": z.string().optional().describe("FilesystemBackend and LocalShellBackend: root_dir."),
      "virtual-mode": z.boolean().default(true).describe("False: root_dir stops nothing, any path on the host can be reached."),
    }),
  },
  {
    kind: K.permission,
    doc: "A FilesystemPermission: allow, deny or interrupt on paths. The first match wins and no match means allowed. It covers the built-in file tools only.",
    props: z.object({
      operations: z.enum(["read", "write", "read, write"]).default("read, write"),
      paths: paths.describe("Absolute globs, e.g. /policies/**"),
      mode: z.enum(["allow", "deny", "interrupt"]).default("allow"),
    }),
  },
  {
    kind: K.chatModel,
    doc: "A chat model, as init_chat_model and create_agent take it: provider:name.",
    props: z.object({
      model: z
        .string()
        .regex(/^[a-z0-9_-]+:.+$/, "provider:name, e.g. anthropic:claude-sonnet-5")
        .optional()
        .describe("provider:name, e.g. anthropic:claude-sonnet-5, openai:gpt-6.1-sol, google_genai:gemini-4-hydrogen"),
      timeout: duration.optional(),
      "max-retries": z.int().min(0).optional(),
    }),
  },
  {
    kind: K.tool,
    doc: "A @tool. effect is required: what a call can break is the first thing to know about a tool.",
    props: z.object({
      effect: effect(),
      idempotent: z.boolean().default(false).describe("True when calling it twice with the same input changes nothing more."),
      interrupt: z.boolean().default(false).describe("It calls interrupt() itself and waits for a person before acting."),
      "handles-errors": z.boolean().default(false).describe("It catches its own failures and returns them as text the model can read."),
      "return-direct": z.boolean().default(false).describe("return_direct=True: its result ends the run."),
      timeout: duration.optional(),
      impl: z.string().optional().describe("What it wraps, e.g. 'GET /orders/{id}'."),
      critical,
    }),
  },
  {
    kind: K.mcp,
    doc: "The tools of an MCP server, through langchain.mcp's MCPAdapter (or the older langchain-mcp-adapters).",
    props: z.object({
      class: z.enum(["MCPAdapter", "MultiServerMCPClient"]).default("MCPAdapter"),
      target: z.string().optional().describe("A URL, or the path of a stdio server."),
      tools: names.optional().describe("The tools kept from list_tools(), comma-separated."),
      "tool-count": z.int().min(0).optional().describe("Tools the server has, when all are kept."),
      effect: effect("write").describe("The worst effect among its tools. Defaults to write: unknown remote tools are assumed to change things."),
      idempotent: z.boolean().default(false),
      timeout: duration.optional(),
      critical,
    }),
  },
  {
    kind: K.middleware,
    doc: "Middleware of an agent: hooks around its model and tool calls. Limits, retries, approvals, summarization and guardrails all live here.",
    props: z.object({
      class: z.enum(MIDDLEWARE),
      name: z.string().optional().describe("custom: the AgentMiddleware subclass or decorated function."),
      "interrupt-on": interruptOn,
      tools: names.optional().describe("The tools it covers, by id. All of them when unset."),
      "guards-tools": z.boolean().default(false).describe("custom: True when its wrap_tool_call can refuse a call."),
      "run-limit": z.int().min(1).optional().describe("ModelCallLimit and ToolCallLimit: calls per run."),
      "thread-limit": z.int().min(1).optional().describe("ModelCallLimit and ToolCallLimit: calls per thread. Needs a checkpointer."),
      "max-retries": z.int().min(0).optional().describe(`ModelRetry and ToolRetry: ${MIDDLEWARE_RETRIES} unless set, with exponential backoff.`),
      "on-failure": z.enum(["continue", "error"]).default("continue").describe("ModelRetry and ToolRetry: continue hands the model an error message."),
      "pii-type": z.string().optional().describe("PIIMiddleware: email, credit_card, ip, mac_address, url or your own."),
      strategy: z.enum(["block", "redact", "mask", "hash"]).default("redact").describe("PIIMiddleware."),
      "execution-policy": z
        .enum(["HostExecutionPolicy", "DockerExecutionPolicy", "CodexSandboxExecutionPolicy"])
        .default("HostExecutionPolicy")
        .describe("ShellToolMiddleware: where the shell runs. The host unless set."),
    }),
  },
  {
    kind: K.vectorStore,
    doc: "A vector store behind a retriever, usually wrapped in a tool (agentic RAG) or read by a node.",
    props: z.object({
      class: z.string().optional().describe("e.g. PGVector, Chroma, PineconeVectorStore, InMemoryVectorStore"),
      embeddings: z.string().optional().describe("The embedding model, e.g. openai:text-embedding-3-large"),
      k: z.int().min(1).optional().describe("Documents a query returns."),
    }),
  },
  {
    kind: K.checkpointer,
    doc: "Saves a graph's state at every super-step, per thread: conversations, interrupts and resuming all need it.",
    props: z.object({
      class: z
        .enum(["agent-server", "InMemorySaver", "SqliteSaver", "PostgresSaver", "MongoDBSaver", "RedisSaver", "CosmosDBSaver", "other"])
        .default("InMemorySaver")
        .describe("agent-server: the PostgreSQL one an Agent Server injects."),
      durability: z.enum(["exit", "async", "sync"]).default("async").describe("When a checkpoint is written: at the end, alongside the next step, or before it."),
    }),
  },
  {
    kind: K.store,
    doc: "A LangGraph store: memory across threads, by namespace.",
    props: z.object({
      class: z
        .enum(["agent-server", "InMemoryStore", "PostgresStore", "MongoDBStore", "RedisStore", "UpstashStore", "other"])
        .default("InMemoryStore")
        .describe("agent-server: the PostgreSQL one an Agent Server injects."),
      index: z.boolean().default(false).describe("Semantic search over what it holds."),
    }),
  },
  {
    kind: K.project,
    doc: "A LangSmith tracing project: the runs, traces and threads of what sends to it.",
    props: z.object({
      "sampling-rate": z.number().min(0).max(1).default(1).describe("LANGSMITH_TRACING_SAMPLING_RATE."),
      masking: z.enum(["none", "anonymizer", "hidden"]).default("none").describe("anonymizer: create_anonymizer patterns. hidden: LANGSMITH_HIDE_INPUTS and LANGSMITH_HIDE_OUTPUTS."),
    }),
  },
  {
    kind: K.dataset,
    doc: "A LangSmith dataset: examples, with reference outputs or not, that experiments run a graph on.",
    props: z.object({ examples: z.int().min(0).optional(), "reference-outputs": z.boolean().default(true) }),
  },
  {
    kind: K.evaluator,
    doc: "A LangSmith evaluator: scores experiments offline, on a dataset, or runs and threads online, on a tracing project.",
    props: z.object({
      type: z.enum(["code", "llm-as-judge", "human", "pairwise"]).default("code"),
      "feedback-key": z.string().optional().describe("The score's name, e.g. correctness."),
      "needs-reference": z.boolean().default(false).describe("It compares with reference outputs, which only dataset examples have."),
      "sampling-rate": z.number().min(0).max(1).default(1).describe("Online: the share of runs it scores."),
    }),
  },
];

const order = z.object({ order: z.int().min(1).optional().describe("Its place in the list.") });
const route = z.string().optional().describe("The value the routing function returns to take this edge.");

export const edgeTypes: EdgeType[] = [
  {
    kind: K.graphs,
    doc: "langgraph.json's graphs: the deployment serves this graph. For local and own-service, what your code invokes.",
    from: [K.deployment],
    to: [K.agent, K.deepAgent, K.stateGraph],
    props: z.object({ "graph-id": z.string().optional().describe("Its key in graphs. Its own id unless set.") }),
  },
  {
    kind: K.model,
    doc: "model=...: the chat model it runs on. On ModelFallbackMiddleware, the models it falls back to, in order.",
    from: [...MODEL_DRIVEN, K.node, K.middleware, K.evaluator],
    to: [K.chatModel],
    props: order,
  },
  { kind: K.tools, doc: "tools=[...]: what its model may call. From a node: the node calls it itself.", from: [...MODEL_DRIVEN, K.node], to: [...TOOLS] },
  { kind: K.usesMiddleware, doc: "middleware=[...], the first one outermost.", from: [...MODEL_DRIVEN], to: [K.middleware], props: order },
  { kind: K.subagents, doc: "create_deep_agent(subagents=[...]): who the task tool can delegate to.", from: [K.deepAgent], to: [...SUBAGENTS] },
  {
    kind: K.runnable,
    doc: "The graph behind it: a CompiledSubAgent's runnable, a co-deployed AsyncSubAgent's graph_id, or an agent a tool wraps (the subagents-as-tools pattern).",
    from: [K.compiledSubagent, K.asyncSubagent, K.tool],
    to: [...RUNNABLES],
  },
  { kind: K.usesBackend, doc: "create_deep_agent(backend=...). Without one: StateBackend.", from: [K.deepAgent], to: [K.backend] },
  {
    kind: K.routes,
    doc: "CompositeBackend(default=..., routes={prefix: backend}).",
    from: [K.backend],
    to: [K.backend],
    props: z.object({
      prefix: z.string().regex(/^\/.*\/$/, "a path prefix between slashes, e.g. /memories/").optional(),
      default: z.boolean().default(false).describe("The default backend: every path no prefix takes."),
    }),
  },
  { kind: K.permissions, doc: "permissions=[...], in order: the first one that matches decides.", from: [K.deepAgent, K.subagent], to: [K.permission], props: order },
  {
    kind: K.persistence,
    doc: "checkpointer=... and store=... on the graph. From a deployment: the ones its langgraph.json or server brings.",
    from: [K.deployment, K.agent, K.deepAgent, K.stateGraph],
    to: [K.checkpointer, K.store],
  },
  { kind: K.retriever, doc: "It searches this vector store through a retriever.", from: [K.tool, K.node], to: [K.vectorStore] },
  { kind: K.start, doc: "add_edge(START, node), or a conditional entry when route is set. Several plain ones run in parallel.", from: [K.stateGraph], to: [...NODES], props: z.object({ route }) },
  { kind: K.edge, doc: "add_edge(a, b): b runs after a, always. Several from one node run in parallel.", from: [...NODES], to: [...NODES] },
  { kind: K.conditional, doc: "add_conditional_edges(a, fn, {route: b}): b runs when fn returns that route.", from: [...NODES], to: [...NODES], props: z.object({ route }) },
  { kind: K.send, doc: "Send(b, state) from a's routing function: b runs once per item, in parallel (map-reduce).", from: [...NODES], to: [...NODES] },
  { kind: K.goto, doc: "a returns Command(update=..., goto=b). From an agent used as a node: a handoff, Command(goto=b, graph=Command.PARENT) from one of its tools.", from: [...NODES], to: [...NODES] },
  { kind: K.end, doc: "The node ends the run: add_edge(node, END), or a route to END.", from: [...NODES], to: [K.stateGraph], props: z.object({ route }) },
  { kind: K.tracesTo, doc: "LANGSMITH_TRACING and LANGSMITH_PROJECT: its runs are traced to this project.", from: [K.deployment], to: [K.project] },
  { kind: K.experiment, doc: "evaluate(graph, data=dataset, evaluators=[...]): an offline experiment.", from: [K.dataset], to: [...RUNNABLES] },
  { kind: K.evaluators, doc: "What scores it: a dataset's experiments offline, a tracing project's runs online.", from: [K.dataset, K.project], to: [K.evaluator] },
];

/**
 * Where agents meet the systems around them: what a tool call lands as, what it reads, what wakes a
 * deployment. Those are other add-ons' kinds, so cartograph.json names them and this one imports none.
 */
export interface Bridges {
  readonly effects?: readonly string[];
  readonly reads?: readonly string[];
  readonly triggers?: readonly string[];
}

const callers = [...TOOLS, K.node, K.remoteGraph];

export const bridgeEdges = (b: Bridges): EdgeType[] => [
  ...(b.effects?.length ? [{ kind: K.landsAs, doc: "A call to it lands as that command, or as a record on that topic.", from: callers, to: [...b.effects] }] : []),
  ...(b.reads?.length ? [{ kind: K.readsFrom, doc: "It reads that query or read model.", from: callers, to: [...b.reads] }] : []),
  ...(b.triggers?.length ? [{ kind: K.wokenBy, doc: "An ambient agent: this deployment starts a run per event or message.", from: [K.deployment], to: [...b.triggers] }] : []),
];
