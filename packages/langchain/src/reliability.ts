import type { Adapter, Facts } from "@cartograph/addon-reliability";
import type { Edge, Element, Model, RuleCtx } from "@cartograph/core";
import { covers, deploymentsOf, effectOf, has, middlewareOf, out } from "./graph.ts";
import { CLIENT_RETRIES, K, MCP_TIMEOUT, MIDDLEWARE_RETRIES, RUNNABLES } from "./kinds.ts";

/**
 * LangChain seen by the reliability lens. Model, tool, MCP and remote graph calls cross the network,
 * and so do the checkpointer and a vector store; nodes, subagents and compiled graphs run in one
 * process, so the lens follows a flow through them as handoffs. What only LangChain knows stays
 * here: what ToolRetryMiddleware retries, how often a client retries unasked, what an MCP call waits.
 */

const isEdge = (t: Element | Edge): t is Edge => "from" in t;
/** On another server. An async subagent without a url is co-deployed: its run starts over ASGI, in the same process. */
const isRemote = (x: Element | undefined): boolean => x?.kind === K.remoteGraph || (x?.kind === K.asyncSubagent && x.props.url !== undefined);

/** Retries, with the exponential backoff every LangChain retry uses, and where they come from. */
const retrying = (retries: number, source: string): Facts => ({ retries, ...(retries > 0 ? { backoff: "exponential" as const } : {}), source: { retries: source, ...(retries > 0 ? { backoff: source } : {}) } });

const merge = (...fs: Facts[]): Facts => fs.reduce((a, b) => ({ ...a, ...b, source: { ...(a.source ?? {}), ...(b.source ?? {}) } }), {});

/** What a node's own RetryPolicy does to every call in it: the whole node runs again. */
const nodeRetries = (ctx: RuleCtx, from: Element): Facts => {
  const n = from.kind === K.node ? ctx.props(from)["max-attempts"] : undefined;
  return n === undefined ? {} : retrying(Number(n) - 1, `${from.id} RetryPolicy(max_attempts=${String(n)})`);
};

const modelFacts = (m: Model, ctx: RuleCtx, from: Element, llm: Element): Facts => {
  const p = ctx.props(llm);
  const provider = String(p.model ?? "").split(":")[0]!;
  const mw = middlewareOf(m, from.id, "ModelRetryMiddleware")[0];
  const fallback = middlewareOf(m, from.id, "ModelFallbackMiddleware").flatMap((f) => out(m, f.id, K.model));
  return merge(
    { idempotent: true, source: { idempotent: "a completion changes nothing" } },
    p["max-retries"] !== undefined ? retrying(Number(p["max-retries"]), "max_retries") : has(["anthropic", "openai"], provider) ? retrying(CLIENT_RETRIES, `${provider} client default: max_retries=${CLIENT_RETRIES}`) : {},
    nodeRetries(ctx, from),
    mw ? retrying(Number(ctx.props(mw)["max-retries"] ?? MIDDLEWARE_RETRIES), `${mw.id} (ModelRetryMiddleware)`) : {},
    p.timeout ? { timeout: String(p.timeout), source: { timeout: `${llm.id} timeout` } } : {},
    fallback.length ? { fallback: `falls back to ${fallback.map((f) => f.id).join(", ")}`, source: { fallback: "ModelFallbackMiddleware" } } : {},
  );
};

const callFacts = (m: Model, ctx: RuleCtx, from: Element, to: Element): Facts => {
  const p = ctx.props(to);
  const effect = effectOf(m, ctx, to);
  const idempotent = effect === "read" || p.idempotent === true;
  const mw = middlewareOf(m, from.id, "ToolRetryMiddleware").find((x) => covers(ctx, x, to));
  return merge(
    { idempotent, source: { idempotent: effect === "read" ? "effect=read: changes nothing" : idempotent ? "idempotent" : `effect=${effect}` } },
    nodeRetries(ctx, from),
    mw ? retrying(Number(ctx.props(mw)["max-retries"] ?? MIDDLEWARE_RETRIES), `${mw.id} (ToolRetryMiddleware)`) : {},
    p.timeout ? { timeout: String(p.timeout), source: { timeout: "timeout" } } : to.kind === K.mcp ? { timeout: MCP_TIMEOUT, source: { timeout: `MCPAdapter default: ${MCP_TIMEOUT}` } } : {},
  );
};

