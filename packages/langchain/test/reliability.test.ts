import { buildGraph, flows, reliability } from "@cartograph/addon-reliability";
import { Registry, applyOp, emptyModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { langchain, langchainReliability } from "../src/index.ts";
import { agent, base, build, link, put } from "./helpers.ts";
import { SAMPLE, sample } from "./sample.ts";

const reg = new Registry([langchain, reliability([langchainReliability])]);
const graph = buildGraph(
  sample.reduce((m, op) => applyOp(m, op), emptyModel(SAMPLE)),
  reg.ruleCtx,
  [langchainReliability],
);
const edge = (id: string) => graph.edges.find((x) => x.edge.id === id)!;

describe("LangChain through the reliability lens", () => {
  it("follows one flow from the deployment through the graph to every model, subagent and tool", () => {
    const [flow] = flows(graph);
    expect(flow!.id).toBe("incident-desk");
    expect(flow!.elements).toEqual(expect.arrayContaining(["intake", "investigate", "detective", "log-diver", "logs-mcp", "postmortem", "publish-doc", "rollback", "incident-index", "threads"]));
  });

  it("hands off inside the process and calls what is outside it", () => {
    expect(edge("plan-probes>langchain.send>investigate").role).toBe("handoff");
    expect(edge("detective>langchain.subagents>log-diver").role).toBe("handoff");
    // No url: co-deployed, over ASGI.
    expect(edge("detective>langchain.subagents>write-up").role).toBe("handoff");
    expect(edge("detective>langchain.tools>page-oncall").role).toBe("call");
    expect(graph.edges.find((x) => x.edge.id === "detective>langchain.uses_middleware>retry-tools")).toBeUndefined();
  });

  it("knows what retries, waits and falls back unasked", () => {
    expect(edge("detective>langchain.tools>page-oncall").facts).toMatchObject({ retries: 2, backoff: "exponential", idempotent: false });
    expect(edge("log-diver>langchain.tools>logs-mcp").facts).toMatchObject({ timeout: "300s", idempotent: true });
    expect(edge("detective>langchain.model>sonnet").facts).toMatchObject({ retries: 3, timeout: "60s", fallback: "falls back to gpt" });
    expect(edge("log-diver>langchain.model>haiku").facts.source).toMatchObject({ retries: expect.stringMatching(/anthropic client default/) });
    // The node's RetryPolicy runs its calls again: three attempts are two retries.
    expect(edge("remediate>langchain.tools>rollback").facts).toMatchObject({ retries: 2, idempotent: false });
  });

  it("gives agents their deployment's instances", () => {
    expect(graph.nodes.get("detective")!.facts).toMatchObject({ instances: 3 });
    expect(graph.nodes.get("rollback")!.facts).toMatchObject({ instances: 3, critical: true });
  });

  it("calls a remote graph and an async subagent that has a url", () => {
    const m = build(reg, ...base, put("d", "deep_agent"), put("far", "async_subagent", { url: "https://far.example", timeout: "10s" }), put("flow", "state_graph"), put("remote", "remote_graph"), ...agent("a"), link("d", "subagents", "far"), link("flow", "start", "a"), link("a", "edge", "remote"));
    const g = buildGraph(m, reg.ruleCtx, [langchainReliability]);
    expect(g.edges.find((e) => e.dst === "far")).toMatchObject({ role: "call", facts: { timeout: "10s", idempotent: false } });
    expect(g.edges.find((e) => e.dst === "remote")).toMatchObject({ role: "call" });
  });
});
