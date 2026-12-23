import { type Edge, type Element, type Model, type RuleCtx, byKey } from "@cartograph/core";
import { AGENT_SERVER, FLOW, K, LOCAL, NODES, RUNNABLES, listOf } from "./kinds.ts";

/** Walks over a LangChain design, shared by the rules, the code export and the lens adapter. */

export const has = (kinds: readonly string[], k: string | undefined): boolean => k !== undefined && kinds.includes(k);
const byId = (a: { id: string }, b: { id: string }) => byKey(a.id, b.id);

/** Every element, in id order. */
export const all = (m: Model): Element[] => [...m.elements.values()].sort(byId);
export const els = (m: Model, ...kinds: string[]): Element[] => all(m).filter((e) => kinds.includes(e.kind));

const edges = (m: Model, kinds: readonly string[], end: "from" | "to", id: string): Edge[] =>
  [...m.edges.values()].filter((e) => kinds.includes(e.kind) && e[end] === id).sort(byId);
export const outEdges = (m: Model, id: string, ...kinds: string[]): Edge[] => edges(m, kinds, "from", id);
export const inEdges = (m: Model, id: string, ...kinds: string[]): Edge[] => edges(m, kinds, "to", id);

/** Elements `id` points at with `kind` edges, in their `order` when they have one. */
export const out = (m: Model, id: string, kind: string): Element[] =>
  outEdges(m, id, kind)
    .sort((a, b) => Number(a.props.order ?? Infinity) - Number(b.props.order ?? Infinity) || byKey(a.to, b.to))
    .map((e) => m.elements.get(e.to)!);
export const into = (m: Model, id: string, kind: string): Element[] => inEdges(m, id, kind).map((e) => m.elements.get(e.from)!);

/** Every node a StateGraph reaches from START, breadth first: the order a run meets them. */
export const graphNodes = (m: Model, graph: string): Element[] => {
  const seen = new Map<string, Element>();
  const queue = out(m, graph, K.start);
  while (queue.length) {
    const n = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.set(n.id, n);
    queue.push(...FLOW.flatMap((k) => out(m, n.id, k)));
  }
  return [...seen.values()];
};

/** What runs inside an element when it runs, one level down. */
const children = (m: Model, x: Element): Element[] => [
  ...(x.kind === K.stateGraph ? graphNodes(m, x.id) : []),
  ...out(m, x.id, K.subagents),
  ...out(m, x.id, K.tools),
  ...out(m, x.id, K.runnable),
];

/** Everything below an element, itself included. */
export const subtree = (m: Model, id: string): Element[] => {
  const seen = new Map<string, Element>();
  const walk = (x: Element) => {
    if (seen.has(x.id)) return;
    seen.set(x.id, x);
    children(m, x).forEach(walk);
  };
  walk(m.elements.get(id)!);
  return [...seen.values()];
};

/**
 * The outermost graphs an element runs in: compiled once, with the checkpointer everything below
 * shares. An async subagent's graph is a run of its own, so the walk stops there.
 */
export const topsOf = (m: Model, id: string): Element[] => {
  const seen = new Set<string>();
  const tops = new Map<string, Element>();
  const holders = (x: Element): Element[] => [
    ...into(m, x.id, K.tools),
    ...into(m, x.id, K.subagents),
    ...into(m, x.id, K.runnable).filter((h) => h.kind !== K.asyncSubagent),
    ...(has(NODES, x.kind) ? els(m, K.stateGraph).filter((g) => g.id !== x.id && graphNodes(m, g.id).some((n) => n.id === x.id)) : []),
  ];
  const walk = (x: Element) => {
    if (seen.has(x.id)) return;
    seen.add(x.id);
    const up = holders(x);
    if (up.length) up.forEach(walk);
    else if (has(RUNNABLES, x.kind)) tops.set(x.id, x);
  };
  walk(m.elements.get(id)!);
  return [...tops.values()].sort(byId);
};

export const targetOf = (ctx: RuleCtx, d: Element): string => String(ctx.props(d).target);
export const onServer = (ctx: RuleCtx, d: Element): boolean => AGENT_SERVER.includes(targetOf(ctx, d));
export const isDeployed = (ctx: RuleCtx, d: Element): boolean => !LOCAL.includes(targetOf(ctx, d));

/** The deployments a run of this element can happen in. */
export const deploymentsOf = (m: Model, id: string): Element[] =>
  els(m, K.deployment).filter((d) => out(m, d.id, K.graphs).some((g) => subtree(m, g.id).some((x) => x.id === id)));

export const middlewareOf = (m: Model, agent: string, ...classes: string[]): Element[] =>
  out(m, agent, K.usesMiddleware).filter((x) => classes.length === 0 || classes.includes(String(x.props.class)));

