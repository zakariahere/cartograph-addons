import { type Model, type Op, Registry } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { adk } from "../src/index.ts";
import { agent, base, build, link, put } from "./helpers.ts";

const reg = new Registry([adk]);
/** Elements first, then links, so a test can list them in the order that reads best. */
const m = (...ops: Op[]) => build(reg, ...base, ...ops.filter((o) => o.op !== "link"), ...ops.filter((o) => o.op === "link"));
const fired = (model: Model, rule: string) => reg.validate(model).filter((f) => f.rule === rule);
const app = (props = {}) => [put("app", "app", props), link("app", "root_agent", "root")];

describe("a healthy design", () => {
  it("raises nothing", () => {
    const model = m(...app({ deploy: "cloud-run" }), put("s", "session_service", { class: "DatabaseSessionService" }), link("app", "service", "s"), ...agent("root"), link("root", "tools", "lookup"));
    expect(reg.validate(model)).toEqual([]);
  });
});

describe("adk.root-agent and adk.single-parent", () => {
  it("wants one root agent per App", () => {
    expect(fired(m(put("app", "app")), "adk.root-agent")[0]!.message).toMatch(/no root_agent/);
    expect(fired(m(...app(), ...agent("root"), ...agent("other"), link("app", "root_agent", "other")), "adk.root-agent")[0]!.message).toMatch(/2 root agents/);
  });
  it("refuses an agent under two parents, as ADK does", () => {
    const model = m(...agent("a"), ...agent("b"), ...agent("c"), link("a", "sub_agents", "c"), link("b", "sub_agents", "c"));
    expect(fired(model, "adk.single-parent")).toMatchObject([{ severity: "error", subjects: ["c", "a", "b"] }]);
  });
});

describe("adk.shape and adk.no-model", () => {
  it("wants steps, a START and one agent per AgentTool", () => {
    const model = m(put("seq", "sequential_agent"), ...agent("a"), link("seq", "sub_agents", "a"), put("wf", "workflow"), put("tool", "agent_tool"));
    expect(fired(model, "adk.shape").map((f) => f.subjects[0]).sort()).toEqual(["seq", "tool", "wf"]);
  });
  it("lets an LlmAgent inherit its model through a template workflow, and warns when nobody has one", () => {
    const model = m(...agent("root"), put("seq", "sequential_agent"), put("child", "llm_agent", { description: "x" }), link("root", "sub_agents", "seq"), link("seq", "sub_agents", "child"));
    expect(fired(model, "adk.no-model")).toEqual([]);
    expect(fired(m(put("lonely", "llm_agent")), "adk.no-model")).toMatchObject([{ severity: "warn", subjects: ["lonely"] }]);
  });
});

describe("adk.built-in-tool-alone", () => {
  const search = put("search", "built_in_tool", { tool: "google_search" });
  it("fires when google_search shares an agent with another tool, unless built with the bypass flag", () => {
    expect(fired(m(search, ...agent("a"), link("a", "tools", "search"), link("a", "tools", "lookup")), "adk.built-in-tool-alone")[0]!.message).toMatch(/mixes search/);
    const bypass = put("search", "built_in_tool", { tool: "google_search", "bypass-multi-tools-limit": true });
    expect(fired(m(bypass, ...agent("a"), link("a", "tools", "search"), link("a", "tools", "lookup")), "adk.built-in-tool-alone")).toEqual([]);
  });
  it("counts BuiltInCodeExecutor, and refuses built-ins inside a sub-agent", () => {
    expect(fired(m(...agent("a", { "code-executor": "BuiltInCodeExecutor" }), link("a", "tools", "lookup")), "adk.built-in-tool-alone")).toHaveLength(1);
    const sub = m(search, ...agent("root"), ...agent("a"), link("root", "sub_agents", "a"), link("a", "tools", "search"));
    expect(fired(sub, "adk.built-in-tool-alone")[0]!.message).toMatch(/inside a sub-agent/);
  });
  it("leaves load_memory alone", () => {
    expect(fired(m(put("mem", "built_in_tool", { tool: "load_memory" }), ...agent("a"), link("a", "tools", "mem"), link("a", "tools", "lookup")), "adk.built-in-tool-alone")).toEqual([]);
  });
});

