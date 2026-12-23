import { reliability } from "@cartograph/addon-reliability";
import { Registry, emptyModel } from "@cartograph/core";
import { describe, expect, it } from "vitest";
import { langchain, langchainReliability, toPython } from "../src/index.ts";
import { build, deploy, link, put } from "./helpers.ts";
import { kitchen } from "./kitchen.ts";
import { sample } from "./sample.ts";

const reg = new Registry([langchain, reliability([langchainReliability])]);
const files = (ops: typeof sample) => {
  const sorted = [...ops.filter((o) => o.op !== "link"), ...ops.filter((o) => o.op === "link")];
  return new Map(toPython(build(reg, ...sorted), reg.ruleCtx).map((f) => [f.path, f.text]));
};

// Both designs were also imported with langchain 1.7, langgraph 1.3 and deepagents 0.7: every graph compiles.
describe("langchain_python on the sample", () => {
  const out = files(sample);
  const code = out.get("agent.py")!;
  const at = (needle: string) => {
    const i = code.indexOf(needle);
    if (i < 0) throw new Error(`not in agent.py: ${needle}`);
    return i;
  };

  it("writes the graph as LangGraph spells it", () => {
    for (const line of [
      "messages: Annotated[list, add_messages]",
      'add_node("investigate", investigate, retry_policy=RetryPolicy(max_attempts=3), timeout=60)',
      'add_conditional_edges("intake", route_intake, {"minor": "close_minor", "major": "plan_probes"})',
      'return [Send("investigate", {"item": item})',
      'add_edge("announce", END)',
      'answer = interrupt("Roll back to the last good release?")',
      "async def investigate(state) -> dict:",
    ])
      expect(code).toContain(line);
  });

  it("writes the deep agent with its subagents, files, permissions and approvals", () => {
    for (const line of [
      "subagents=[code_historian, log_diver, write_up],",
      'routes={"/runbooks/": runbooks, "/memories/": team_memory},',
      'interrupt_on={"restart_service": True},',
      "permissions=[runbooks_locked],",
      "ModelFallbackMiddleware(gpt),",
      'graph_id="postmortem",',
    ])
      expect(code).toContain(line);
  });

  it("defines every name before it is used", () => {
    expect(at("haiku = init_chat_model(")).toBeLessThan(at("log_diver = SubAgent("));
    expect(at("team_memory = StoreBackend(")).toBeLessThan(at("workspace = CompositeBackend("));
    expect(at("detective = create_deep_agent(")).toBeLessThan(at("incident_flow = incident_flow_builder.compile("));
  });

  it("leaves persistence to the Agent Server, and lists its graphs in langgraph.json", () => {
    expect(code).not.toContain("checkpointer=");
    expect(JSON.parse(out.get("langgraph.json")!)).toEqual({ dependencies: ["."], graphs: { incident_flow: "./agent.py:incident_flow", postmortem: "./agent.py:postmortem" }, env: ".env" });
  });

  it("writes the experiment with an evaluator that takes the reference", () => {
    expect(out.get("evals.py")).toContain("def root_cause_match(outputs: dict, reference_outputs: dict) -> dict:");
    expect(out.get("evals.py")).toContain('data="past-incidents",');
  });
});

describe("langchain_python on the rest", () => {
  const code = files(kitchen).get("agent.py")!;

  it("turns a goto from an agent into a handoff tool, and from a node into a Command", () => {
    expect(code).toContain('return Command(goto="support", graph=Command.PARENT, update={"messages": [asked, done]})');
    expect(code).toContain("tools=[ask_analyst, pay, transfer_to_support],");
    expect(code).toContain('async def sort(state) -> Command[Literal["sales", "support", "__end__"]]:');
    expect(code).toContain('add_conditional_edges(START, route_desk, {"new": "sort", "back again": "support"})');
  });

  it("gives each middleware the arguments it takes", () => {
    for (const line of [
      'HumanInTheLoopMiddleware(interrupt_on={"pay": True}),',
      'ToolErrorMiddleware(on_error=on_tool_error, tools=["ask_analyst"]),',
      'ToolCallLimitMiddleware(tool_name="pay", run_limit=3),',
      "ModelCallLimitMiddleware(run_limit=20, thread_limit=200),",
      'PIIMiddleware("credit_card", strategy="mask"),',
      "BudgetGuard(),",
      "ShellToolMiddleware(execution_policy=DockerExecutionPolicy()),",
    ])
      expect(code).toContain(line);
  });

  it("keeps names and text safe inside Python strings", () => {
    expect(code).toContain('system_prompt="Sell, and say \\"please\\".",');
    expect(code).toContain(`"""POST /pay with '''quotes'''."""`);
  });

  it("compiles with its own persistence outside an Agent Server", () => {
    expect(code).toContain('desk = desk_builder.compile(checkpointer=saver, store=shelf, name="desk").with_config({"recursion_limit": 60})');
  });

  it("puts each server's langgraph.json in its own folder when there are several, with its auth", () => {
    const out = files([...kitchen, ...deploy("standalone", ["desk"], { auth: "custom" }), put("dev", "deployment"), link("dev", "graphs", "desk", { "graph-id": "front-desk" })]);
    expect(JSON.parse(out.get("prod/langgraph.json")!).auth).toEqual({ path: "./auth.py:auth" });
    expect(JSON.parse(out.get("dev/langgraph.json")!).graphs).toEqual({ "front-desk": "./agent.py:desk" });
  });

  it("writes nothing when there is nothing to write", () => {
    expect(toPython(emptyModel("x"), reg.ruleCtx)).toEqual([]);
  });
});
