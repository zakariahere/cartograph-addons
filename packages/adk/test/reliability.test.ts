import { buildGraph, flows, reliability } from "@cartograph/addon-reliability";
import { Registry, applyOp, emptyModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { adk, adkReliability } from "../src/index.ts";
import { SAMPLE, sample } from "./sample.ts";

const reg = new Registry([adk, reliability([adkReliability])]);
const model = () => sample.reduce((m, op) => applyOp(m, op), emptyModel(SAMPLE));
const graph = () => buildGraph(model(), reg.ruleCtx, [adkReliability]);
const edge = (id: string) => graph().edges.find((x) => x.edge.id === id)!;

describe("ADK through the reliability lens", () => {
  it("follows one flow from the App through the Workflow's nodes to every model and tool", () => {
    const [flow] = flows(graph());
    expect(flow!.id).toBe("repair-concierge");
    expect(flow!.elements).toEqual(expect.arrayContaining(["claim-flow", "concierge", "triage", "gather", "parts-quote", "payout", "issue-refund", "fixit", "claude"]));
  });

  it("hands off inside the process and calls what is outside it", () => {
    expect(edge("triage>adk.edge>gather").role).toBe("handoff");
    expect(edge("gather>adk.sub_agents>parts-quote").role).toBe("handoff");
    expect(edge("water-assessor>adk.sub_agents>fixit")).toMatchObject({ role: "call", facts: { timeout: "30s", idempotent: false } });
    expect(edge("concierge>adk.tools>web-search").role).toBe("handoff");
    expect(edge("repair-concierge>adk.service>sessions")).toMatchObject({ role: "call", facts: { timeout: "5s", retries: 3 } });
    expect(graph().edges.find((x) => x.edge.id === "repair-concierge>adk.service>photos-store")).toBeUndefined();
  });

  it("knows OpenAPIToolset's 600s and the retries ReflectAndRetryToolPlugin adds", () => {
    expect(edge("parts-quote>adk.tools>parts-catalog").facts).toMatchObject({ timeout: "600s", retries: 2, idempotent: true });
    expect(edge("parts-quote>adk.tools>parts-catalog").facts.source).toMatchObject({ timeout: expect.stringMatching(/OpenAPIToolset/), retries: expect.stringMatching(/ReflectAndRetryToolPlugin/) });
  });

  it("gives agents their App's instances and the in-memory artifacts one replica", () => {
    const n = (id: string) => graph().nodes.get(id)!;
    expect(n("payout").facts).toMatchObject({ instances: 2 });
    expect(n("photos-store").facts).toMatchObject({ replicas: 1, durableWrites: false });
    expect(n("sessions").facts).toMatchObject({ durableWrites: true });
  });
});