describe("adk.loop-exit and adk.template-workflow", () => {
  const loop = (props = {}, ...tools: Op[]) => m(put("loop", "loop_agent", props), ...agent("step"), link("loop", "sub_agents", "step"), ...tools);
  it("is an error with neither max_iterations nor an escalation, a warning with only the escalation", () => {
    expect(fired(loop(), "adk.loop-exit")).toMatchObject([{ severity: "error" }]);
    const exit = [put("exit", "function_tool", { effect: "read", escalates: true }), link("step", "tools", "exit")];
    expect(fired(loop({}, ...exit), "adk.loop-exit")).toMatchObject([{ severity: "warn", subjects: ["loop", "exit"] }]);
    expect(fired(loop({ "max-iterations": 5 }), "adk.loop-exit")).toEqual([]);
  });
  it("names the Workflow that replaces each template workflow", () => {
    expect(fired(loop({ "max-iterations": 5 }), "adk.template-workflow")).toMatchObject([{ severity: "info", message: expect.stringMatching(/LoopAgent/), fix: expect.stringMatching(/dynamic workflow/) }]);
  });
});

describe("state", () => {
  it("adk.state-unwritten: {key} with no writer is a KeyError, {key?} is fine, user: keys are seeded elsewhere", () => {
    expect(fired(m(...agent("a", { "reads-state": "topic" })), "adk.state-unwritten")).toMatchObject([{ severity: "error" }]);
    expect(fired(m(...agent("a", { "reads-state": "topic?, user:name" })), "adk.state-unwritten")).toMatchObject([{ severity: "info", message: expect.stringMatching(/user:name/) }]);
    expect(fired(m(...agent("w", { "output-key": "topic" }), ...agent("a", { "reads-state": "topic" })), "adk.state-unwritten")).toEqual([]);
    const tool = put("set", "function_tool", { effect: "write", "writes-state": "topic" });
    expect(fired(m(tool, ...agent("a", { "reads-state": "topic" })), "adk.state-unwritten")).toEqual([]);
  });
  it("adk.parallel-state-clash: two branches of a ParallelAgent, or of a START fan-out, writing one key", () => {
    const par = m(put("p", "parallel_agent"), ...agent("x", { "output-key": "r" }), ...agent("y", { "output-key": "r" }), link("p", "sub_agents", "x"), link("p", "sub_agents", "y"));
    expect(fired(par, "adk.parallel-state-clash")).toMatchObject([{ subjects: ["p", "x", "y"] }]);
    const wf = m(put("wf", "workflow"), ...agent("x", { "output-key": "r" }), ...agent("y", { "output-key": "s" }), link("wf", "start", "x"), link("wf", "start", "y"));
    expect(fired(wf, "adk.parallel-state-clash")).toEqual([]);
  });
  it("adk.shared-state: app: keys written in a multi-user App", () => {
    expect(fired(m(...app(), ...agent("root", { "output-key": "app:last_answer" })), "adk.shared-state")).toMatchObject([{ subjects: ["root", "app"] }]);
    expect(fired(m(...app({ users: "single" }), ...agent("root", { "output-key": "app:last_answer" })), "adk.shared-state")).toEqual([]);
  });
});

describe("adk.ephemeral-services", () => {
  it("leaves local apps alone and fails a scaled-out one on in-memory sessions", () => {
    expect(fired(m(...app(), ...agent("root")), "adk.ephemeral-services")).toEqual([]);
    expect(fired(m(...app({ deploy: "cloud-run" }), ...agent("root")), "adk.ephemeral-services")).toMatchObject([{ severity: "warn", message: expect.stringMatching(/restart forgets/) }]);
    expect(fired(m(...app({ deploy: "gke", instances: 3 }), ...agent("root")), "adk.ephemeral-services")).toMatchObject([{ severity: "error", message: expect.stringMatching(/3 instances/) }]);
  });
  it("mentions paused runs when the design pauses for a person, and flags in-memory artifacts and memory", () => {
    const model = m(
      ...app({ deploy: "agent-runtime" }),
      ...agent("root"),
      put("refund", "function_tool", { effect: "irreversible", "require-confirmation": true }),
      link("root", "tools", "refund"),
      put("a", "artifact_service"),
      put("mem", "memory_service"),
      link("app", "service", "a"),
      link("app", "service", "mem"),
    );
    const fs = fired(model, "adk.ephemeral-services");
    expect(fs.map((f) => f.severity)).toEqual(["warn", "warn", "info"]);
    expect(fs[0]!.message).toMatch(/paused for a person/);
  });
});

