import { type Model, type Op, type Props, type Registry, applyOp, emptyModel } from "@cartograph/core";

/** Every op is schema-checked like a real write, so tests cannot build an invalid model. */
export const build = (r: Registry, ...ops: Op[]): Model =>
  ops.reduce((m, op) => {
    const errs = r.validateOp(m, op);
    if (errs.length) throw new Error(errs.join("; "));
    return applyOp(m, op);
  }, emptyModel("t"));

export const put = (id: string, kind: string, props: Props = {}, group?: string): Op => ({
  op: "put",
  id,
  kind: `adk.${kind}`,
  name: id,
  props,
  ...(group ? { group } : {}),
});
export const link = (from: string, kind: string, to: string, props: Props = {}): Op => ({
  op: "link",
  id: `${from}>adk.${kind}>${to}`,
  kind: `adk.${kind}`,
  from,
  to,
  props,
});

/** An LlmAgent with a model and one read tool: the smallest healthy shape. */
export const agent = (id: string, props: Props = {}): Op[] => [put(id, "llm_agent", { description: `${id} does one thing`, ...props }), link(id, "model", "gemini")];
export const base: Op[] = [put("gemini", "llm", { model: "gemini-flash-latest", timeout: "30s" }), put("lookup", "function_tool", { effect: "read", timeout: "2s" })];
