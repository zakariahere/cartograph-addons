import type { AddOn, AddOnPackage, PaletteEntry, RenderHints } from "@cartograph/core";
import { z } from "zod";
import { type Bridges, K, bridgeEdges, edgeTypes, elementTypes } from "./kinds.ts";
import { overlay } from "./overlay.ts";
import { adkReliability } from "./reliability.ts";
import { rules } from "./rules.ts";
import { tools } from "./tools.ts";

export { type Bridges, K, AGENTS, NODES, TOOLS, CALLBACKS, MAX_LLM_CALLS } from "./kinds.ts";
export { adkReliability } from "./reliability.ts";
export { toPython } from "./python.ts";

const blue = { fill: "#e3ecff", stroke: "#315cfd" };
const template = { fill: "#eef1f7", stroke: "#5d6b82" };
const amber = { fill: "#fff6e5", stroke: "#d98a00" };
const violet = { fill: "#f1efff", stroke: "#8b5cf6" };
const white = { fill: "#ffffff", stroke: "#5d6b82" };

/**
 * LlmAgents in the brand's electric blue, the Workflow that drives them in deep graphite, template
 * workflows greyed out (ADK 2.x supersedes them), what leaves the process (A2A, a person) in amber,
 * where you stop being in control, and the Runner's services in violet, where state lives.
 */
const render: RenderHints = {
  kinds: {
    [K.app]: { shape: "rectangle", fill: "#0b1018", stroke: "#315cfd", label: "App" },
    [K.llmAgent]: { shape: "rectangle", ...blue, label: "LlmAgent" },
    [K.workflow]: { shape: "rectangle", fill: "#dfe6f3", stroke: "#0b1018", label: "Workflow" },
    [K.sequential]: { shape: "rectangle", ...template, label: "SequentialAgent" },
    [K.parallel]: { shape: "rectangle", ...template, label: "ParallelAgent" },
    [K.loop]: { shape: "rectangle", ...template, label: "LoopAgent" },
    [K.custom]: { shape: "rectangle", ...blue, label: "BaseAgent" },
    [K.remote]: { shape: "rectangle", ...amber, label: "RemoteA2aAgent" },
    [K.functionNode]: { shape: "rectangle", ...white, label: "FunctionNode" },
    [K.requestInput]: { shape: "diamond", ...amber, label: "RequestInput" },
    [K.llm]: { shape: "ellipse", fill: "#edf1f8", stroke: "#0b1018", label: "model" },
    [K.functionTool]: { shape: "rectangle", ...white, label: "FunctionTool" },
    [K.longRunning]: { shape: "rectangle", ...white, label: "LongRunningFunctionTool" },
    [K.agentTool]: { shape: "rectangle", fill: "#f5f8ff", stroke: "#315cfd", label: "AgentTool" },
    [K.builtIn]: { shape: "ellipse", fill: "#e2f5e9", stroke: "#2f9e5b", label: "built-in tool" },
    [K.mcp]: { shape: "rectangle", ...amber, label: "McpToolset" },
    [K.openapi]: { shape: "rectangle", ...white, label: "OpenAPIToolset" },
    [K.toolset]: { shape: "rectangle", ...white, label: "toolset" },
    [K.credential]: { shape: "diamond", fill: "#ffffff", stroke: "#4b6080", label: "AuthCredential" },
    [K.plugin]: { shape: "diamond", fill: "#f5f7fb", stroke: "#5d6b82", label: "plugin" },
    [K.sessions]: { shape: "rectangle", ...violet, label: "SessionService" },
    [K.memory]: { shape: "rectangle", ...violet, label: "MemoryService" },
    [K.artifacts]: { shape: "rectangle", ...violet, label: "ArtifactService" },
    [K.evalSet]: { shape: "ellipse", fill: "#ecf8f1", stroke: "#2f9e5b", label: "eval set" },
  },
  edges: {
    [K.rootAgent]: { label: "root_agent" },
    [K.subAgents]: { label: "sub_agents" },
    [K.tools]: { label: "tools" },
    [K.model]: { label: "model" },
    [K.agent]: { label: "agent" },
    [K.start]: { label: "START" },
    [K.edge]: { label: "" },
    [K.plugins]: { label: "plugins", dashed: true },
    [K.service]: { label: "service" },
    [K.authConfig]: { label: "auth", dashed: true },
    [K.evaluates]: { label: "adk eval", dashed: true },
    [K.landsAs]: { label: "lands as", dashed: true },
    [K.readsFrom]: { label: "reads", dashed: true },
    [K.wokenBy]: { label: "wakes", dashed: true, reverse: true },
  },
};

