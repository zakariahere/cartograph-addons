import type { AddOn, AddOnPackage, PaletteEntry, RenderHints } from "@cartograph/core";
import { z } from "zod";
import { type Bridges, K, bridgeEdges, edgeTypes, elementTypes } from "./kinds.ts";
import { overlay } from "./overlay.ts";
import { langchainReliability } from "./reliability.ts";
import { rules } from "./rules.ts";
import { tools } from "./tools.ts";

export { type Bridges, K, MIDDLEWARE, NODES, RUNNABLES, SUBAGENTS, TOOLS } from "./kinds.ts";
export { langchainReliability } from "./reliability.ts";
export { type SourceFile, toPython } from "./python.ts";

const blue = { fill: "#e3ecff", stroke: "#315cfd" };
const pale = { fill: "#f5f8ff", stroke: "#315cfd" };
const amber = { fill: "#fff6e5", stroke: "#d98a00" };
const violet = { fill: "#f1efff", stroke: "#8b5cf6" };
const green = { fill: "#ecf8f1", stroke: "#2f9e5b" };
const white = { fill: "#ffffff", stroke: "#5d6b82" };

/**
 * Agents in the brand's electric blue and their subagents in a paler one, the StateGraph that drives
 * them in graphite, what leaves the process in amber, where you stop being in control, where state
 * and files live in violet, and LangSmith in green.
 */
const render: RenderHints = {
  kinds: {
    [K.deployment]: { shape: "rectangle", fill: "#0b1018", stroke: "#315cfd", label: "deployment" },
    [K.agent]: { shape: "rectangle", ...blue, label: "create_agent" },
    [K.deepAgent]: { shape: "rectangle", ...blue, label: "create_deep_agent" },
    [K.stateGraph]: { shape: "rectangle", fill: "#dfe6f3", stroke: "#0b1018", label: "StateGraph" },
    [K.node]: { shape: "rectangle", ...white, label: "node" },
    [K.remoteGraph]: { shape: "rectangle", ...amber, label: "RemoteGraph" },
    [K.subagent]: { shape: "rectangle", ...pale, label: "SubAgent" },
    [K.compiledSubagent]: { shape: "rectangle", ...pale, label: "CompiledSubAgent" },
    [K.asyncSubagent]: { shape: "rectangle", ...amber, label: "AsyncSubAgent" },
    [K.backend]: { shape: "rectangle", ...violet, label: "backend" },
    [K.permission]: { shape: "diamond", fill: "#ffffff", stroke: "#4b6080", label: "FilesystemPermission" },
    [K.chatModel]: { shape: "ellipse", fill: "#edf1f8", stroke: "#0b1018", label: "chat model" },
    [K.tool]: { shape: "rectangle", ...white, label: "@tool" },
    [K.mcp]: { shape: "rectangle", ...amber, label: "MCPAdapter" },
    [K.middleware]: { shape: "diamond", fill: "#f5f7fb", stroke: "#5d6b82", label: "middleware" },
    [K.vectorStore]: { shape: "rectangle", ...violet, label: "vector store" },
    [K.checkpointer]: { shape: "rectangle", ...violet, label: "checkpointer" },
    [K.store]: { shape: "rectangle", ...violet, label: "store" },
    [K.project]: { shape: "rectangle", ...green, label: "tracing project" },
    [K.dataset]: { shape: "rectangle", ...green, label: "dataset" },
    [K.evaluator]: { shape: "ellipse", ...green, label: "evaluator" },
  },
  edges: {
    [K.graphs]: { label: "graphs" },
    [K.model]: { label: "model" },
    [K.tools]: { label: "tools" },
    [K.usesMiddleware]: { label: "middleware", dashed: true },
    [K.subagents]: { label: "task" },
    [K.runnable]: { label: "runnable" },
    [K.usesBackend]: { label: "backend" },
    [K.routes]: { label: "" },
    [K.permissions]: { label: "permissions", dashed: true },
    [K.persistence]: { label: "persists" },
    [K.retriever]: { label: "retriever" },
    [K.start]: { label: "START" },
    [K.edge]: { label: "" },
    [K.conditional]: { label: "" },
    [K.send]: { label: "Send" },
    [K.goto]: { label: "goto" },
    [K.end]: { label: "END", dashed: true },
    [K.tracesTo]: { label: "traces", dashed: true },
    [K.experiment]: { label: "evaluate", dashed: true },
    [K.evaluators]: { label: "scored by", dashed: true },
    [K.landsAs]: { label: "lands as", dashed: true },
    [K.readsFrom]: { label: "reads", dashed: true },
    [K.wokenBy]: { label: "wakes", dashed: true, reverse: true },
  },
};

