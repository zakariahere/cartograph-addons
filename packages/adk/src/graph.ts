import { type Edge, type Element, type Model, type RuleCtx, byKey } from "@cartograph/core";
import { AGENTS, K, TOOLSETS, listOf } from "./kinds.ts";

/** Walks over an ADK design, shared by the rules, the code export and the lens adapter. */

export const els = (m: Model, ...kinds: string[]): Element[] =>
  [...m.elements.values()].filter((e) => kinds.includes(e.kind)).sort((a, b) => byKey(a.id, b.id));

/** Every element, in id order. */
export const all = (m: Model): Element[] => [...m.elements.values()].sort((a, b) => byKey(a.id, b.id));

const edges = (m: Model, kind: string, end: "from" | "to", id: string): Edge[] =>
  [...m.edges.values()].filter((e) => e.kind === kind && e[end] === id).sort((a, b) => byKey(a.id, b.id));

export const outEdges = (m: Model, id: string, kind: string): Edge[] => edges(m, kind, "from", id);
export const inEdges = (m: Model, id: string, kind: string): Edge[] => edges(m, kind, "to", id);
/** Elements `id` points at with `kind` edges, in their `order` when they have one. */
export const out = (m: Model, id: string, kind: string): Element[] =>
  outEdges(m, id, kind)
    .sort((a, b) => Number(a.props.order ?? Infinity) - Number(b.props.order ?? Infinity) || byKey(a.to, b.to))
    .map((e) => m.elements.get(e.to)!);
export const into = (m: Model, id: string, kind: string): Element[] => inEdges(m, id, kind).map((e) => m.elements.get(e.from)!);

export const isAgent = (e: Element): boolean => (AGENTS as readonly string[]).includes(e.kind);

/** The agents a node hands work to: sub_agents, AgentTools' agents, a Workflow's nodes. */
export const children = (m: Model, id: string): Element[] => {
  const seen = new Map<string, Element>();
  const add = (x: Element) => seen.set(x.id, x);
  out(m, id, K.subAgents).forEach(add);
  for (const t of out(m, id, K.tools)) if (t.kind === K.agentTool) out(m, t.id, K.agent).forEach(add);
  if (m.elements.get(id)?.kind === K.workflow) graphNodes(m, id).forEach(add);
  return [...seen.values()];
};

/** Every node a Workflow reaches from START. */
export const graphNodes = (m: Model, workflow: string): Element[] => {
  const seen = new Map<string, Element>();
  const walk = (n: Element) => {
    if (seen.has(n.id)) return;
    seen.set(n.id, n);
    out(m, n.id, K.edge).forEach(walk);
  };
  out(m, workflow, K.start).forEach(walk);
  return [...seen.values()].sort((a, b) => byKey(a.id, b.id));
};

/** Everything below a node, itself included: its children, their children, and the tools of each. */
export const subtree = (m: Model, id: string): Element[] => {
  const seen = new Map<string, Element>();
  const walk = (x: Element) => {
    if (seen.has(x.id)) return;
    seen.set(x.id, x);
    children(m, x.id).forEach(walk);
    out(m, x.id, K.tools).forEach((t) => seen.set(t.id, t));
  };
  walk(m.elements.get(id)!);
  return [...seen.values()];
};

/** The parents that list an agent in their sub_agents. ADK allows one. */
export const parents = (m: Model, id: string): Element[] => into(m, id, K.subAgents);

/** The model an LlmAgent runs on: its own, or its nearest LlmAgent ancestor's (template workflows and custom agents are skipped). */
export const modelOf = (m: Model, agent: Element, seen = new Set<string>()): { llm?: Element; from?: Element } => {
  const own = out(m, agent.id, K.model)[0];
  if (own) return { llm: own, from: agent };
  seen.add(agent.id);
  // Only LlmAgents have a model edge, so walking up through any parent finds the nearest LlmAgent's.
  for (const p of parents(m, agent.id)) {
    if (seen.has(p.id)) continue;
    const r = modelOf(m, p, seen);
    if (r.llm) return r;
  }
  return {};
};

/** The apps whose run can reach this element. */
export const appsOf = (m: Model, id: string): Element[] =>
  els(m, K.app).filter((a) => out(m, a.id, K.rootAgent).some((r) => subtree(m, r.id).some((x) => x.id === id)));

/** The service of one kind an app's Runner holds. */
export const serviceOf = (m: Model, app: string, kind: string): Element | undefined => out(m, app, K.service).find((s) => s.kind === kind);

/** State keys an element writes: an LlmAgent's output_key, a function's writes-state. */
export const writes = (ctx: RuleCtx, e: Element): string[] => {
  const p = ctx.props(e);
  return [...(p["output-key"] ? [String(p["output-key"])] : []), ...listOf(p["writes-state"])];
};

/** Tools an LlmAgent offers its model, counting a toolset's tools. */
export const toolCount = (m: Model, ctx: RuleCtx, agent: string): number =>
  out(m, agent, K.tools).reduce((n, t) => {
    if (!(TOOLSETS as readonly string[]).includes(t.kind)) return n + 1;
    const p = ctx.props(t);
    const filtered = listOf(p["tool-filter"]).length;
    return n + (filtered || Number(p["tool-count"] ?? 1));
  }, 0);

export type Effect = "read" | "write" | "irreversible";
const RANK = { read: 0, write: 1, irreversible: 2 } as const;
const worst = (xs: Effect[]): Effect => xs.reduce<Effect>((w, e) => (RANK[e] > RANK[w] ? e : w), "read");

/** The worst a call to this can do. Agents: the worst of everything below them. */
export const effectOf = (m: Model, ctx: RuleCtx, t: Element, seen = new Set<string>()): Effect => {
  if (t.kind === K.builtIn) return "read";
  if (t.kind === K.agentTool) return worst(out(m, t.id, K.agent).map((a) => effectOf(m, ctx, a, seen)));
  if (!isAgent(t) || t.kind === K.remote) return (ctx.props(t).effect as Effect | undefined) ?? "read";
  if (seen.has(t.id)) return "read";
  seen.add(t.id);
  return worst([...children(m, t.id), ...out(m, t.id, K.tools)].map((c) => effectOf(m, ctx, c, seen)));
};

/** Agents that reach a tool through their own tools and AgentTools (not through transfers: the sub-agent calls it). */
export const callersOf = (m: Model, tool: string): Element[] => into(m, tool, K.tools);

export const ms = (d: unknown): number | undefined => {
  if (typeof d !== "string") return undefined;
  const r = /^(\d+)(ms|s|m|h|d)$/.exec(d);
  if (!r) return undefined;
  return Number(r[1]) * { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[r[2] as "ms" | "s" | "m" | "h" | "d"];
};