/** What a person reaches for first, with ADK's own defaults written where ADK has a sane one. */
const palette: PaletteEntry[] = [
  { kind: K.app, hint: "An App and the Runner that serves it." },
  { kind: K.llmAgent, hint: "A model, an instruction, tools. Link a model to it." },
  { kind: K.workflow, hint: "ADK 2.x graph: wire nodes from START, route on Event(route=...)." },
  { kind: K.functionNode, hint: "A plain function as a Workflow node; list the routes it emits." },
  { kind: K.requestInput, hint: "The Workflow waits for a person here." },
  { kind: K.llm, label: "Gemini", props: { class: "Gemini", model: "gemini-flash-latest" } },
  { kind: K.llm, label: "Claude", props: { class: "Claude", model: "claude-sonnet-4-6" } },
  { kind: K.functionTool, label: "read FunctionTool", hint: "Looks things up, changes nothing.", props: { effect: "read" } },
  { kind: K.functionTool, label: "write FunctionTool", hint: "Changes state that can be fixed afterwards.", props: { effect: "write" } },
  { kind: K.functionTool, label: "irreversible FunctionTool", hint: "Money moved, mail sent: ADK asks a person first.", props: { effect: "irreversible", "require-confirmation": true } },
  { kind: K.functionTool, label: "exit_loop", hint: "Escalates: ends the LoopAgent it runs in.", props: { effect: "read", escalates: true } },
  { kind: K.longRunning, props: { effect: "write" } },
  { kind: K.builtIn, label: "google_search", props: { tool: "google_search" } },
  { kind: K.builtIn, label: "load_memory", props: { tool: "load_memory" } },
  { kind: K.mcp, hint: "An MCP server's tools. Set tool_filter." },
  { kind: K.remote, hint: "An agent elsewhere, over A2A.", props: { "use-legacy": false } },
  { kind: K.sessions, label: "VertexAiSessionService", props: { class: "VertexAiSessionService" } },
  { kind: K.sessions, label: "DatabaseSessionService", props: { class: "DatabaseSessionService" } },
  { kind: K.memory, label: "VertexAiMemoryBankService", props: { class: "VertexAiMemoryBankService" } },
  { kind: K.artifacts, label: "GcsArtifactService", props: { class: "GcsArtifactService" } },
  { kind: K.credential, props: { "auth-type": "OAUTH2" } },
];

/**
 * The ADK add-on. `bridges` names the kinds of other add-ons a tool call lands as, a tool reads and
 * an app is woken by; the workspace's cartograph.json passes them, so this add-on never imports another.
 */
export const adkWith = (bridges: Bridges = {}): AddOn => ({
  id: "adk",
  doc:
    "Google's Agent Development Kit (ADK 2.x) in its own words: App and Runner, LlmAgent, Workflow graphs (FunctionNode, " +
    "RequestInput, routes), the template workflows (SequentialAgent, ParallelAgent, LoopAgent), RemoteA2aAgent, FunctionTool, " +
    "AgentTool, built-in tools, McpToolset, OpenAPIToolset, plugins, and the session, memory and artifact services. Rules check " +
    "state keys and their scopes, built-in tool limits, loop exits, transfer descriptions, confirmation before irreversible tools " +
    "and services that would not survive a deploy. adk_python writes the agent.py skeleton.",
  elementTypes,
  edgeTypes: [...edgeTypes, ...bridgeEdges(bridges)],
  rules,
  tools,
  render,
  palette,
  overlay,
  importers: [{ id: "adk.python", doc: "Later: read an ADK agent.py (agents, tools, Workflow edges) into the model." }],
  exporters: [{ id: "adk.python", doc: "agent.py skeleton from the design: the adk_python tool." }],
});

/** The add-on on its own, with no bridges. */
export const adk: AddOn = adkWith();

const Kinds = z.array(z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9_-]*$/, "a full kind, e.g. cqrs.command"));

/** The package as a host loads it. Its options are the bridges, named in cartograph.json. */
export const cartograph: AddOnPackage<Bridges> = {
  contract: 1,
  id: "adk",
  options: z.object({ effects: Kinds.optional(), reads: Kinds.optional(), triggers: Kinds.optional() }).strict(),
  create: (bridges) => adkWith(bridges),
  contributes: { "reliability.adapter": adkReliability },
};
