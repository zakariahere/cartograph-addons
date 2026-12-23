import type { Element, Model, Props, RuleCtx } from "@cartograph/core";
import { all, channelsOf, els, graphNodes, onServer, out, outEdges, writes } from "./graph.ts";
import { K, RUNNABLES, listOf } from "./kinds.ts";

/**
 * The design as Python: agent.py with every class, argument and edge the diagram shows, the
 * langgraph.json of each Agent Server deployment, and an evals.py when there are experiments.
 * Bodies are TODOs. It is a skeleton to start from, not a build step: the design stays the source
 * of truth for structure, the code for behaviour.
 */

export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

const py = (id: string): string => {
  const s = id.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(s) ? `_${s}` : s;
};
const pascal = (id: string): string => id.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
const str = (v: unknown): string => JSON.stringify(String(v ?? ""));
const strs = (v: unknown): string => `[${listOf(v).map(str).join(", ")}]`;
/** Text going inside a docstring must not close it. */
const doc = (v: unknown): string => String(v).replace(/\\/g, "\\\\").replace(/"""/g, "'''");
const seconds = (d: unknown): string => {
  const [, n, unit] = /^(\d+)(ms|s|m|h|d)$/.exec(String(d))!;
  return String(Number(n) * { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 }[unit as "ms" | "s" | "m" | "h" | "d"]);
};

class Imports {
  private readonly from = new Map<string, Set<string>>();
  private readonly plain = new Set<string>();
  add(module: string, ...names: string[]) {
    const s = this.from.get(module) ?? new Set<string>();
    names.forEach((n) => s.add(n));
    this.from.set(module, s);
  }
  module(name: string) {
    this.plain.add(name);
  }
  toString(): string {
    return [
      ...[...this.plain].sort().map((m) => `import ${m}`),
      ...[...this.from].sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, ns]) => `from ${m} import ${[...ns].sort().join(", ")}`),
    ].join("\n");
  }
}

/** name(args), one argument per line. */
const call = (fn: string, args: readonly string[]): string => (args.length ? `${fn}(\n${args.map((a) => `    ${a.replace(/\n/g, "\n    ")},`).join("\n")}\n)` : `${fn}()`);
const items = (xs: readonly string[]): string => `[${xs.join(", ")}]`;

/** Everything an element's code names must be written above it. */
const order = (m: Model): Element[] => {
  const done = new Set<string>();
  const result: Element[] = [];
  const kinds = [K.model, K.tools, K.usesMiddleware, K.subagents, K.usesBackend, K.routes, K.permissions, K.persistence, K.retriever];
  const visit = (e: Element, path: ReadonlySet<string>) => {
    if (done.has(e.id) || path.has(e.id)) return;
    const next = new Set(path).add(e.id);
    // An async subagent names its graph by id, so its graph may come later.
    const kids = [...kinds.flatMap((k) => out(m, e.id, k)), ...(e.kind === K.asyncSubagent ? [] : out(m, e.id, K.runnable)), ...(e.kind === K.stateGraph ? graphNodes(m, e.id) : [])];
    kids.forEach((d) => visit(d, next));
    done.add(e.id);
    result.push(e);
  };
  all(m).forEach((e) => visit(e, new Set()));
  return result;
};

/** Where each prebuilt middleware is imported from, and the arguments the design gives it. */
const DEEP = ["FilesystemMiddleware", "SubAgentMiddleware", "SkillsMiddleware", "MemoryMiddleware", "RubricMiddleware"];
const toolList = (p: Props) => (p.tools ? [`tools=${strs(p.tools)}`] : []);
const ARGS: Record<string, (p: Props) => string[]> = {
  ModelRetryMiddleware: (p) => [...(p["max-retries"] !== undefined ? [`max_retries=${String(p["max-retries"])}`] : []), ...(p["on-failure"] === "error" ? [`on_failure="error"`] : [])],
  ToolRetryMiddleware: (p) => [...(p["max-retries"] !== undefined ? [`max_retries=${String(p["max-retries"])}`] : []), ...toolList(p), ...(p["on-failure"] === "error" ? [`on_failure="error"`] : [])],
  ToolErrorMiddleware: (p) => [`on_error=on_tool_error`, ...toolList(p)],
  ModelCallLimitMiddleware: (p) => limits(p),
  LLMToolEmulator: toolList,
  PIIMiddleware: (p) => [str(p["pii-type"] ?? "email"), `strategy=${str(p.strategy)}`],
  FilesystemFileSearchMiddleware: () => [`root_path="."`],
};
const limits = (p: Props) => [
  ...(p["run-limit"] !== undefined ? [`run_limit=${String(p["run-limit"])}`] : []),
  ...(p["thread-limit"] !== undefined ? [`thread_limit=${String(p["thread-limit"])}`] : []),
];
/** Middleware whose required arguments the design does not hold. */
const UNFINISHED = ["ModelRouterMiddleware", "AutoModeMiddleware", ...DEEP];

const REDUCERS: Record<string, [string, string]> = { add_messages: ["langgraph.graph.message", "add_messages"] };

const SANDBOX: Record<string, string> = { LangSmithSandbox: "deepagents.backends.langsmith" };
const NAMESPACE: Record<string, string> = {
  user: "(rt.server_info.user.identity,)",
  thread: "(rt.execution_info.thread_id,)",
  assistant: "(rt.server_info.assistant_id,)",
  org: '("org",)',
  global: '("global",)',
};

class Writer {
  readonly imp = new Imports();
  readonly helpers = new Map<string, string>();
  private readonly m: Model;
  private readonly ctx: RuleCtx;
  constructor(m: Model, ctx: RuleCtx) {
    this.m = m;
    this.ctx = ctx;
  }

  private p(e: Element): Props {
    return this.ctx.props(e);
  }
  private refs(id: string, kind: string): string[] {
    return out(this.m, id, kind).map((x) => py(x.id));
  }

  /** One element's block of code, or undefined when another block writes it. */
  block(e: Element): string | undefined {
    switch (e.kind) {
      case K.chatModel:
        return this.chatModel(e);
      case K.tool:
        return this.tool(e);
      case K.mcp:
        return this.mcp(e);
      case K.vectorStore:
        this.imp.add("langchain.embeddings", "init_embeddings");
        this.imp.add("langchain_core.vectorstores", "InMemoryVectorStore");
        return `${py(e.id)} = InMemoryVectorStore(init_embeddings(${str(this.p(e).embeddings ?? "openai:text-embedding-3-large")}))${this.p(e).class ? `  # TODO: ${String(this.p(e).class)}` : ""}`;
      case K.middleware:
        return this.p(e).class === "custom" ? this.customMiddleware(e) : undefined;
      case K.backend:
        return this.backend(e);
      case K.permission:
        this.imp.add("deepagents", "FilesystemPermission");
        return `${py(e.id)} = FilesystemPermission(operations=${strs(this.p(e).operations)}, paths=${strs(this.p(e).paths)}, mode=${str(this.p(e).mode)})`;
      case K.checkpointer:
      case K.store:
        return this.persistence(e);
      case K.agent:
      case K.deepAgent:
        return this.agent(e);
      case K.subagent:
        return this.subagent(e);
      case K.compiledSubagent:
        this.imp.add("deepagents", "CompiledSubAgent");
        return `${py(e.id)} = ${call("CompiledSubAgent", [`name=${str(e.name)}`, `description=${str(this.p(e).description ?? "TODO")}`, `runnable=${this.refs(e.id, K.runnable)[0] ?? "..."}`])}`;
      case K.asyncSubagent: {
        this.imp.add("deepagents", "AsyncSubAgent");
        const p = this.p(e);
        const graph = out(this.m, e.id, K.runnable)[0];
        return `${py(e.id)} = ${call("AsyncSubAgent", [`name=${str(e.name)}`, `description=${str(p.description ?? "TODO")}`, `graph_id=${str(p["graph-id"] ?? (graph ? py(graph.id) : "TODO"))}`, ...(p.url ? [`url=${str(p.url)}`] : []), `update_strategy=${str(p["update-strategy"])}`])}`;
      }
      case K.remoteGraph:
        this.imp.add("langgraph.pregel.remote", "RemoteGraph");
        return `${py(e.id)} = RemoteGraph(${str(this.p(e)["graph-id"] ?? py(e.id))}, url=${str(this.p(e).url ?? "TODO")}, name=${str(py(e.id))})`;
      case K.node:
        return this.node(e);
      case K.stateGraph:
        return this.graph(e);
      default:
        return undefined;
    }
  }

  private chatModel(e: Element): string {
    const p = this.p(e);
    this.imp.add("langchain.chat_models", "init_chat_model");
    const args = [str(p.model ?? "TODO:model"), ...(p.timeout ? [`timeout=${seconds(p.timeout)}`] : []), ...(p["max-retries"] !== undefined ? [`max_retries=${String(p["max-retries"])}`] : [])];
    return `${py(e.id)} = init_chat_model(${args.join(", ")})`;
  }

  private tool(e: Element): string {
    const p = this.p(e);
    this.imp.add("langchain.tools", "tool");
    const agent = out(this.m, e.id, K.runnable)[0];
    const store = out(this.m, e.id, K.retriever)[0];
    if (p.interrupt === true) this.imp.add("langgraph.types", "interrupt");
    const param = agent ? "request: str" : store ? "query: str" : "";
    const k = store ? this.p(store).k : undefined;
    return [
      p["return-direct"] === true ? "@tool(return_direct=True)" : "@tool",
      `def ${py(e.id)}(${param}) -> str:${param ? "" : "  # TODO: its parameters"}`,
      `    """${doc(p.impl ?? e.name)}."""  # effect: ${String(p.effect)}${p.timeout ? `, timeout ${String(p.timeout)}` : ""}${p.idempotent === true ? ", idempotent" : ""}`,
      ...(p.interrupt === true ? [`    if interrupt({"action": ${str(py(e.id))}}) != "approve":  # runs again from the top on resume`, `        return "Refused by a person."`] : []),
      ...(agent
        ? [`    result = ${py(agent.id)}.invoke({"messages": [{"role": "user", "content": request}]})`, `    return result["messages"][-1].text`]
        : store
          ? [`    docs = ${py(store.id)}.similarity_search(query${k !== undefined ? `, k=${String(k)}` : ""})`, `    return "\\n\\n".join(d.page_content for d in docs)`]
          : ["    raise NotImplementedError"]),
    ].join("\n");
  }

  private mcp(e: Element): string {
    const p = this.p(e);
    const keep = listOf(p.tools);
    const name = py(e.id);
    this.imp.module("asyncio");
    const pick = keep.length ? `[t for t in tools if t.name in ${JSON.stringify(keep)}]` : "tools";
    if (p.class === "MultiServerMCPClient") {
      this.imp.add("langchain_mcp_adapters.client", "MultiServerMCPClient");
      return `async def load_${name}():\n    client = MultiServerMCPClient({${str(name)}: {"transport": "http", "url": ${str(p.target ?? "TODO")}}})\n    tools = await client.get_tools()\n    return ${pick}\n\n\n${name} = asyncio.run(load_${name}())  # connects on import`;
    }
    this.imp.add("langchain.mcp", "MCPAdapter");
    return `async def load_${name}():\n    async with MCPAdapter(${str(p.target ?? "TODO")}) as adapter:\n        tools = await adapter.list_tools()\n    return ${pick}\n\n\n${name} = asyncio.run(load_${name}())  # connects on import: on an Agent Server, build the graph in an async factory instead`;
  }

  private customMiddleware(e: Element): string {
    this.imp.add("langchain.agents.middleware", "AgentMiddleware");
    const guard = this.p(e)["guards-tools"] === true;
    return `class ${this.middlewareName(e)}(AgentMiddleware):\n    ${guard ? `def wrap_tool_call(self, request, handler):\n        return handler(request)  # TODO: return a ToolMessage instead to refuse the call` : "pass  # TODO: before_model, after_model, wrap_model_call, wrap_tool_call"}`;
  }
  private middlewareName(e: Element): string {
    return py(String(this.p(e).name ?? pascal(e.id)));
  }

  /** An agent's middleware=[...] entries: most are one constructor call, a ToolCallLimit is one per tool. */
  private middleware(agent: Element): string[] {
    return out(this.m, agent.id, K.usesMiddleware).flatMap((e): string[] => {
      const p = this.p(e);
      const cls = String(p.class);
      if (cls === "custom") return [`${this.middlewareName(e)}()`];
      this.imp.add(DEEP.includes(cls) ? "deepagents.middleware" : "langchain.agents.middleware", cls);
      if (UNFINISHED.includes(cls)) return [`${cls}(...)  # TODO: its arguments`];
      if (cls === "HumanInTheLoopMiddleware") return [`${cls}(interrupt_on=${this.interruptOn(p["interrupt-on"])})`];
      if (cls === "ModelFallbackMiddleware") return [`${cls}(${this.refs(e.id, K.model).join(", ")})`];
      if (cls === "SummarizationMiddleware") return [`${cls}(model=${this.refs(e.id, K.model)[0] ?? this.refs(agent.id, K.model)[0] ?? str("TODO:model")}, trigger=("tokens", 100_000))`];
      if (cls === "ToolCallLimitMiddleware") {
        const tools = listOf(p.tools);
        return tools.length ? tools.map((t) => `${cls}(tool_name=${str(py(t))}, ${limits(p).join(", ")})`) : [`${cls}(${limits(p).join(", ")})`];
      }
      if (cls === "ShellToolMiddleware") {
        this.imp.add("langchain.agents.middleware", String(p["execution-policy"]));
        return [`${cls}(execution_policy=${String(p["execution-policy"])}())`];
      }
      if (cls === "ToolErrorMiddleware")
        this.helpers.set("on_tool_error", `def on_tool_error(error, request):\n    """What the model reads when a tool raises. Name the error, not its details."""\n    return f"{type(error).__name__}: the call failed. Try something else, or say so."`);
      return [`${cls}(${(ARGS[cls]?.(this.toolIds(p)) ?? []).join(", ")})`];
    });
  }
  /** Tool ids in a prop, as the names Python gives those tools. */
  private toolIds(p: Props): Props {
    return p.tools ? { ...p, tools: listOf(p.tools).map(py).join(",") } : p;
  }
  private interruptOn(v: unknown): string {
    return `{${listOf(v).map((t) => `${str(py(t))}: True`).join(", ")}}`;
  }

  private backend(e: Element): string {
    const p = this.p(e);
    const cls = String(p.class);
    const name = py(e.id);
    if (cls === "other-sandbox" || cls === "DaytonaSandbox" || SANDBOX[cls]) {
      if (SANDBOX[cls]) this.imp.add(SANDBOX[cls]!, cls);
      return `${name} = ${SANDBOX[cls] ? `${cls}(sandbox=...)` : "..."}  # TODO: ${cls === "other-sandbox" ? "a sandbox backend" : `create the sandbox (${cls})`}`;
    }
    this.imp.add("deepagents.backends", cls);
    switch (cls) {
      case "StoreBackend":
        return `${name} = StoreBackend(namespace=lambda rt: ${NAMESPACE[String(p.namespace)] ?? "..."})`;
      case "FilesystemBackend":
      case "LocalShellBackend":
        return `${name} = ${cls}(root_dir=${str(p["root-dir"] ?? "./workspace")}${p["virtual-mode"] === false ? ", virtual_mode=False" : ""})`;
      case "ContextHubBackend":
        return `${name} = ContextHubBackend("TODO: owner/name")`;
      case "CompositeBackend": {
        const es = outEdges(this.m, e.id, K.routes);
        const base = es.find((x) => x.props.default === true);
        return `${name} = ${call("CompositeBackend", [`default=${base ? py(base.to) : "..."}`, `routes={${es.filter((x) => x !== base).map((x) => `${str(x.props.prefix ?? "/TODO/")}: ${py(x.to)}`).join(", ")}}`])}`;
      }
      default:
        return `${name} = StateBackend()`;
    }
  }

  private persistence(e: Element): string | undefined {
    const cls = String(this.p(e).class);
    const name = py(e.id);
    switch (cls) {
      case "agent-server":
        return undefined;
      case "InMemorySaver":
        this.imp.add("langgraph.checkpoint.memory", cls);
        return `${name} = InMemorySaver()`;
      case "InMemoryStore":
        this.imp.add("langgraph.store.memory", cls);
        return `${name} = InMemoryStore()`;
      case "SqliteSaver":
        this.imp.module("sqlite3");
        this.imp.add("langgraph.checkpoint.sqlite", cls);
        return `${name} = SqliteSaver(sqlite3.connect("checkpoints.sqlite", check_same_thread=False))`;
      case "PostgresSaver":
      case "PostgresStore":
        this.imp.module("os");
        this.imp.add("psycopg.rows", "dict_row");
        this.imp.add("psycopg_pool", "ConnectionPool");
        this.imp.add(cls === "PostgresSaver" ? "langgraph.checkpoint.postgres" : "langgraph.store.postgres", cls);
        return `${name} = ${cls}(ConnectionPool(os.environ["DATABASE_URI"], kwargs={"autocommit": True, "row_factory": dict_row}))  # run ${name}.setup() once`;
      default:
        return `${name} = None  # TODO: ${cls}`;
    }
  }

  /** What to pass to compile() or create_agent(): the agent-server ones are injected, never passed. */
  private saved(e: Element): string[] {
    return out(this.m, e.id, K.persistence)
      .filter((x) => this.p(x).class !== "agent-server")
      .map((x) => `${x.kind === K.checkpointer ? "checkpointer" : "store"}=${py(x.id)}`);
  }

  /** Tools a model gets: @tools by name, an MCP server's spread, and a handoff tool per goto edge. */
  private tools(e: Element): string[] {
    const own = out(this.m, e.id, K.tools).map((t) => (t.kind === K.mcp ? `*${py(t.id)}` : py(t.id)));
    return [...own, ...outEdges(this.m, e.id, K.goto).map((x) => this.handoff(this.m.elements.get(x.to)!))];
  }

  /** The tool that hands the conversation to another node of the parent graph, as LangChain's docs write it. */
  private handoff(to: Element): string {
    const name = `transfer_to_${py(to.id)}`;
    this.imp.add("langchain.messages", "AIMessage", "ToolMessage");
    this.imp.add("langchain.tools", "ToolRuntime", "tool");
    this.imp.add("langgraph.types", "Command");
    this.helpers.set(
      name,
      `@tool\ndef ${name}(runtime: ToolRuntime) -> Command:\n    """Hand the conversation to ${doc(to.name)}."""\n    asked = next(msg for msg in reversed(runtime.state["messages"]) if isinstance(msg, AIMessage))\n    done = ToolMessage(content="Transferred to ${doc(to.name)}", tool_call_id=runtime.tool_call_id)\n    return Command(goto=${str(py(to.id))}, graph=Command.PARENT, update={"messages": [asked, done]})`,
    );
    return name;
  }

  private agent(e: Element): string {
    const p = this.p(e);
    const deep = e.kind === K.deepAgent;
    if (deep) this.imp.add("deepagents", "create_deep_agent");
    else this.imp.add("langchain.agents", "create_agent");
    const tools = this.tools(e);
    const mw = this.middleware(e);
    const subs = this.refs(e.id, K.subagents);
    const perms = this.refs(e.id, K.permissions);
    const backend = this.refs(e.id, K.usesBackend)[0];
    const args = [
      `model=${this.refs(e.id, K.model)[0] ?? str("TODO:model")}`,
      `tools=${items(tools)}`,
      `system_prompt=${str(p["system-prompt"] ?? "TODO")}`,
      ...(subs.length ? [`subagents=${items(subs)}`] : []),
      ...(p.skills ? [`skills=${strs(p.skills)}`] : []),
      ...(p.memory ? [`memory=${strs(p.memory)}`] : []),
      ...(backend ? [`backend=${backend}`] : []),
      ...(perms.length ? [`permissions=${items(perms)}`] : []),
      ...(p["interrupt-on"] ? [`interrupt_on=${this.interruptOn(p["interrupt-on"])}`] : []),
      ...this.middlewareArg(mw),
      ...(p["response-format"] ? [`response_format=${this.schema(p["response-format"])}`] : []),
      ...this.saved(e),
      `name=${str(py(e.id))}`,
    ];
    const limit = p["recursion-limit"] !== undefined ? `.with_config({"recursion_limit": ${String(p["recursion-limit"])}})` : "";
    return `${py(e.id)} = ${call(deep ? "create_deep_agent" : "create_agent", args)}${limit}`;
  }

  private middlewareArg(mw: string[]): string[] {
    if (mw.length === 0) return [];
    const line = (x: string) => {
      const [code, todo] = x.split("  # ");
      return `    ${code},${todo ? `  # ${todo}` : ""}`;
    };
    return [`middleware=[\n${mw.map(line).join("\n")}\n]`];
  }

  private schema(v: unknown): string {
    const name = py(String(v));
    this.imp.add("pydantic", "BaseModel");
    this.helpers.set(name, `class ${name}(BaseModel):\n    pass  # TODO: its fields`);
    return name;
  }

  private subagent(e: Element): string {
    const p = this.p(e);
    this.imp.add("deepagents", "SubAgent");
    const model = this.refs(e.id, K.model)[0];
    const tools = this.tools(e);
    const perms = this.refs(e.id, K.permissions);
    const args = [
      `name=${str(e.name)}`,
      `description=${str(p.description ?? "TODO")}`,
      `system_prompt=${str(p["system-prompt"] ?? "TODO")}`,
      ...(p.mode === "fork" ? [`mode="fork"`] : []),
      ...(model ? [`model=${model}`] : []),
      ...(tools.length ? [`tools=${items(tools)}`] : []),
      ...(p.skills ? [`skills=${strs(p.skills)}`] : []),
      ...(perms.length ? [`permissions=${items(perms)}`] : []),
      ...(p["interrupt-on"] ? [`interrupt_on=${this.interruptOn(p["interrupt-on"])}`] : []),
      ...this.middlewareArg(this.middleware(e)),
      ...(p["response-format"] ? [`response_format=${this.schema(p["response-format"])}`] : []),
    ];
    return `${py(e.id)} = ${call("SubAgent", args)}`;
  }

  private stateName(graph: Element): string {
    return `${pascal(graph.id)}State`;
  }

  private node(e: Element): string {
    const p = this.p(e);
    const goto = outEdges(this.m, e.id, K.goto).map((x) => str(py(x.to)));
    const ends = outEdges(this.m, e.id, K.end).length > 0;
    if (goto.length) {
      this.imp.add("langgraph.types", "Command");
      this.imp.add("typing", "Literal");
    }
    if (p.interrupt) this.imp.add("langgraph.types", "interrupt");
    const updates = writes(this.ctx, e);
    const update = `{${updates.map((c) => `${str(c)}: ...`).join(", ")}}`;
    const uses = [...out(this.m, e.id, K.model), ...out(this.m, e.id, K.tools), ...out(this.m, e.id, K.retriever)].map((x) => py(x.id));
    return [
      `${p.async === true ? "async " : ""}def ${py(e.id)}(state) -> ${goto.length ? `Command[Literal[${[...goto, ...(ends ? [`"__end__"`] : [])].join(", ")}]]` : "dict"}:`,
      `    """${doc(p.impl ?? e.name)}."""${p.effect === "read" ? "" : `  # effect: ${String(p.effect)}${p.idempotent === true ? ", idempotent" : ""}`}`,
      ...(p.interrupt ? [`    answer = interrupt(${str(p.interrupt)})  # the node runs again from its first line on resume`] : []),
      ...(uses.length ? [`    # TODO: call ${uses.join(", ")}`] : []),
      goto.length ? `    return Command(update=${update}, goto=${goto[0]})  # TODO: pick where to go` : `    return ${update}${updates.length ? "  # TODO" : ""}`,
    ].join("\n");
  }

  private stateClass(g: Element): string {
    this.imp.add("typing", "TypedDict");
    const lines = [...channelsOf(this.ctx, g)].map(([name, reducer]) => {
      if (!reducer) return `    ${name}: str  # TODO: its type`;
      this.imp.add("typing", "Annotated");
      if (reducer.startsWith("operator.")) this.imp.module("operator");
      else if (REDUCERS[reducer]) this.imp.add(...REDUCERS[reducer]!);
      else this.helpers.set(py(reducer), `def ${py(reducer)}(left, right):\n    return right  # TODO: how two updates of one channel merge`);
      return `    ${name}: Annotated[list, ${reducer.startsWith("operator.") ? reducer : py(reducer)}]`;
    });
    return `class ${this.stateName(g)}(TypedDict, total=False):\n${lines.length ? lines.join("\n") : "    pass  # TODO: its channels"}`;
  }

  private graph(g: Element): string {
    this.imp.add("langgraph.graph", "START", "StateGraph");
    const b = `${py(g.id)}_builder`;
    const nodes = graphNodes(this.m, g.id);
    const routers: string[] = [];
    /** One routing function for everything a node, or START, chooses between. */
    const routing = (from: string, source: string, choices: { route: unknown; to: string }[], sends: string[]): string => {
      const fn = `route_${from}`;
      const target = (to: string) => (to === "END" ? "END" : str(to));
      const label = (c: { route: unknown; to: string }) => str(c.route ?? (c.to === "END" ? "end" : c.to));
      if (sends.length) this.imp.add("langgraph.types", "Send");
      if (choices.some((c) => c.to === "END")) this.imp.add("langgraph.graph", "END");
      const body = sends.length
        ? `    return [Send(${str(sends[0])}, {"item": item}) for item in state.get("items", [])]  # TODO: what to fan out over${choices.length ? `, or one of ${choices.map(label).join(", ")}` : ""}`
        : `    return ${label(choices[0]!)}  # TODO: ${choices.map(label).join(" or ")}`;
      routers.push(`def ${fn}(state):\n${body}`);
      const map = [...choices.map((c) => `${label(c)}: ${target(c.to)}`), ...sends.map((s) => `${str(s)}: ${str(s)}`)];
      return `${b}.add_conditional_edges(${source}, ${fn}, {${map.join(", ")}})`;
    };
    const lines = [`${b} = StateGraph(${this.stateName(g)})`];
    for (const n of nodes) {
      const p = this.p(n);
      const args = [str(py(n.id)), py(n.id)];
      if (n.kind === K.node) {
        if (p["max-attempts"] !== undefined) {
          this.imp.add("langgraph.types", "RetryPolicy");
          args.push(`retry_policy=RetryPolicy(max_attempts=${String(p["max-attempts"])})`);
        }
        if (p.timeout) args.push(`timeout=${seconds(p.timeout)}`);
        if (p["error-handler"] === true) {
          this.imp.add("langgraph.errors", "NodeError");
          this.helpers.set("on_node_error", `def on_node_error(state, error: NodeError):\n    return {}  # TODO: what the graph does once retries are spent`);
          args.push("error_handler=on_node_error");
        }
        if (p.defer === true) args.push("defer=True");
      }
      lines.push(`${b}.add_node(${args.join(", ")})`);
    }
    const starts = outEdges(this.m, g.id, K.start);
    lines.push(...starts.filter((e) => e.props.route === undefined).map((e) => `${b}.add_edge(START, ${str(py(e.to))})`));
    const entry = starts.filter((e) => e.props.route !== undefined);
    if (entry.length) lines.push(routing(py(g.id), "START", entry.map((e) => ({ route: e.props.route, to: py(e.to) })), []));
    for (const n of nodes) {
      const name = str(py(n.id));
      const ends = outEdges(this.m, n.id, K.end).filter((e) => e.to === g.id);
      const chosen = [...outEdges(this.m, n.id, K.conditional).map((e) => ({ route: e.props.route, to: py(e.to) })), ...ends.filter((e) => e.props.route !== undefined).map((e) => ({ route: e.props.route, to: "END" }))];
      const sends = outEdges(this.m, n.id, K.send).map((e) => py(e.to));
      lines.push(...outEdges(this.m, n.id, K.edge).map((e) => `${b}.add_edge(${name}, ${str(py(e.to))})`));
      if (chosen.length || sends.length) lines.push(routing(py(n.id), name, chosen, sends));
      // A node that returns Command(goto) ends the run with goto=END, so it takes no edge to END.
      if (ends.some((e) => e.props.route === undefined) && !(n.kind === K.node && outEdges(this.m, n.id, K.goto).length)) {
        this.imp.add("langgraph.graph", "END");
        lines.push(`${b}.add_edge(${name}, END)`);
      }
    }
    const p = this.p(g);
    const limit = p["recursion-limit"] !== undefined ? `.with_config({"recursion_limit": ${String(p["recursion-limit"])}})` : "";
    lines.push(`${py(g.id)} = ${b}.compile(${[...this.saved(g), `name=${str(py(g.id))}`].join(", ")})${limit}`);
    return [this.stateClass(g), ...routers, lines.join("\n")].join("\n\n\n");
  }
}

const agentFile = (m: Model, ctx: RuleCtx): SourceFile | undefined => {
  const w = new Writer(m, ctx);
  const blocks = order(m).map((e) => w.block(e)).filter((b) => b !== undefined);
  if (blocks.length === 0) return undefined;
  const count = els(m, ...RUNNABLES).length;
  return {
    path: "agent.py",
    text: [`# From a Cartograph design (${count} graph${count === 1 ? "" : "s"}). A skeleton: bodies are TODOs, the structure is the design's.\n${w.imp.toString()}`, ...w.helpers.values(), ...blocks].join("\n\n\n") + "\n",
  };
};

/** The langgraph.json of one Agent Server deployment. */
const serverFile = (m: Model, ctx: RuleCtx, d: Element, only: boolean): SourceFile => {
  const graphs = Object.fromEntries(outEdges(m, d.id, K.graphs).map((e) => [String(e.props["graph-id"] ?? py(e.to)), `./agent.py:${py(e.to)}`]));
  const auth = ctx.props(d).auth === "custom" ? { auth: { path: "./auth.py:auth" } } : {};
  return { path: only ? "langgraph.json" : `${py(d.id)}/langgraph.json`, text: `${JSON.stringify({ dependencies: ["."], graphs, env: ".env", ...auth }, null, 2)}\n` };
};

/** Offline experiments: one evaluate() per dataset and graph, one stub per evaluator. */
const evalFile = (m: Model, ctx: RuleCtx): SourceFile | undefined => {
  const runs = els(m, K.dataset).flatMap((d) => out(m, d.id, K.experiment).map((g) => [d, g] as const));
  if (runs.length === 0) return undefined;
  const scorers = [...new Map(runs.flatMap(([d]) => out(m, d.id, K.evaluators)).map((e) => [e.id, e])).values()];
  const imports = [`from langsmith import evaluate`, ``, `from agent import ${[...new Set(runs.map(([, g]) => py(g.id)))].sort().join(", ")}`].join("\n");
  const stubs = scorers.map((e) => {
    const p = ctx.props(e);
    const judge = out(m, e.id, K.model)[0];
    return `def ${py(e.id)}(outputs: dict${p["needs-reference"] === true ? ", reference_outputs: dict" : ""}) -> dict:\n    """${doc(e.name)} (${String(p.type)}${judge ? `, judged by ${String(ctx.props(judge).model ?? judge.id)}` : ""})."""\n    return {"key": ${str(p["feedback-key"] ?? py(e.id))}, "score": ...}  # TODO`;
  });
  const calls = runs.map(([d, g]) => `    ${call("evaluate", [py(g.id), `data=${str(d.name)}`, `evaluators=${items(out(m, d.id, K.evaluators).map((e) => py(e.id)))}`, `experiment_prefix=${str(py(g.id))}`]).replace(/\n/g, "\n    ")}`);
  return { path: "evals.py", text: [imports, ...stubs, `if __name__ == "__main__":\n${calls.join("\n")}`].join("\n\n\n") + "\n" };
};

/** Every file of the design: agent.py, langgraph.json per Agent Server, evals.py. */
export const toPython = (m: Model, ctx: RuleCtx): SourceFile[] => {
  const servers = els(m, K.deployment).filter((d) => onServer(ctx, d));
  return [agentFile(m, ctx), ...servers.map((d) => serverFile(m, ctx, d, servers.length === 1)), evalFile(m, ctx)].filter((f) => f !== undefined);
};