/** Whether a middleware applies to a tool: its `tools` list, or every tool when it has none. */
export const covers = (ctx: RuleCtx, mw: Element, tool: Element): boolean => {
  const only = listOf(ctx.props(mw).tools);
  return only.length === 0 || names(tool).some((n) => only.includes(n));
};
/** The ways a list of tool names may spell a tool: its id, its name, its Python name. */
const names = (t: Element): string[] => [t.id, t.name, t.id.replace(/-/g, "_")];
export const lists = (value: unknown, tool: Element): boolean => names(tool).some((n) => listOf(value).includes(n));

/** The backend a deep agent, or a subagent of it, keeps its files on. */
export const backendOf = (m: Model, agent: Element): Element | undefined =>
  agent.kind === K.subagent ? into(m, agent.id, K.subagents).flatMap((p) => out(m, p.id, K.usesBackend))[0] : out(m, agent.id, K.usesBackend)[0];

export interface Mount {
  readonly prefix: string;
  readonly backend: Element;
}
/** Every backend an agent's paths land on, with the prefix it is mounted at ("/" for the default). */
export const mounts = (m: Model, backend: Element | undefined): Mount[] => {
  if (!backend) return [];
  if (backend.props.class !== "CompositeBackend") return [{ prefix: "/", backend }];
  return outEdges(m, backend.id, K.routes).map((e) => ({ prefix: e.props.default === true ? "/" : String(e.props.prefix ?? "/"), backend: m.elements.get(e.to)! }));
};

/** Whether a permission glob takes in everything another one does. Only /dir/** and exact paths are compared. */
export const pathCovers = (wide: string, narrow: string): boolean => {
  if (wide === narrow) return true;
  if (!wide.endsWith("/**")) return false;
  const dir = wide.slice(0, -2);
  return narrow.startsWith(dir) && !dir.includes("*");
};

/** State channels a StateGraph declares, with their reducer. */
export const channelsOf = (ctx: RuleCtx, graph: Element): Map<string, string | undefined> =>
  new Map(listOf(ctx.props(graph).state).map((c) => c.split(":") as [string, string?]).map(([name, reducer]) => [name, reducer]));

/** The channels a node updates. An agent used as a node answers on messages. */
export const writes = (ctx: RuleCtx, n: Element): string[] =>
  n.kind === K.node ? listOf(ctx.props(n).writes) : n.kind === K.agent || n.kind === K.deepAgent ? ["messages"] : [];

/** Tools an agent offers its model, counting an MCP server's. */
export const toolCount = (m: Model, ctx: RuleCtx, agent: string): number =>
  out(m, agent, K.tools).reduce((n, t) => {
    if (t.kind !== K.mcp) return n + 1;
    const p = ctx.props(t);
    return n + (listOf(p.tools).length || Number(p["tool-count"] ?? 1));
  }, 0);

export type Effect = "read" | "write" | "irreversible";
const RANK = { read: 0, write: 1, irreversible: 2 } as const;
const worst = (xs: Effect[]): Effect => xs.reduce<Effect>((w, e) => (RANK[e] > RANK[w] ? e : w), "read");

/** The worst running this can do: its own effect, and that of everything it runs. */
export const effectOf = (m: Model, ctx: RuleCtx, x: Element): Effect =>
  worst(subtree(m, x.id).map((e) => (ctx.props(e).effect as Effect | undefined) ?? "read"));

/** The cycles of a StateGraph no edge leaves, as sets of nodes. */
export const endlessCycles = (m: Model, graph: string): Element[][] => {
  const nodes = graphNodes(m, graph);
  const next = new Map(nodes.map((n) => [n.id, FLOW.flatMap((k) => out(m, n.id, k)).map((x) => x.id)]));
  const reach = new Map(
    nodes.map((n) => {
      const seen = new Set<string>();
      const stack = [...next.get(n.id)!];
      while (stack.length) {
        const x = stack.pop()!;
        if (seen.has(x)) continue;
        seen.add(x);
        stack.push(...(next.get(x) ?? []));
      }
      return [n.id, seen] as const;
    }),
  );
  const done = new Set<string>();
  const cycles: Element[][] = [];
  for (const n of nodes) {
    if (done.has(n.id) || !reach.get(n.id)!.has(n.id)) continue;
    const loop = nodes.filter((x) => reach.get(n.id)!.has(x.id) && reach.get(x.id)!.has(n.id));
    loop.forEach((x) => done.add(x.id));
    const inside = new Set(loop.map((x) => x.id));
    // An agent hands off only when its model calls the handoff tool: with nothing but goto edges, it may also just answer.
    const mayStop = (x: Element) => x.kind !== K.node && outEdges(m, x.id, K.edge, K.conditional, K.send).length === 0;
    const leaves = loop.some((x) => next.get(x.id)!.some((y) => !inside.has(y)) || outEdges(m, x.id, K.end).length > 0 || mayStop(x));
    if (!leaves) cycles.push(loop);
  }
  return cycles;
};
