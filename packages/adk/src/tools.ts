import type { ToolSpec } from "@cartograph/core";
import { z } from "zod";
import { toPython } from "./python.ts";

/**
 * Why an ADK tool at all: the design already says every class and argument of the agent.py it
 * stands for. Writing that file is a walk over ADK's own vocabulary no generic tool knows, and
 * it turns the diagram into the first commit of the code.
 */
export const tools: ToolSpec[] = [
  {
    name: "adk_python",
    description:
      "ADK only. Writes the design as an ADK Python agent.py skeleton: models, FunctionTools (with require_confirmation), toolsets, " +
      "LlmAgents with their tools, sub_agents, output_key and callbacks, Workflows with their edges and routes, the App with its " +
      "plugins and the Runner with its services. Bodies are TODOs. Returns the code; it writes no file.",
    input: { model: z.string().optional() },
    readOnly: true,
    run: async (a, { workspace: ws }) => {
      const m = await ws.model(a.model as string | undefined);
      return { text: toPython(m, ws.registry.ruleCtx) };
    },
  },
];
