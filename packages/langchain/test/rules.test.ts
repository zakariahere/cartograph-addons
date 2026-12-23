import { type Model, type Op, type Props, Registry } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { langchain } from "../src/index.ts";
import { agent, base, build, deep, deploy, graph, link, put } from "./helpers.ts";

const reg = new Registry([langchain]);
/** Elements first, then links, so a test can list them in the order that reads best. */
const m = (...ops: Op[]) => build(reg, ...base, ...ops.filter((o) => o.op !== "link"), ...ops.filter((o) => o.op === "link"));
const fired = (model: Model, rule: string) => reg.validate(model).filter((f) => f.rule === `langchain.${rule}`);
const where = (model: Model, rule: string) => fired(model, rule).map((f) => f.subjects[0]);
const cap = (a: string): Op[] => [put("cap", "middleware", { class: "ModelCallLimitMiddleware", "run-limit": 20 }), link(a, "uses_middleware", "cap")];
const irreversible = put("pay", "tool", { effect: "irreversible", "handles-errors": true });

describe("a healthy design", () => {
  it("raises nothing, as an agent or as a graph with an approval step", () => {
    expect(reg.validate(m(...agent("a"), link("a", "tools", "lookup"), ...cap("a"), ...deploy("langsmith-cloud", ["a"])))).toEqual([]);
    const flow = graph("flow", "messages:add_messages, ok", ["ask", { writes: "ok", interrupt: "Pay?" }], ["act", { writes: "messages", effect: "irreversible" }]);
    expect(reg.validate(m(...flow, ...deploy("langsmith-cloud", ["flow"])))).toEqual([]);
  });
});

describe("langchain.shape and langchain.no-model", () => {
  it("wants what each constructor requires", () => {
    const model = m(put("empty", "deployment"), put("comp", "backend", { class: "CompositeBackend" }), put("st", "backend", { class: "StoreBackend" }), put("fb", "middleware", { class: "ModelFallbackMiddleware" }), put("cs", "compiled_subagent", { description: "x" }));
    expect(where(model, "shape").sort()).toEqual(["comp", "cs", "empty", "fb", "st"]);
  });
  it("is an error for create_agent and a deprecation for create_deep_agent; a subagent inherits", () => {
    expect(fired(m(put("a", "agent"), put("d", "deep_agent"), put("s", "subagent", { description: "x" })), "no-model").map((f) => `${f.severity} ${f.subjects[0]}`)).toEqual(["error a", "warn d"]);
  });
});

describe("langchain.graph-shape", () => {
  it("wants START, and every node on a path from it", () => {
    expect(fired(m(put("g", "state_graph")), "graph-shape")[0]!.message).toMatch(/no edge from START/);
    expect(fired(m(...graph("g", "x", ["a"]), put("lost", "node")), "graph-shape")).toMatchObject([{ severity: "warn", subjects: ["lost"] }]);
  });
  it("wants a way out of a cycle, and takes a route to END or a node outside it for one", () => {
    const loop = [...graph("g", "x", ["a"], ["b"]), link("b", "edge", "a")];
    expect(fired(m(...loop), "graph-shape")).toMatchObject([{ severity: "error", subjects: ["a", "b", "g"] }]);
    expect(fired(m(...loop, link("b", "end", "g", { route: "done" })), "graph-shape")).toEqual([]);
    expect(fired(m(...loop, put("c", "node"), link("a", "conditional_edge", "c", { route: "out" })), "graph-shape")).toEqual([]);
  });
  it("lets two agents hand off to each other: either may also just answer", () => {
    expect(fired(m(put("g", "state_graph"), ...agent("a"), ...agent("b"), link("g", "start", "a"), link("a", "goto", "b"), link("b", "goto", "a")), "graph-shape")).toEqual([]);
  });
});

describe("langchain.mixed-edges", () => {
  const start = [...graph("g", "x", ["a"], ["b"]), put("c", "node")];
  it("fires on a plain edge next to a choice, and on a Command(goto) next to either", () => {
    expect(fired(m(...start, link("a", "conditional_edge", "c", { route: "c" })), "mixed-edges")).toMatchObject([{ subjects: ["a", "b", "c"] }]);
    expect(fired(m(...start, link("b", "conditional_edge", "c", { route: "c" }), link("b", "goto", "a")), "mixed-edges")[0]!.message).toMatch(/both run/);
  });
  it("leaves a single way of choosing alone, and an edge to END", () => {
    expect(fired(m(...start, link("b", "goto", "c"), link("b", "end", "g")), "mixed-edges")).toEqual([]);
  });
});