/** What runs in the deployment's own process, and so has as many instances as it does. */
const INSIDE: readonly string[] = [K.agent, K.deepAgent, K.stateGraph, K.subagent, K.tool];

/** In-process unless the other end runs on another server. */
const step = (e: Edge, m: Model) => ({ role: isRemote(m.elements.get(e.to)) ? ("call" as const) : ("handoff" as const) });

export const langchainReliability: Adapter = {
  addon: "langchain",
  nodes: {
    ...Object.fromEntries(RUNNABLES.map((k) => [k, "service" as const])),
    [K.deployment]: "service",
    [K.subagent]: "service",
    [K.asyncSubagent]: "service",
    [K.chatModel]: "service",
    [K.tool]: "service",
    [K.mcp]: "service",
    // In-process steps: a flow passes through them and no node check applies.
    [K.node]: "message",
    [K.compiledSubagent]: "message",
    [K.checkpointer]: "store",
    [K.store]: "store",
    [K.vectorStore]: "store",
    ...Object.fromEntries([K.middleware, K.backend, K.permission, K.project, K.dataset, K.evaluator].map((k) => [k, "infra" as const])),
  },
  edges: {
    [K.graphs]: { role: "handoff" },
    [K.model]: (e, m) => (has([K.middleware, K.evaluator], m.elements.get(e.from)?.kind) ? undefined : { role: "call" }),
    // A @tool runs in the agent's process, but what it wraps is usually a network call: it is checked as one.
    // One that wraps an agent is a step inside the process.
    [K.tools]: (e, m) => (out(m, e.to, K.runnable).length ? { role: "handoff" } : { role: "call" }),
    [K.subagents]: step,
    [K.runnable]: step,
    [K.start]: step,
    [K.edge]: step,
    [K.conditional]: step,
    [K.send]: step,
    [K.goto]: step,
    [K.retriever]: { role: "call" },
    // Every super-step writes a checkpoint: it is on each run's path, which also makes the deployment a
    // flow's entry. A store is read when something asks; langchain.ephemeral-persistence checks both.
    [K.persistence]: (e, m) => (m.elements.get(e.to)?.kind === K.checkpointer ? { role: "call" } : undefined),
  },
  facts: (t, m, ctx) => {
    if (!isEdge(t)) {
      const p = ctx.props(t);
      const critical = p.critical === true;
      if (t.kind === K.deployment) return { critical, ...(p.instances !== undefined ? { instances: Number(p.instances), source: { instances: "instances" } } : {}) };
      if (t.kind === K.chatModel) return { instances: Infinity, source: { instances: "hosted model: replicas are the provider's" } };
      if (has([K.checkpointer, K.store], t.kind)) return String(p.class).startsWith("InMemory") ? { replicas: 1, durableWrites: false, source: { replicas: `${String(p.class)}: lives in the process`, durableWrites: String(p.class) } } : {};
      if (!INSIDE.includes(t.kind)) return p.critical !== undefined ? { critical } : {};
      const counts = deploymentsOf(m, t.id).map((d) => ctx.props(d).instances).filter((i) => i !== undefined).map(Number);
      return { critical, ...(counts.length ? { instances: Math.min(...counts), source: { instances: "runs inside its deployment" } } : {}) };
    }
    const from = m.elements.get(t.from)!;
    const to = m.elements.get(t.to)!;
    if (t.kind === K.model) return modelFacts(m, ctx, from, to);
    if (t.kind === K.retriever) return merge({ idempotent: true, source: { idempotent: "a search changes nothing" } }, nodeRetries(ctx, from));
    if (t.kind === K.persistence) return { idempotent: true, source: { idempotent: "a checkpoint is keyed by thread and id" } };
    if (t.kind === K.tools) return out(m, to.id, K.runnable).length ? {} : callFacts(m, ctx, from, to);
    return isRemote(to) ? callFacts(m, ctx, from, to) : {};
  },
  refines: {
    "reliability.not-durable": { rules: ["langchain.ephemeral-persistence"], kinds: [K.checkpointer, K.store] },
  },
};
