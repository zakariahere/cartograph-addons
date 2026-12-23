import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { reliability } from "@cartograph/addon-reliability";
import { Registry, applyOp, emptyModel, serializeModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { langchain, langchainReliability } from "../src/index.ts";
import { SAMPLE, sample } from "./sample.ts";

const reg = new Registry([langchain, reliability([langchainReliability])]);
const model = () =>
  sample.reduce((m, op) => {
    const errs = reg.validateOp(m, op);
    if (errs.length) throw new Error(errs.join("; "));
    return applyOp(m, op);
  }, emptyModel(SAMPLE));
const FILE = fileURLToPath(new URL(`../../../examples/langchain/models/${SAMPLE}.cg.jsonl`, import.meta.url));

describe("the incident desk sample", () => {
  it("is the committed snapshot (UPDATE=1 rewrites it)", () => {
    const text = serializeModel(model());
    if (process.env.UPDATE === "1" || !existsSync(FILE)) writeFileSync(FILE, text);
    expect(readFileSync(FILE, "utf8").replace(/\r\n/g, "\n")).toBe(text);
  });

  it("finds the planted gaps, and nothing else of its own", () => {
    const fs = reg.validate(model()).filter((f) => f.rule.startsWith("langchain."));
    expect(fs.map((f) => `${f.severity} ${f.rule} ${f.subjects[0]}`).sort()).toEqual(
      [
        "error langchain.evaluator-reference root-cause-match",
        "error langchain.open-server incident-desk",
        "error langchain.parallel-writes investigate",
        "error langchain.rerun-side-effect remediate",
        "error langchain.undeclared-channel announce",
        "warn langchain.double-texting incident-desk",
        "warn langchain.permissions code-historian",
        "warn langchain.shared-memory team-memory",
        "warn langchain.tool-overload log-diver",
        "warn langchain.uncapped-loop detective",
        "warn langchain.ungated-irreversible page-oncall",
        "info langchain.tool-error postmortem",
      ].sort(),
    );
  });

  it("shows the lens ToolRetryMiddleware retrying what cannot be undone", () => {
    const fs = reg.validate(model()).filter((f) => f.rule === "reliability.retry-not-idempotent" && f.subjects[0] === "detective");
    expect(fs.map((f) => f.subjects[1]).sort()).toEqual(["page-oncall", "restart-service"]);
  });
});

describe("the LangChain overlay", () => {
  it("draws routes, Sends, channels and pauses", () => {
    const { badges } = langchain.overlay!(model(), reg.ruleCtx, reg.validate(model()));
    expect(badges["intake>langchain.conditional_edge>plan-probes"]).toEqual([expect.objectContaining({ text: "major" })]);
    expect(badges["plan-probes>langchain.send>investigate"]).toEqual([expect.objectContaining({ text: "× n" })]);
    expect(badges["workspace>langchain.routes>scratch"]).toEqual([expect.objectContaining({ text: "default" })]);
    expect(badges["intake"]).toEqual([expect.objectContaining({ text: "→ alert, severity", tone: "good" })]);
    expect(badges["announce"]).toEqual([expect.objectContaining({ tone: "bad" })]);
    expect(badges["approve"]).toContainEqual(expect.objectContaining({ text: "asks first", tone: "good" }));
  });
});