describe("the State: langchain.undeclared-channel and langchain.parallel-writes", () => {
  const fork = (state: string) => m(...graph("g", state, ["s"], ["a", { writes: "found" }]), put("b", "node", { writes: "found" }), link("s", "edge", "b"));
  it("catches a channel the State does not have, messages from an agent included", () => {
    expect(where(m(...graph("g", "x", ["a", { writes: "x, y" }])), "undeclared-channel")).toEqual(["a"]);
    expect(where(m(put("g", "state_graph", { state: "x" }), ...agent("a"), link("g", "start", "a")), "undeclared-channel")).toEqual(["a"]);
    expect(fired(m(put("g", "state_graph"), put("n", "node", { writes: "y" }), link("g", "start", "n")), "undeclared-channel")).toEqual([]);
  });
  it("wants a reducer on what parallel branches write", () => {
    expect(fired(fork("found"), "parallel-writes")).toMatchObject([{ severity: "error", subjects: ["s", "a", "b", "g"] }]);
    expect(fired(fork("found:operator.add"), "parallel-writes")).toEqual([]);
  });
  it("counts a Send as parallel with itself, and routes as one at a time", () => {
    const send = m(...graph("g", "found", ["s"]), put("w", "node", { writes: "found" }), link("s", "send", "w"));
    expect(where(send, "parallel-writes")).toEqual(["w"]);
    const routes = m(...graph("g", "found", ["s"]), put("a", "node", { writes: "found" }), put("b", "node", { writes: "found" }), link("s", "conditional_edge", "a", { route: "a" }), link("s", "conditional_edge", "b", { route: "b" }));
    expect(fired(routes, "parallel-writes")).toEqual([]);
  });
});

describe("nodes: langchain.sync-timeout and langchain.rerun-side-effect", () => {
  it("refuses a timeout on a sync node, as compile() does", () => {
    expect(where(m(...graph("g", "x", ["a", { timeout: "5s" }], ["b", { timeout: "5s", async: true }])), "sync-timeout")).toEqual(["a"]);
  });
  it("flags a retried node that changes things, through its tools too, unless it is idempotent", () => {
    const node = (props: Props) => m(irreversible, ...graph("g", "x", ["a", { "max-attempts": 3, ...props }]), link("a", "tools", "pay"));
    expect(fired(node({}), "rerun-side-effect")).toMatchObject([{ severity: "error", subjects: ["a"] }]);
    expect(fired(node({ idempotent: true }), "rerun-side-effect")).toEqual([]);
    expect(fired(node({ "max-attempts": 1 }), "rerun-side-effect")).toEqual([]);
  });
  it("suggests asking and acting in two nodes", () => {
    expect(fired(m(...graph("g", "x", ["a", { interrupt: "ok?", effect: "write" }])), "rerun-side-effect")).toMatchObject([{ severity: "info", fix: expect.stringMatching(/ask in one node/) }]);
  });
});

