import { Registry, applyOp, emptyModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { adk, toPython } from "../src/index.ts";
import { SAMPLE, sample } from "./sample.ts";

const reg = new Registry([adk]);
const code = toPython(sample.reduce((m, op) => applyOp(m, op), emptyModel(SAMPLE)), reg.ruleCtx);
const at = (needle: string) => {
  const i = code.indexOf(needle);
  if (i < 0) throw new Error(`not in agent.py: ${needle}`);
  return i;
};

describe("adk_python", () => {
  it("writes ADK's classes and arguments as the design names them", () => {
    expect(code).toContain("from google.adk import Workflow");
    expect(code).toContain('issue_refund = FunctionTool(_issue_refund, require_confirmation=True)');
    expect(code).toContain("tools=[load_memory, lookup_order, google_search],");
    expect(code).toContain('output_key="claim",');
    expect(code).toContain('model="claude-sonnet-4-6",');
    expect(code).toContain("tool_context.actions.escalate = True");
    expect(code).toContain('    session_service=VertexAiSessionService(),');
    expect(code).toContain("a2a_app = to_a2a(claim_flow, port=8001)");
  });

  it("writes the Workflow's edges from START, breadth first, with routes as a dict", () => {
    expect(code).toContain('        ("START", concierge),\n        (concierge, triage),\n        (triage, {"BATTERY": battery_check, "SCREEN": gather, "WATER": photos}),');
    expect(code).toContain('return Event(route="SCREEN")');
    expect(code).toContain('return RequestInput(message="Please upload photos of the water damage", response_schema=DamagePhotos)');
  });

  it("defines every name before it is used", () => {
    expect(at("diagnose = LlmAgent(")).toBeLessThan(at("battery_check = LoopAgent("));
    expect(at("def exit_loop(")).toBeLessThan(at("diagnose = LlmAgent("));
    expect(at("payout = LlmAgent(")).toBeLessThan(at("claim_flow = Workflow("));
    expect(at("claim_flow = Workflow(")).toBeLessThan(at("repair_concierge = App("));
  });

  it("says so when there is nothing to write", () => {
    expect(toPython(emptyModel("x"), reg.ruleCtx)).toBe("# no ADK elements in this model\n");
  });
});
