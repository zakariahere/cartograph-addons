import { type AddOn, DEFAULT_CONFIG, type Op, Registry, loadAddOns } from "@cartograph/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import * as pkg from "../src/index.ts";
import { build, link, put } from "./helpers.ts";

const load = (options: Record<string, unknown>) =>
  loadAddOns(".", { ...DEFAULT_CONFIG, addons: ["langchain"], addonOptions: { langchain: options } }, { packageOf: (id) => `@cartograph/addon-${id}`, importer: async () => pkg });

describe("the package", () => {
  it("loads through the host's loader, and contributes its lens adapter", async () => {
    const [addon] = await load({});
    expect(addon!.id).toBe("langchain");
    expect(pkg.cartograph.contributes?.["reliability.adapter"]).toBe(pkg.langchainReliability);
    expect(addon!.elementTypes.map((t) => t.kind)).toContain("langchain.deep_agent");
  });

  it("refuses an option it does not know", async () => {
    await expect(load({ effect: ["cqrs.command"] })).rejects.toThrow(/langchain/);
  });

  it("offers bridge edges to the kinds cartograph.json names, and only those", async () => {
    const domain: AddOn = { id: "phys", doc: "t", elementTypes: [{ kind: "phys.command", doc: "c", props: z.object({}) }], edgeTypes: [], rules: [] };
    const [addon] = await load({ effects: ["phys.command"] });
    const reg = new Registry([addon!, domain]);
    const m = build(reg, put("refund", "tool", { effect: "irreversible" }), { op: "put", id: "Refund", kind: "phys.command", name: "Refund", props: {} } as Op);
    expect(reg.validateOp(m, link("refund", "lands_as", "Refund"))).toEqual([]);
    expect(new Registry([pkg.langchain]).edgeType("langchain.lands_as")).toBeUndefined();
  });

  it("builds a palette its own schemas accept", () => {
    expect(() => new Registry([pkg.langchain]).palette).not.toThrow();
  });
});