describe("persistence", () => {
  const asks = [...deep("d", { "interrupt-on": "pay" }), irreversible, link("d", "tools", "pay")];
  it("needs a checkpointer to pause, wherever the pause is", () => {
    expect(fired(m(...asks), "needs-checkpointer")).toMatchObject([{ severity: "error", subjects: ["d"] }]);
    const nested = m(...graph("g", "x", ["a"]), ...asks, link("a", "edge", "d"));
    expect(fired(nested, "needs-checkpointer")).toMatchObject([{ subjects: ["d", "g"] }]);
    const limit = m(...agent("a"), put("l", "middleware", { class: "ModelCallLimitMiddleware", "thread-limit": 9 }), link("a", "uses_middleware", "l"));
    expect(fired(limit, "needs-checkpointer")).toMatchObject([{ subjects: ["l", "a"] }]);
  });
  it("takes one on the outermost graph, or the Agent Server's", () => {
    const saver = put("saver", "checkpointer", { class: "PostgresSaver" });
    expect(fired(m(...asks, saver, link("d", "persistence", "saver")), "needs-checkpointer")).toEqual([]);
    expect(fired(m(...asks, ...deploy("langsmith-cloud", ["d"])), "needs-checkpointer")).toEqual([]);
    expect(fired(m(...asks, ...deploy("own-service", ["d"])), "needs-checkpointer")).toHaveLength(1);
  });
  it("leaves an Agent Server its own", () => {
    const own = [...agent("a"), put("saver", "checkpointer", { class: "InMemorySaver" }), link("a", "persistence", "saver")];
    expect(where(m(...own, ...deploy("langsmith-cloud", ["a"])), "server-persistence")).toEqual(["a"]);
    expect(fired(m(...own, ...deploy("langsmith-cloud", ["a"])), "ephemeral-persistence")).toEqual([]);
    expect(fired(m(...own, ...deploy("own-service", ["a"])), "server-persistence")).toEqual([]);
  });
  it("does not deploy on memory, nor share a SQLite file between instances", () => {
    const on = (cls: string, props = {}) => fired(m(...agent("a"), put("saver", "checkpointer", { class: cls }), link("a", "persistence", "saver"), ...deploy("own-service", ["a"], props)), "ephemeral-persistence").map((f) => f.severity);
    expect(on("InMemorySaver")).toEqual(["warn"]);
    expect(on("InMemorySaver", { instances: 2 })).toEqual(["error"]);
    expect(on("SqliteSaver")).toEqual([]);
    expect(on("SqliteSaver", { instances: 2 })).toEqual(["error"]);
    expect(on("PostgresSaver", { instances: 2 })).toEqual([]);
  });
});

describe("langchain.ungated-irreversible", () => {
  const on = (...ops: Op[]) => where(m(irreversible, ...ops), "ungated-irreversible");
  it("fires when the model alone decides", () => {
    expect(on(...agent("a"), link("a", "tools", "pay"))).toEqual(["pay"]);
  });
  it("accepts HumanInTheLoopMiddleware that names the tool, a guard, or a tool that asks itself", () => {
    const hitl = (list: string) => [...agent("a"), link("a", "tools", "pay"), put("h", "middleware", { class: "HumanInTheLoopMiddleware", "interrupt-on": list }), link("a", "uses_middleware", "h")];
    expect(on(...hitl("pay"))).toEqual([]);
    expect(on(...hitl("other"))).toEqual(["pay"]);
    expect(on(...agent("a"), link("a", "tools", "pay"), put("g", "middleware", { class: "custom", "guards-tools": true }), link("a", "uses_middleware", "g"))).toEqual([]);
    expect(where(m(put("ask", "tool", { effect: "irreversible", interrupt: true }), ...agent("a"), link("a", "tools", "ask")), "ungated-irreversible")).toEqual([]);
  });
  it("passes interrupt_on down to a subagent, but not middleware", () => {
    const sub = (parent: Props) => [...deep("d", parent), put("s", "subagent", { description: "x" }), link("d", "subagents", "s"), link("s", "tools", "pay")];
    expect(on(...sub({ "interrupt-on": "pay" }))).toEqual([]);
    expect(on(...sub({}), put("h", "middleware", { class: "HumanInTheLoopMiddleware", "interrupt-on": "pay" }), link("d", "uses_middleware", "h"))).toEqual(["pay"]);
  });
});

