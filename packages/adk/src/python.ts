import type { Element, Model, RuleCtx, Value } from "@cartograph/core";
import { all, els, graphNodes, out, outEdges } from "./graph.ts";
import { AGENTS, CALLBACKS, K, listOf } from "./kinds.ts";

/**
 * The design as an ADK Python agent.py: every class, argument and edge the diagram shows, with
 * the bodies left as TODOs. It is a skeleton to start from, not a build step: the design stays
 * the source of truth for structure, the code for behaviour. Import paths follow the ADK Python
 * docs; check them against the version you pin.
 */

const py = (id: string): string => {
  const s = id.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(s) ? `_${s}` : s;
};
const str = (v: Value | undefined): string => JSON.stringify(String(v ?? ""));
const pyBool = (b: boolean) => (b ? "True" : "False");
const route = (v: Value): string => (typeof v === "boolean" ? pyBool(v) : typeof v === "number" ? String(v) : JSON.stringify(v));

const SIGNATURES: Record<(typeof CALLBACKS)[number], string> = {
  before_agent_callback: "callback_context",
  after_agent_callback: "callback_context",
  before_model_callback: "callback_context, llm_request",
  after_model_callback: "callback_context, llm_response",
  on_model_error_callback: "callback_context, llm_request, error",
  before_tool_callback: "tool, args, tool_context",
  after_tool_callback: "tool, args, tool_context, tool_response",
  on_tool_error_callback: "tool, args, tool_context, error",
};

/** Plugins whose module the ADK docs name. Others get a TODO. */
const PLUGIN_MODULES: Record<string, string> = { LoggingPlugin: "google.adk.plugins.logging_plugin" };

/** A Workflow's nodes in the order a run meets them: breadth first from START. */
const bfs = (m: Model, workflow: string): Element[] => {
  const seen = new Set<string>();
  const queue = [...out(m, workflow, K.start)];
  const result: Element[] = [];
  while (queue.length) {
    const n = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    result.push(n);
    queue.push(...out(m, n.id, K.edge));
  }
  return result;
};

class Imports {
  private readonly from = new Map<string, Set<string>>();
  add(module: string, ...names: string[]) {
    const s = this.from.get(module) ?? new Set<string>();
    names.forEach((n) => s.add(n));
    this.from.set(module, s);
  }
  toString(): string {
    return [...this.from]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, ns]) => `from ${m} import ${[...ns].sort().join(", ")}`)
      .join("\n");
  }
}

/** Children before parents, so every name is defined before it is used. */
const order = (m: Model): Element[] => {
  const done = new Set<string>();
  const result: Element[] = [];
  const deps = (e: Element): Element[] => {
    if (e.kind === K.workflow) return graphNodes(m, e.id);
    if (e.kind === K.agentTool) return out(m, e.id, K.agent);
    return [...out(m, e.id, K.subAgents), ...out(m, e.id, K.tools)];
  };
  const visit = (e: Element, path: Set<string>) => {
    if (done.has(e.id) || path.has(e.id)) return;
    path.add(e.id);
    deps(e).forEach((d) => visit(d, path));
    path.delete(e.id);
    done.add(e.id);
    result.push(e);
  };
  for (const e of all(m)) visit(e, new Set());
  return result;
};

const modelArg = (m: Model, ctx: RuleCtx, imp: Imports, agent: Element): string | undefined => {
  const llm = out(m, agent.id, K.model)[0];
  if (!llm) return undefined;
  const p = ctx.props(llm);
  const name = p.model ? String(p.model) : llm.id;
  switch (p.class) {
    case "LiteLlm":
      imp.add("google.adk.models.lite_llm", "LiteLlm");
      return `LiteLlm(model=${str(name)})`;
    case "AnthropicLlm":
      imp.add("google.adk.models.anthropic_llm", "AnthropicLlm");
      return `AnthropicLlm(model=${str(name)})`;
    case "ApigeeLlm":
      imp.add("google.adk.models.apigee_llm", "ApigeeLlm");
      return `ApigeeLlm(model=${str(name)})  # TODO: proxy_url`;
    default:
      // Gemini, and Claude on Agent Platform: a model string is enough.
      return str(name);
  }
};