/** What a person reaches for first, with a sane starting value where the framework leaves one open. */
const palette: PaletteEntry[] = [
  { kind: K.deployment, label: "LangSmith deployment", hint: "An Agent Server on LangSmith Cloud.", props: { target: "langsmith-cloud" } },
  { kind: K.deployment, label: "own service", hint: "Your FastAPI or worker runs the graph: bring your own checkpointer.", props: { target: "own-service" } },
  { kind: K.agent, hint: "A model calling tools in a loop. Link a model to it." },
  { kind: K.deepAgent, hint: "An agent with files, subagents and summarization, for long tasks." },
  { kind: K.stateGraph, hint: "Your own control flow: wire nodes from START.", props: { state: "messages:add_messages" } },
  { kind: K.node, hint: "A function of the graph. List the channels it writes." },
  { kind: K.node, label: "approval node", hint: "interrupt(): the graph waits for a person here.", props: { interrupt: "Approve?" } },
  { kind: K.subagent, hint: "Works in its own context window. Give it a description." },
  { kind: K.compiledSubagent },
  { kind: K.asyncSubagent, hint: "Runs in the background on an Agent Protocol server." },
  { kind: K.chatModel, label: "Claude", props: { model: "anthropic:claude-sonnet-5", timeout: "60s" } },
  { kind: K.chatModel, label: "GPT", props: { model: "openai:gpt-6.1-sol", timeout: "60s" } },
  { kind: K.chatModel, label: "Gemini", props: { model: "google_genai:gemini-4-hydrogen", timeout: "60s" } },
  { kind: K.tool, label: "read tool", hint: "Looks things up, changes nothing.", props: { effect: "read" } },
  { kind: K.tool, label: "write tool", hint: "Changes state that can be fixed afterwards.", props: { effect: "write" } },
  { kind: K.tool, label: "irreversible tool", hint: "Money moved, mail sent: put it under interrupt_on.", props: { effect: "irreversible" } },
  { kind: K.mcp, hint: "An MCP server's tools. Keep only the ones it needs." },
  { kind: K.middleware, label: "human in the loop", hint: "List the tools a person approves in interrupt-on.", props: { class: "HumanInTheLoopMiddleware" } },
  { kind: K.middleware, label: "model call limit", props: { class: "ModelCallLimitMiddleware", "run-limit": 50 } },
  { kind: K.middleware, label: "tool retry", props: { class: "ToolRetryMiddleware" } },
  { kind: K.middleware, label: "tool errors", hint: "The model reads a failure instead of the run ending.", props: { class: "ToolErrorMiddleware" } },
  { kind: K.middleware, label: "model fallback", hint: "Link the models to fall back to.", props: { class: "ModelFallbackMiddleware" } },
  { kind: K.middleware, label: "PII", props: { class: "PIIMiddleware", "pii-type": "email" } },
  { kind: K.middleware, label: "your own middleware", props: { class: "custom" } },
  { kind: K.backend, label: "StateBackend", props: { class: "StateBackend" } },
  { kind: K.backend, label: "StoreBackend", hint: "Files that outlive the thread, per user.", props: { class: "StoreBackend", namespace: "user" } },
  { kind: K.backend, label: "CompositeBackend", hint: "Routes path prefixes to other backends.", props: { class: "CompositeBackend" } },
  { kind: K.backend, label: "LangSmithSandbox", hint: "Adds an execute tool, in a sandbox.", props: { class: "LangSmithSandbox" } },
  { kind: K.permission, label: "deny writes", props: { operations: "write", paths: "/policies/**", mode: "deny" } },
  { kind: K.vectorStore },
  { kind: K.checkpointer, label: "PostgresSaver", props: { class: "PostgresSaver" } },
  { kind: K.store, label: "PostgresStore", props: { class: "PostgresStore" } },
  { kind: K.project },
  { kind: K.dataset },
  { kind: K.evaluator, label: "LLM as judge", props: { type: "llm-as-judge" } },
  { kind: K.evaluator, label: "code evaluator", props: { type: "code" } },
];

/**
 * The LangChain add-on. `bridges` names the kinds of other add-ons a tool call lands as, a tool reads
 * and a deployment is woken by; the workspace's cartograph.json passes them, so this add-on never
 * imports another.
 */
export const langchainWith = (bridges: Bridges = {}): AddOn => ({
  id: "langchain",
  doc:
    "The LangChain family in its own words. LangChain: create_agent, chat models, @tools, middleware, MCPAdapter, retrievers. " +
    "LangGraph: StateGraph, nodes, conditional edges, Send, Command(goto), interrupt(), checkpointers and stores. Deep Agents: " +
    "create_deep_agent, subagents (compiled and async too), backends, filesystem permissions. LangSmith: Agent Server deployments, " +
    "tracing projects, datasets, evaluators. Rules check State channels and reducers, endless cycles, interrupts without a " +
    "checkpointer, side effects a retry repeats, irreversible tools nobody approves, shells on the host, memory shared between users " +
    "and unprotected servers. langchain_python writes agent.py, langgraph.json and evals.py.",
  elementTypes,
  edgeTypes: [...edgeTypes, ...bridgeEdges(bridges)],
  rules,
  tools,
  render,
  palette,
  overlay,
  importers: [{ id: "langchain.python", doc: "Later: read a compiled graph and its langgraph.json into the model." }],
  exporters: [{ id: "langchain.python", doc: "agent.py, langgraph.json and evals.py skeletons from the design: the langchain_python tool." }],
});

/** The add-on on its own, with no bridges. */
export const langchain: AddOn = langchainWith();

const Kinds = z.array(z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9_-]*$/, "a full kind, e.g. cqrs.command"));

/** The package as a host loads it. Its options are the bridges, named in cartograph.json. */
export const cartograph: AddOnPackage<Bridges> = {
  contract: 1,
  id: "langchain",
  options: z.object({ effects: Kinds.optional(), reads: Kinds.optional(), triggers: Kinds.optional() }).strict(),
  create: (bridges) => langchainWith(bridges),
  contributes: { "reliability.adapter": langchainReliability },
};