describe("files: langchain.host-access, langchain.shared-memory, langchain.permissions", () => {
  const files = (cls: string, props = {}) => [...deep("d"), put("b", "backend", { class: cls, ...props }), link("d", "uses_backend", "b")];
  const deny = (id: string, paths: string, mode = "deny") => put(id, "permission", { paths, mode });
  it("keeps shells and disks off servers, and allows them on a laptop", () => {
    const sev = (target: string, ...ops: Op[]) => fired(m(...ops, ...deploy(target, ["d"])), "host-access").map((f) => f.severity);
    expect(sev("langsmith-cloud", ...files("LocalShellBackend"))).toEqual(["error"]);
    expect(sev("langsmith-cloud", ...files("FilesystemBackend"))).toEqual(["warn"]);
    expect(sev("langsmith-cloud", ...files("FilesystemBackend", { "virtual-mode": false }))).toEqual(["error"]);
    expect(sev("langsmith-cloud", ...files("LangSmithSandbox"))).toEqual([]);
    expect(sev("langgraph-dev", ...files("LocalShellBackend"))).toEqual([]);
    expect(sev("langsmith-cloud", ...deep("d"), put("sh", "middleware", { class: "ShellToolMiddleware" }), link("d", "uses_middleware", "sh"))).toEqual(["error"]);
  });
  it("flags a persistent shell on an agent that pauses", () => {
    expect(where(m(...deep("d", { "interrupt-on": "pay" }), put("sh", "middleware", { class: "ShellToolMiddleware" }), link("d", "uses_middleware", "sh")), "shell-interrupt")).toEqual(["sh"]);
  });
  it("flags memory every user shares and the agent writes", () => {
    const on = (...ops: Op[]) => where(m(...ops, ...deploy("langsmith-cloud", ["d"])), "shared-memory");
    expect(on(...files("StoreBackend", { namespace: "org" }))).toEqual(["b"]);
    expect(on(...files("StoreBackend", { namespace: "user" }))).toEqual([]);
    expect(on(...files("StoreBackend", { namespace: "org" }), deny("p", "/**"), link("d", "permissions", "p"))).toEqual([]);
  });
  it("finds a rule an earlier one hides: the first match wins", () => {
    const two = (first: string, second: string) => fired(m(...deep("d"), deny("open", "/work/**", "allow"), deny("closed", "/work/secret/**"), link("d", "permissions", first, { order: 1 }), link("d", "permissions", second, { order: 2 })), "permissions");
    expect(two("open", "closed")).toMatchObject([{ severity: "error", subjects: ["closed", "open", "d"] }]);
    expect(two("closed", "open")).toEqual([]);
  });
  it("refuses permissions where a shell would walk around them, except under a route", () => {
    const sandbox = [...files("CompositeBackend"), put("box", "backend", { class: "LangSmithSandbox" }), put("mem", "backend", { class: "StateBackend" }), link("b", "routes", "box", { default: true }), link("b", "routes", "mem", { prefix: "/mem/" })];
    expect(fired(m(...sandbox, deny("p", "/etc/**"), link("d", "permissions", "p")), "permissions")[0]!.message).toMatch(/NotImplementedError/);
    expect(fired(m(...sandbox, deny("p", "/mem/**"), link("d", "permissions", "p")), "permissions")).toEqual([]);
  });
  it("says when a subagent's own list drops its parent's deny", () => {
    const sub = [...deep("d"), put("s", "subagent", { description: "x" }), link("d", "subagents", "s"), deny("locked", "/policies/**"), deny("other", "/tmp/**"), link("d", "permissions", "locked"), link("s", "permissions", "other")];
    expect(fired(m(...sub), "permissions")).toMatchObject([{ severity: "warn", subjects: ["s", "locked"] }]);
    expect(fired(m(...sub, link("s", "permissions", "locked")), "permissions")).toEqual([]);
  });
});

describe("langchain.subagent-spec and langchain.async-subagent", () => {
  it("wants a description, and no skills on a fork", () => {
    expect(where(m(put("a", "subagent"), put("b", "subagent", { description: "x", mode: "fork", skills: "/s/" })), "subagent-spec")).toEqual(["a", "b"]);
  });
  it("wants a co-deployed graph on the same Agent Server", () => {
    const pair = [...deep("d"), ...agent("bg"), put("s", "async_subagent", { description: "x" }), link("d", "subagents", "s")];
    expect(fired(m(...pair), "async-subagent")[0]!.message).toMatch(/neither a url nor a graph/);
    const wired = [...pair, link("s", "runnable", "bg")];
    expect(fired(m(...wired, ...deploy("langsmith-cloud", ["d"])), "async-subagent")).toMatchObject([{ subjects: ["s", "bg", "prod"] }]);
    expect(fired(m(...wired, ...deploy("langsmith-cloud", ["d", "bg"])), "async-subagent")).toEqual([]);
    expect(fired(m(...wired, ...deploy("own-service", ["d", "bg"])), "async-subagent")[0]!.message).toMatch(/not an Agent Server/);
  });
});