const toolRef = (m: Model, ctx: RuleCtx, imp: Imports, t: Element): string => {
  const p = ctx.props(t);
  if (t.kind === K.builtIn) {
    const bypass = p["bypass-multi-tools-limit"] === true;
    switch (p.tool) {
      case "google_search":
        if (bypass) {
          imp.add("google.adk.tools.google_search_tool", "GoogleSearchTool");
          return "GoogleSearchTool(bypass_multi_tools_limit=True)";
        }
        imp.add("google.adk.tools", "google_search");
        return "google_search";
      case "vertex_ai_search":
        imp.add("google.adk.tools", "VertexAiSearchTool");
        return `VertexAiSearchTool(data_store_id="TODO"${bypass ? ", bypass_multi_tools_limit=True" : ""})`;
      default:
        imp.add("google.adk.tools", String(p.tool));
        return String(p.tool);
    }
  }
  return py(t.id);
};

/** Writes agent.py for the design: models, tools, agents, workflows, then the App and its Runner. */
export const toPython = (m: Model, ctx: RuleCtx): string => {
  const imp = new Imports();
  const blocks: string[] = [];
  const callbackStubs: string[] = [];

  for (const e of order(m)) {
    const p = ctx.props(e);
    const name = py(e.id);
    const desc = p.description ? `    description=${str(p.description)},\n` : "";
    switch (e.kind) {
      case K.functionTool:
      case K.longRunning: {
        imp.add("google.adk.tools", "ToolContext");
        const body = [
          `    """${String(p.impl ?? "TODO: what it does")}. Effect: ${String(p.effect)}."""`,
          ...listOf(p["writes-state"]).map((k) => `    tool_context.state[${str(k)}] = ...  # TODO`),
          ...(p.escalates === true
            ? ["    tool_context.actions.escalate = True  # ends the enclosing LoopAgent", "    return {}"]
            : e.kind === K.longRunning
              ? ['    return {"status": "pending"}  # the run pauses; the client sends the result back']
              : ["    raise NotImplementedError"]),
        ];
        const fn = `def ${name}(tool_context: ToolContext) -> dict:  # TODO: its parameters\n${body.join("\n")}`;
        const confirm = p["require-confirmation"] === true ? ", require_confirmation=True" : "";
        if (e.kind === K.longRunning) {
          imp.add("google.adk.tools", "LongRunningFunctionTool");
          blocks.push(`${fn.replace(`def ${name}(`, `def _${name}(`)}\n\n${name} = LongRunningFunctionTool(func=_${name}${confirm})`);
        } else if (confirm) {
          imp.add("google.adk.tools", "FunctionTool");
          blocks.push(`${fn.replace(`def ${name}(`, `def _${name}(`)}\n\n${name} = FunctionTool(_${name}${confirm})`);
        } else blocks.push(fn);
        break;
      }
      case K.mcp: {
        imp.add("google.adk.tools.mcp_tool", "McpToolset");
        imp.add("google.adk.tools.mcp_tool.mcp_session_manager", String(p.connection));
        const conn =
          p.connection === "StdioConnectionParams"
            ? `StdioConnectionParams(server_params=StdioServerParameters(command="TODO"))`
            : `${String(p.connection)}(url=${str(p.url ?? "TODO")})`;
        if (p.connection === "StdioConnectionParams") imp.add("mcp", "StdioServerParameters");
        const filter = listOf(p["tool-filter"]);
        blocks.push(`${name} = McpToolset(\n    connection_params=${conn},\n${filter.length ? `    tool_filter=${JSON.stringify(filter)},\n` : ""})`);
        break;
      }
      case K.openapi:
        imp.add("google.adk.tools.openapi_tool.openapi_spec_parser.openapi_toolset", "OpenAPIToolset");
        blocks.push(`${name} = OpenAPIToolset(spec_str=open(${str(p.spec ?? "openapi.json")}).read(), spec_str_type="json")`);
        break;
      case K.toolset:
        blocks.push(`${name} = None  # TODO: ${String(p.class ?? "a BaseToolset")}`);
        break;
      case K.agentTool: {
        imp.add("google.adk.tools.agent_tool", "AgentTool");
        const inner = out(m, e.id, K.agent)[0];
        blocks.push(`${name} = AgentTool(agent=${inner ? py(inner.id) : "TODO"}${p["skip-summarization"] === true ? ", skip_summarization=True" : ""})`);
        break;
      }
      case K.functionNode: {
        imp.add("google.adk.workflow", "node");
        const routes = listOf(p.routes);
        if (routes.length) imp.add("google.adk.events", "Event");
        blocks.push(
          `@node(name=${str(name)}${p["rerun-on-resume"] === true ? ", rerun_on_resume=True" : ""})\ndef ${name}(node_input):\n    """${String(p.impl ?? "TODO")}${routes.length ? `. Routes: ${routes.join(", ")}` : ""}."""\n` +
            (routes.length ? `    return Event(route=${str(routes[0])})  # TODO: pick the route` : "    return node_input  # TODO"),
        );
        break;
      }
      case K.requestInput:
        imp.add("google.adk.workflow", "node");
        imp.add("google.adk.events", "RequestInput");
        blocks.push(
          `@node(name=${str(name)})\ndef ${name}(node_input):\n    return RequestInput(message=${str(p.message ?? "TODO")}${p["response-schema"] ? `, response_schema=${String(p["response-schema"])}` : ""})`,
        );
        break;
      case K.llmAgent: {
        imp.add("google.adk.agents", "LlmAgent");
        const model = modelArg(m, ctx, imp, e);
        const tools = out(m, e.id, K.tools).map((t) => toolRef(m, ctx, imp, t));
        const subs = out(m, e.id, K.subAgents).map((s) => py(s.id));
        const cbs = listOf(p.callbacks) as (typeof CALLBACKS)[number][];
        for (const cb of cbs) callbackStubs.push(`def ${name}_${cb}(${SIGNATURES[cb]}):\n    return None  # TODO: None lets the call go on`);
        const args = [
          `    name=${str(name)},`,
          ...(model ? [`    model=${model},`] : []),
          ...(p.description ? [`    description=${str(p.description)},`] : []),
          `    instruction=${str(p.instruction ?? "TODO")},`,
          ...(p.mode ? [`    mode=${str(p.mode)},`] : []),
          ...(tools.length ? [`    tools=[${tools.join(", ")}],`] : []),
          ...(subs.length ? [`    sub_agents=[${subs.join(", ")}],`] : []),
          ...(p["output-key"] ? [`    output_key=${str(p["output-key"])},`] : []),
          ...(p["output-schema"] ? [`    output_schema=${String(p["output-schema"])},  # TODO: define it`] : []),
          ...(p["input-schema"] ? [`    input_schema=${String(p["input-schema"])},  # TODO: define it`] : []),
          ...(p["include-contents"] === "none" ? [`    include_contents="none",`] : []),
          ...(p.planner ? [`    planner=${String(p.planner)}(),`] : []),
          ...(p["code-executor"] ? [`    code_executor=${String(p["code-executor"])}(),`] : []),
          ...(p["disallow-transfer-to-parent"] === true ? ["    disallow_transfer_to_parent=True,"] : []),
          ...(p["disallow-transfer-to-peers"] === true ? ["    disallow_transfer_to_peers=True,"] : []),
          ...cbs.map((cb) => `    ${cb}=${name}_${cb},`),
        ];
        if (p.planner) imp.add("google.adk.planners", String(p.planner));
        if (p["code-executor"]) imp.add("google.adk.code_executors", String(p["code-executor"]));
        blocks.push(`${name} = LlmAgent(\n${args.join("\n")}\n)`);
        break;
      }
      case K.sequential:
      case K.parallel:
      case K.loop: {
        const cls = e.kind === K.sequential ? "SequentialAgent" : e.kind === K.parallel ? "ParallelAgent" : "LoopAgent";
        imp.add("google.adk.agents", cls);
        const max = e.kind === K.loop && p["max-iterations"] !== undefined ? `    max_iterations=${String(p["max-iterations"])},\n` : "";
        blocks.push(`${name} = ${cls}(  # deprecated in ADK 2.x: a Workflow says this as a graph\n    name=${str(name)},\n${desc}    sub_agents=[${out(m, e.id, K.subAgents).map((s) => py(s.id)).join(", ")}],\n${max})`);
        break;
      }
      case K.custom:
        imp.add("google.adk.agents", "BaseAgent");
        blocks.push(`class ${name[0]!.toUpperCase()}${name.slice(1)}(BaseAgent):\n    async def _run_async_impl(self, ctx):\n        """${String(p.impl ?? "TODO")}"""\n        yield  # TODO: yield Events\n\n${name} = ${name[0]!.toUpperCase()}${name.slice(1)}(name=${str(name)})`);
        break;
      case K.remote: {
        imp.add("google.adk.agents.remote_a2a_agent", "RemoteA2aAgent", "AGENT_CARD_WELL_KNOWN_PATH");
        const card = p["agent-card"] ? str(p["agent-card"]) : `"https://TODO" + AGENT_CARD_WELL_KNOWN_PATH`;
        blocks.push(`${name} = RemoteA2aAgent(\n    name=${str(name)},\n${desc}    agent_card=${card},\n${p["use-legacy"] === false ? "    use_legacy=False,\n" : ""})`);
        break;
      }
      case K.workflow: {
        imp.add("google.adk", "Workflow");
        const rows = [
          ...out(m, e.id, K.start).map((n) => `        ("START", ${py(n.id)}),`),
          ...bfs(m, e.id).flatMap((n) => {
            const es = outEdges(m, n.id, K.edge);
            const plain = es.filter((x) => x.props.route === undefined);
            const routed = es.filter((x) => x.props.route !== undefined);
            return [
              ...plain.map((x) => `        (${py(n.id)}, ${py(x.to)}),${x.props.default === true ? "  # default route" : ""}`),
              ...(routed.length ? [`        (${py(n.id)}, {${routed.map((x) => `${route(x.props.route!)}: ${py(x.to)}`).join(", ")}}),`] : []),
            ];
          }),
        ];
        blocks.push(`${name} = Workflow(\n    name=${str(name)},\n    edges=[\n${rows.join("\n")}\n    ],\n)`);
        break;
      }
    }
  }

  for (const app of els(m, K.app)) {
    const p = ctx.props(app);
    const name = py(app.id);
    const root = out(m, app.id, K.rootAgent)[0];
    const unknownPlugins: string[] = [];
    imp.add("google.adk.apps", "App");
    imp.add("google.adk.runners", "Runner");
    const plugins = out(m, app.id, K.plugins).map((pl) => {
      const cls = String(ctx.props(pl).class ?? py(pl.id));
      const mod = PLUGIN_MODULES[cls];
      if (mod) imp.add(mod, cls);
      else unknownPlugins.push(cls);
      return `${cls}()`;
    });
    const args = [
      `    name=${str(name)},`,
      `    root_agent=${root ? py(root.id) : "TODO"},`,
      ...(plugins.length ? [`    plugins=[${plugins.join(", ")}],${unknownPlugins.length ? `  # TODO: import ${unknownPlugins.join(", ")}` : ""}`] : []),
      ...(p.compaction === "token" ? ["    events_compaction_config=EventsCompactionConfig(token_threshold=TODO, event_retention_size=TODO),"] : []),
      ...(p.compaction === "sliding-window" ? ["    events_compaction_config=EventsCompactionConfig(compaction_interval=TODO, overlap_size=TODO),"] : []),
      ...(p["context-cache"] === true ? ["    context_cache_config=ContextCacheConfig(),"] : []),
      ...(p.resumable === true ? ["    resumability_config=ResumabilityConfig(),  # TODO: check its fields in your ADK version"] : []),
    ];
    if (p.compaction !== "none") imp.add("google.adk.apps.app", "EventsCompactionConfig");
    if (p["context-cache"] === true) imp.add("google.adk.agents.context_cache_config", "ContextCacheConfig");
    if (p.resumable === true) imp.add("google.adk.apps", "ResumabilityConfig");
    const services = out(m, app.id, K.service).map((s) => {
      const cls = String(ctx.props(s).class);
      const mod = s.kind === K.sessions ? "google.adk.sessions" : s.kind === K.memory ? "google.adk.memory" : "google.adk.artifacts";
      imp.add(mod, cls);
      const arg = s.kind === K.sessions ? "session_service" : s.kind === K.memory ? "memory_service" : "artifact_service";
      const init =
        cls === "DatabaseSessionService" ? `db_url=${str(ctx.props(s).db ?? "TODO")}` : cls === "GcsArtifactService" ? `bucket_name=${str(ctx.props(s).bucket ?? "TODO")}` : "";
      return `    ${arg}=${cls}(${init}),${cls.startsWith("VertexAi") ? "  # TODO: project, location, agent engine" : ""}`;
    });
    blocks.push(`${name} = App(\n${args.join("\n")}\n)\n\nrunner = Runner(\n    app=${name},\n${services.join("\n")}\n)`);
    if (p.exposed === "a2a" && root) {
      imp.add("google.adk.a2a.utils.agent_to_a2a", "to_a2a");
      blocks.push(`# A2A: serve with uvicorn; the agent card is at /.well-known/agent-card.json\na2a_app = to_a2a(${py(root.id)}, port=8001)`);
    }
  }

  if (blocks.length === 0) return "# no ADK elements in this model\n";
  const agents = all(m).filter((e) => (AGENTS as readonly string[]).includes(e.kind)).length;
  return [
    `# agent.py, from a Cartograph design (${agents} agents). A skeleton: bodies are TODOs, structure is the design's.`,
    `# Import paths follow the ADK Python docs; check them against the ADK version you pin.`,
    imp.toString(),
    ...callbackStubs,
    ...blocks,
  ].join("\n\n") + "\n";
};
