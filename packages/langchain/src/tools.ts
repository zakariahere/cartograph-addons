import type { ToolSpec } from "@cartograph/core";
import { z } from "zod";
import { toPython } from "./python.ts";

/**
 * Why a LangChain tool at all: the design already names every class, argument and edge of the
 * agent.py and langgraph.json it stands for. Writing them is a walk over LangChain's own vocabulary
 * no generic tool knows, and it turns the diagram into the first commit of the code.
 */
export const tools: ToolSpec[] = [
  {
    name: "langchain_python",
    description:
      "LangChain, LangGraph and Deep Agents only. Writes the design as Python skeletons: agent.py (chat models, @tools, middleware, " +
      "create_agent, create_deep_agent with its subagents, backends and permissions, StateGraphs with their nodes, routes and Sends), the " +
      "langgraph.json of each Agent Server deployment, and evals.py when a dataset runs experiments. Bodies are TODOs. Returns the code; it writes no file.",
    input: { model: z.string().optional() },
    readOnly: true,
    run: async (a, { workspace: ws }) => {
      const files = toPython(await ws.model(a.model as string | undefined), ws.registry.ruleCtx);
      return { text: files.length ? files.map((f) => `# ==== ${f.path} ====\n${f.text}`).join("\n") : "nothing to write: no LangChain elements in this model" };
    },
  },
];