describe("agents in production", () => {
  it("caps the loop with a call limit or a recursion_limit, and only cares once deployed", () => {
    const on = (target: string, ...ops: Op[]) => where(m(...ops, ...deploy(target, ["a"])), "uncapped-loop");
    expect(on("langsmith-cloud", ...agent("a"))).toEqual(["a"]);
    expect(on("langsmith-cloud", ...agent("a"), ...cap("a"))).toEqual([]);
    expect(on("langsmith-cloud", ...agent("a", { "recursion-limit": 50 }))).toEqual([]);
    expect(on("langgraph-dev", ...agent("a"))).toEqual([]);
  });
  it("hands tool failures to the model", () => {
    const on = (props?: Props) => fired(m(...agent("a"), put("t", "tool", { effect: "read" }), link("a", "tools", "t"), ...(props ? [put("mw", "middleware", props), link("a", "uses_middleware", "mw")] : [])), "tool-error");
    expect(on()).toMatchObject([{ severity: "info", subjects: ["a", "t"] }]);
    expect(on({ class: "ToolErrorMiddleware" })).toEqual([]);
    expect(on({ class: "ToolRetryMiddleware", tools: "t" })).toEqual([]);
    expect(on({ class: "ToolRetryMiddleware", tools: "other" })).toHaveLength(1);
    expect(on({ class: "ToolRetryMiddleware", "on-failure": "error" })).toHaveLength(1);
  });
  it("counts an MCP server's tools unless some are picked, or searched", () => {
    const on = (props: Props, ...ops: Op[]) => where(m(...agent("a"), put("s", "mcp_adapter", props), link("a", "tools", "s"), ...ops), "tool-overload");
    expect(on({ "tool-count": 40 })).toEqual(["a"]);
    expect(on({ "tool-count": 40, tools: "x, y" })).toEqual([]);
    expect(on({ "tool-count": 40 }, put("p", "middleware", { class: "ToolSearchMiddleware" }), link("a", "uses_middleware", "p"))).toEqual([]);
  });
  it("does not cut a run that may be doing something irreversible", () => {
    const on = (s: string) => fired(m(...agent("a"), irreversible, link("a", "tools", "pay"), ...deploy("langsmith-cloud", ["a"], { "multitask-strategy": s })), "double-texting");
    expect(on("rollback")[0]!.message).toMatch(/the effect stays/);
    expect(on("enqueue")).toEqual([]);
  });
  it("wants authentication where the server has none of its own", () => {
    const on = (target: string, props = {}) => fired(m(...agent("a"), ...deploy(target, ["a"], props)), "open-server").map((f) => f.severity);
    expect(on("standalone")).toEqual(["warn"]);
    expect(on("self-hosted", { critical: true })).toEqual(["error"]);
    expect(on("standalone", { auth: "custom" })).toEqual([]);
    expect(on("langsmith-cloud")).toEqual([]);
    expect(on("own-service")).toEqual([]);
  });
});

describe("LangSmith and MCP", () => {
  it("wants traces and one evaluator somewhere once deployed", () => {
    const bare = [...agent("a"), put("prod", "deployment", { target: "langsmith-cloud" }), link("prod", "graphs", "a")];
    expect(fired(m(...bare), "unobserved").map((f) => f.severity)).toEqual(["warn", "info"]);
    const scored = [put("ds", "dataset"), put("e", "evaluator"), link("ds", "experiment", "a"), link("ds", "evaluators", "e")];
    expect(fired(m(...bare, ...scored), "unobserved").map((f) => f.severity)).toEqual(["warn"]);
  });
  it("keeps evaluators that need a reference or a second run off live traces", () => {
    const on = (props: Props) => where(m(put("p", "tracing_project"), put("e", "evaluator", props), link("p", "evaluators", "e")), "evaluator-reference");
    expect(on({ "needs-reference": true })).toEqual(["e"]);
    expect(on({ type: "pairwise" })).toEqual(["e"]);
    expect(on({ type: "code" })).toEqual([]);
  });
  it("points at the new MCP adapter", () => {
    expect(where(m(put("old", "mcp_adapter", { class: "MultiServerMCPClient" }), put("new", "mcp_adapter")), "legacy-mcp")).toEqual(["old"]);
  });
});
