import type { Adapter, Facts } from "@cartograph/addon-reliability";
import type { Edge, Element, Model, RuleCtx } from "@cartograph/core";
import { appsOf, effectOf, out } from "./graph.ts";
import { AGENTS, K, OPENAPI_TIMEOUT, TOOLS } from "./kinds.ts";

/**
 * ADK seen by the reliability lens. Model calls, toolset calls, A2A calls and the Runner's services
 * are network calls; sub-agents, AgentTools and a Workflow's edges run in the same process, so the
 * lens follows a flow through them as handoffs. What only ADK knows stays here: an OpenAPIToolset
 * waits 600s unless told otherwise, ReflectAndRetryToolPlugin retries every tool call of the App,
 * and the Vertex AI and GCS services keep their data on Google's side.
 */

const isEdge = (t: Element | Edge): t is Edge => "from" in t;
const has = (kinds: readonly string[], k: string | undefined) => k !== undefined && kinds.includes(k);

/** Retries a plugin adds to every tool call of the apps that can reach this agent. */
const pluginRetries = (m: Model, ctx: RuleCtx, agent: Element): { value: number; source: string } | undefined => {
  for (const app of appsOf(m, agent.id))
    for (const p of out(m, app.id, K.plugins)) {
      const r = ctx.props(p)["max-retries"];
      if (r !== undefined) return { value: Number(r), source: `${p.id} (${String(ctx.props(p).class ?? "plugin")})` };
    }
  return undefined;
};

const timeoutOf = (ctx: RuleCtx, t: Element): { value: string; source: string } | undefined => {
  const p = ctx.props(t);
  if (p.timeout) return { value: String(p.timeout), source: "timeout" };
  if (t.kind === K.openapi) return { value: OPENAPI_TIMEOUT, source: "OpenAPIToolset default: httpx timeout 600s" };
  return undefined;
};

const toolCallFacts = (m: Model, ctx: RuleCtx, agent: Element, t: Element): Facts => {
  const to = timeoutOf(ctx, t);
  const r = pluginRetries(m, ctx, agent);
  const effect = effectOf(m, ctx, t);
  const idempotent = effect === "read" || (effect === "write" && ctx.props(t).idempotent === true);
  return {
    ...(to ? { timeout: to.value } : {}),
    ...(r ? { retries: r.value } : {}),
    idempotent,
    source: {
      ...(to ? { timeout: to.source } : {}),
      ...(r ? { retries: r.source } : {}),
      idempotent: effect === "read" ? "effect=read: changes nothing" : idempotent ? "idempotent" : `effect=${effect}`,
    },
  };
};

/** What runs in the App's own process. Toolsets and remote agents are someone else's servers. */
const INSIDE: readonly string[] = [...AGENTS.filter((k) => k !== K.remote), K.functionTool, K.longRunning];

const MANAGED = ["VertexAiSessionService", "VertexAiMemoryBankService", "VertexAiRagMemoryService", "GcsArtifactService"];

export const adkReliability: Adapter = {
  addon: "adk",
  nodes: {
    ...Object.fromEntries(AGENTS.map((k) => [k, "service" as const])),
    [K.app]: "service",
    [K.llm]: "service",
    ...Object.fromEntries(TOOLS.map((k) => [k, "service" as const])),
    // In-process steps: a flow passes through them and no node check applies.
    [K.functionNode]: "message",
    [K.requestInput]: "message",
    [K.agentTool]: "message",
    [K.builtIn]: "message",
    [K.sessions]: "store",
    [K.memory]: "store",
    [K.artifacts]: "store",
    [K.plugin]: "infra",
    [K.credential]: "infra",
    [K.evalSet]: "infra",
  },
  edges: {
    [K.rootAgent]: { role: "handoff" },
    [K.subAgents]: (e, m) => (m.elements.get(e.to)?.kind === K.remote ? { role: "call" } : { role: "handoff" }),
    [K.agent]: (e, m) => (m.elements.get(e.to)?.kind === K.remote ? { role: "call" } : { role: "handoff" }),
    [K.start]: { role: "handoff" },
    [K.edge]: (e, m) => (m.elements.get(e.to)?.kind === K.remote ? { role: "call" } : { role: "handoff" }),
    [K.model]: { role: "call" },
    // A FunctionTool runs in the agent's process, but what it wraps is usually a network call: it is checked as one.
    // Built-in tools (google_search...) run inside the model call, on Google's side.
    [K.tools]: (e, m) => (has([K.agentTool, K.builtIn], m.elements.get(e.to)?.kind) ? { role: "handoff" } : { role: "call" }),
    // Every turn loads the session and appends its events: the session service is on every request's path,
    // which also makes the App a flow's entry. Memory and artifacts are read when a tool asks; their
    // durability is what matters, and adk.ephemeral-services checks it.
    [K.service]: (e, m) => (m.elements.get(e.to)?.kind === K.sessions ? { role: "call" } : undefined),
  },
  facts: (t, m, ctx) => {
    if (!isEdge(t)) {
      const p = ctx.props(t);
      const critical = p.critical === true;
      if (t.kind === K.app) return { critical, ...(p.instances !== undefined ? { instances: Number(p.instances), source: { instances: "instances" } } : {}) };
      if (t.kind === K.llm) return { instances: Infinity, ...(p.fallback ? { fallback: String(p.fallback) } : {}), source: { instances: "hosted model: replicas are the provider's" } };
      if (has([K.sessions, K.memory, K.artifacts], t.kind)) {
        const cls = String(p.class);
        if (MANAGED.includes(cls)) return { replicas: Infinity, durableWrites: true, source: { replicas: `${cls}: managed by Google Cloud`, durableWrites: cls } };
        if (cls.startsWith("InMemory")) return { replicas: 1, durableWrites: false, source: { replicas: `${cls}: lives in the process`, durableWrites: cls } };
        return {};
      }
      // Agents, nodes and function tools run inside the App: as many instances as the fewest of its apps.
      if (!INSIDE.includes(t.kind)) return p.critical !== undefined ? { critical } : {};
      const apps = appsOf(m, t.id).map((a) => ctx.props(a).instances).filter((i) => i !== undefined).map(Number);
      return { critical, ...(apps.length ? { instances: Math.min(...apps), source: { instances: "runs inside its App" } } : {}) };
    }
    const from = m.elements.get(t.from)!;
    const to = m.elements.get(t.to)!;
    switch (t.kind) {
      case K.model: {
        const p = ctx.props(to);
        return {
          ...(p.timeout ? { timeout: String(p.timeout) } : {}),
          ...(p.retries !== undefined ? { retries: Number(p.retries) } : {}),
          ...(p.fallback ? { fallback: String(p.fallback) } : {}),
          idempotent: true,
          source: { ...(p.timeout ? { timeout: `${to.id} timeout` } : {}), ...(p.retries !== undefined ? { retries: `${to.id} retries` } : {}), idempotent: "a completion changes nothing" },
        };
      }
      case K.tools:
        return has([K.agentTool, K.builtIn], to.kind) ? {} : toolCallFacts(m, ctx, from, to);
      case K.subAgents:
      case K.agent:
      case K.edge:
        return to.kind === K.remote ? toolCallFacts(m, ctx, from, to) : {};
      default:
        return {};
    }
  },
  refines: {
    "reliability.not-durable": { rules: ["adk.ephemeral-services"], kinds: [K.sessions, K.artifacts, K.memory] },
  },
};
