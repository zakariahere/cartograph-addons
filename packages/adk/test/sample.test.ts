import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { reliability } from "@cartograph/addon-reliability";
import { Registry, applyOp, emptyModel, serializeModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { adk, adkReliability } from "../src/index.ts";
import { SAMPLE, sample } from "./sample.ts";

const reg = new Registry([adk, reliability([adkReliability])]);
const model = () =>
  sample.reduce((m, op) => {
    const errs = reg.validateOp(m, op);
    if (errs.length) throw new Error(errs.join("; "));
    return applyOp(m, op);
  }, emptyModel(SAMPLE));
const FILE = fileURLToPath(new URL(`../../../examples/adk/models/${SAMPLE}.cg.jsonl`, import.meta.url));

describe("the repair concierge sample", () => {
  it("is the committed snapshot (UPDATE=1 rewrites it)", () => {
    const text = serializeModel(model());
    if (process.env.UPDATE === "1" || !existsSync(FILE)) writeFileSync(FILE, text);
    expect(readFileSync(FILE, "utf8").replace(/\r\n/g, "\n")).toBe(text);
  });

  it("finds the planted gaps, and nothing else of its own", () => {
    const fs = reg.validate(model()).filter((f) => f.rule.startsWith("adk."));
    expect(fs.map((f) => `${f.severity} ${f.rule} ${f.subjects[0]}`).sort()).toEqual(
      [
        "error adk.built-in-tool-alone concierge",
        "error adk.state-unwritten diagnose",
        "warn adk.ephemeral-services repair-concierge",
        "warn adk.loop-exit battery-check",
        "warn adk.parallel-state-clash gather",
        "warn adk.tool-overload payout",
        "warn adk.transfer-description fixit",
        "warn adk.unconfirmed-irreversible send-voucher",
        "info adk.a2a-legacy fixit",
        "info adk.template-workflow battery-check",
        "info adk.template-workflow gather",
      ].sort(),
    );
  });

  it("shows the lens ReflectAndRetryToolPlugin retrying an irreversible refund", () => {
    const fs = reg.validate(model()).filter((f) => f.rule === "reliability.retry-not-idempotent" && f.subjects[1] === "issue-refund");
    expect(fs).toMatchObject([{ subjects: ["payout", "issue-refund", "payout>adk.tools>issue-refund"], message: expect.stringMatching(/retries 2x/) }]);
  });
});

describe("the ADK overlay", () => {
  it("draws routes on Workflow edges and state flowing between agents", () => {
    const o = adk.overlay!(model(), reg.ruleCtx, reg.validate(model()));
    expect(o.badges["triage>adk.edge>gather"]).toEqual([expect.objectContaining({ text: "route SCREEN" })]);
    expect(o.badges["concierge"]).toEqual([expect.objectContaining({ text: "→ claim", tone: "good" })]);
    expect(o.badges["diagnose"]).toContainEqual(expect.objectContaining({ text: "{claim} {device_model}", tone: "bad" }));
    expect(o.badges["issue-refund"]).toEqual([expect.objectContaining({ text: "asks first" })]);
  });
});
