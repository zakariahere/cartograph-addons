import { type Model, type Op, type Props, type Registry, applyOp, emptyModel } from "@cartograph/core";

/** Every op is schema-checked like a real write, so tests cannot build an invalid model. */
export const build = (r: Registry, ...ops: Op[]): Model =>
  ops.reduce((m, op) => {
    const errs = r.validateOp(m, op);
    if (errs.length) throw new Error(errs.join("; "));
    return applyOp(m, op);
  }, emptyModel("t"));

export const put = (id: string, kind: string, props: Props = {}): Op => ({ op: "put", id, kind: `langchain.${kind}`, name: id, props });
export const link = (from: string, kind: string, to: string, props: Props = {}): Op => ({
  op: "link",
  id: `${from}>langchain.${kind}>${to}`,
  kind: `langchain.${kind}`,
  from,
  to,
  props,
});

/** What most tests share: a model, a safe tool, and an agent on them. */
export const base: Op[] = [put("claude", "chat_model", { model: "anthropic:claude-sonnet-5", timeout: "60s" }), put("lookup", "tool", { effect: "read", "handles-errors": true })];
export const agent = (id: string, props: Props = {}, kind = "agent"): Op[] => [put(id, kind, props), link(id, "model", "claude")];
export const deep = (id: string, props: Props = {}): Op[] => agent(id, props, "deep_agent");
/** A StateGraph with this State, and nodes wired one after the other from START. */
export const graph = (id: string, state: string, ...nodes: [string, Props?][]): Op[] => [
  put(id, "state_graph", { state }),
  ...nodes.map(([n, p]) => put(n, "node", p ?? {})),
  ...nodes.map(([n], i) => (i === 0 ? link(id, "start", n) : link(nodes[i - 1]![0], "edge", n))),
];
/** A deployment that raises nothing of its own: traced and scored. */
export const deploy = (target: string, graphs: string[], props: Props = {}): Op[] => [
  put("prod", "deployment", { target, ...props }),
  put("traces", "tracing_project"),
  put("judge", "evaluator", { type: "code" }),
  link("prod", "traces_to", "traces"),
  link("traces", "evaluators", "judge"),
  ...graphs.map((g) => link("prod", "graphs", g)),
];