describe("adk.unconfirmed-irreversible", () => {
  const refund = (props = {}) => put("refund", "function_tool", { effect: "irreversible", ...props });
  it("fires unless the tool confirms, the agent has a before_tool_callback, or a plugin guards tools", () => {
    expect(fired(m(refund(), ...agent("a"), link("a", "tools", "refund")), "adk.unconfirmed-irreversible")).toMatchObject([{ severity: "warn", subjects: ["refund", "a"] }]);
    expect(fired(m(refund({ "require-confirmation": true }), ...agent("a"), link("a", "tools", "refund")), "adk.unconfirmed-irreversible")).toEqual([]);
    expect(fired(m(refund(), ...agent("a", { callbacks: "before_tool_callback" }), link("a", "tools", "refund")), "adk.unconfirmed-irreversible")).toEqual([]);
    const guard = [put("app", "app"), link("app", "root_agent", "a"), put("guard", "plugin", { "guards-tools": true }), link("app", "plugins", "guard")];
    expect(fired(m(refund(), ...agent("a"), link("a", "tools", "refund"), ...guard), "adk.unconfirmed-irreversible")).toEqual([]);
  });
});

describe("adk.transfer-description and adk.tool-overload", () => {
  it("wants a description on every sub-agent an LlmAgent may transfer to", () => {
    expect(fired(m(...agent("a"), put("b", "llm_agent"), link("a", "sub_agents", "b")), "adk.transfer-description")).toMatchObject([{ subjects: ["b", "a"] }]);
  });
  it("counts a toolset's tools, or its tool_filter", () => {
    expect(fired(m(...agent("a"), put("gh", "mcp_toolset", { "tool-count": 30 }), link("a", "tools", "gh")), "adk.tool-overload")[0]!.message).toMatch(/30 tools/);
    expect(fired(m(...agent("a"), put("gh", "mcp_toolset", { "tool-count": 30, "tool-filter": "create_issue, list_issues" }), link("a", "tools", "gh")), "adk.tool-overload")).toEqual([]);
  });
});

describe("adk.graph-shape", () => {
  const wf = (...ops: Op[]) =>
    m(put("wf", "workflow"), put("route", "function_node", { routes: "BUG, FEATURE" }), ...agent("bug"), ...agent("feature"), link("wf", "start", "route"), ...ops);
  it("fires on a route the node never emits, and on an emitted route with no edge", () => {
    const model = wf(link("route", "edge", "bug", { route: "BUG" }), link("route", "edge", "feature", { route: "FEATUR" }));
    expect(fired(model, "adk.graph-shape").map((f) => f.severity)).toEqual(["error", "warn"]);
  });
  it("is satisfied by a default edge", () => {
    expect(fired(wf(link("route", "edge", "bug", { route: "BUG" }), link("route", "edge", "feature", { default: true })), "adk.graph-shape")).toEqual([]);
  });
  it("allows chat mode only directly after START", () => {
    const model = m(put("wf", "workflow"), ...agent("first", { mode: "chat" }), ...agent("later", { mode: "chat" }), link("wf", "start", "first"), link("first", "edge", "later"));
    expect(fired(model, "adk.graph-shape")).toMatchObject([{ severity: "error", subjects: ["later", "wf"] }]);
  });
});

describe("adk.a2a-legacy", () => {
  it("notes the legacy default", () => {
    expect(fired(m(put("r", "remote_a2a_agent")), "adk.a2a-legacy")).toHaveLength(1);
    expect(fired(m(put("r", "remote_a2a_agent", { "use-legacy": false })), "adk.a2a-legacy")).toEqual([]);
  });
});
