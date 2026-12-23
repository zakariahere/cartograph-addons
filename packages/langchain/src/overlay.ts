import type { Badge, Finding, Model, Overlay, RuleCtx } from "@cartograph/core";
import { all, writes } from "./graph.ts";
import { K, listOf } from "./kinds.ts";

/**
 * What a LangChain diagram must show and a box cannot: which route takes each edge, what fans out
 * with Send, which channels a node updates, and where a run stops for a person.
 */
export const overlay = (m: Model, ctx: RuleCtx, findings: readonly Finding[]): Overlay => {
  const badges: Record<string, Badge[]> = {};
  const add = (id: string, b: Badge) => (badges[id] ??= []).push(b);
  const of = (rule: string) => new Set(findings.filter((f) => f.rule === `langchain.${rule}`).flatMap((f) => f.subjects.slice(0, 1)));
  const dropped = of("undeclared-channel");
  const stuck = of("needs-checkpointer");

  for (const e of [...m.edges.values()]) {
    if (e.props.route !== undefined) add(e.id, { text: String(e.props.route), tone: "info", title: `Taken when the routing function returns "${String(e.props.route)}"` });
    if (e.kind === K.send) add(e.id, { text: "× n", tone: "info", title: "Send: one parallel run per item" });
    if (e.kind === K.routes) add(e.id, { text: e.props.default === true ? "default" : String(e.props.prefix ?? "?"), tone: "info", title: "Paths under this prefix live there" });
  }
  for (const el of all(m)) {
    const p = ctx.props(el);
    const updates = el.kind === K.node ? writes(ctx, el) : [];
    if (updates.length)
      add(el.id, dropped.has(el.id) ? { text: `→ ${updates.join(", ")}`, tone: "bad", title: "Writes a channel the State does not declare: LangGraph drops it" } : { text: `→ ${updates.join(", ")}`, tone: "good", title: "The State channels it updates" });
    const waits = (title: string): Badge => (stuck.has(el.id) ? { text: "asks first", tone: "bad", title: "Pauses for a person, with no checkpointer to resume from" } : { text: "asks first", tone: "good", title });
    if ((el.kind === K.node && p.interrupt) || p.interrupt === true) add(el.id, waits("interrupt(): waits for a person"));
    else if (listOf(p["interrupt-on"]).length) add(el.id, waits(`interrupt_on: ${String(p["interrupt-on"])}`));
    if (el.kind === K.stateGraph && p.state) add(el.id, { text: `{${listOf(p.state).map((c) => c.split(":")[0]).join(" ")}}`, tone: "info", title: `State: ${String(p.state)}` });
    if (el.kind === K.permission) add(el.id, { text: `${String(p.mode)} ${String(p.operations)}`, tone: p.mode === "allow" ? "info" : "good", title: String(p.paths) });
    if (el.kind === K.subagent && p.mode === "fork") add(el.id, { text: "fork", tone: "info", title: "Starts from the parent's conversation" });
  }
  return { title: "LangChain", badges, scorecards: [] };
};
