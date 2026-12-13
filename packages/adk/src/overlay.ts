import type { Badge, Finding, Model, Overlay, RuleCtx } from "@cartograph/core";
import { all } from "./graph.ts";
import { K, listOf } from "./kinds.ts";

/**
 * What an ADK diagram must show and a box cannot: which route fires each Workflow edge, and how
 * state flows (who writes which key with output_key, whose instruction reads it). Badges, so the
 * view draws them on the edge or the box itself.
 */
export const overlay = (m: Model, ctx: RuleCtx, findings: readonly Finding[]): Overlay => {
  const badges: Record<string, Badge[]> = {};
  const add = (id: string, b: Badge) => (badges[id] ??= []).push(b);
  const unwritten = new Set(findings.filter((f) => f.rule === "adk.state-unwritten" && f.severity === "error").map((f) => f.subjects[0]));

  for (const e of [...m.edges.values()].filter((x) => x.kind === K.edge)) {
    if (e.props.route !== undefined) add(e.id, { text: `route ${String(e.props.route)}`, tone: "info", title: `Fires when ${e.from} emits Event(route=${String(e.props.route)})` });
    if (e.props.default === true) add(e.id, { text: "default", tone: "info", title: "Fires when no other route matches" });
  }
  for (const el of all(m)) {
    const p = ctx.props(el);
    if (p["output-key"]) add(el.id, { text: `→ ${String(p["output-key"])}`, tone: "good", title: `output_key: its final reply lands in state["${String(p["output-key"])}"]` });
    const writes = listOf(p["writes-state"]);
    if (writes.length) add(el.id, { text: `→ ${writes.join(", ")}`, tone: "good", title: "State keys it writes" });
    const reads = listOf(p["reads-state"]);
    if (reads.length)
      add(el.id, {
        text: `{${reads.join("} {")}}`,
        tone: unwritten.has(el.id) ? "bad" : "info",
        title: unwritten.has(el.id) ? "Its instruction reads a key nothing writes: KeyError at run time" : "State keys its instruction reads",
      });
    if (el.kind === K.functionNode && listOf(p.routes).length) add(el.id, { text: `emits ${listOf(p.routes).join(" · ")}`, tone: "info" });
    if (p["require-confirmation"] === true) add(el.id, { text: "asks first", tone: "good", title: "require_confirmation: ADK pauses for a yes before the call" });
    if (p.escalates === true) add(el.id, { text: "escalates", tone: "info", title: "Sets actions.escalate: ends the enclosing LoopAgent" });
  }
  return { title: "ADK", badges, scorecards: [] };
};
