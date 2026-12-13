import type { Element, Finding, Model, Rule, RuleCtx, Severity } from "@cartograph/core";
import { all, appsOf, effectOf, els, graphNodes, inEdges, modelOf, out, outEdges, parents, serviceOf, subtree, toolCount, writes } from "./graph.ts";
import { K, SOLO_BUILT_IN, TEMPLATE_WORKFLOWS, listOf } from "./kinds.ts";

const crit = (ctx: RuleCtx, ...xs: Element[]) => xs.some((x) => ctx.props(x).critical === true);
const ids = (xs: readonly Element[]) => xs.map((x) => x.id).join(", ");
const finding = (rule: string, severity: Severity, subjects: string[], message: string, fix?: string): Finding => ({
  severity,
  rule,
  subjects,
  message,
  ...(fix ? { fix } : {}),
});

/** Above this many tools, models pick the wrong one more often. */
export const TOOL_LIMIT = 20;

const scope = (key: string): "session" | "user" | "app" | "temp" => {
  const i = key.indexOf(":");
  return i < 0 ? "session" : (key.slice(0, i) as "user" | "app" | "temp");
};

/** Built-in tools that must stand alone on an agent: google_search, vertex_ai_search without the bypass flag, and code execution. */
const soloBuiltIns = (m: Model, ctx: RuleCtx, agent: Element): string[] => [
  ...out(m, agent.id, K.tools)
    .filter((t) => t.kind === K.builtIn && SOLO_BUILT_IN.includes(String(ctx.props(t).tool)) && ctx.props(t)["bypass-multi-tools-limit"] !== true)
    .map((t) => t.id),
  ...(ctx.props(agent)["code-executor"] === "BuiltInCodeExecutor" ? ["code_executor=BuiltInCodeExecutor"] : []),
];

export const rules: Rule[] = [
  {
    id: "adk.root-agent",
    doc: "An App has exactly one root_agent: the agent every run starts at.",
    check: (m) =>
      els(m, K.app).flatMap((a) => {
        const roots = out(m, a.id, K.rootAgent);
        return roots.length === 1
          ? []
          : [
              finding(
                "adk.root-agent",
                "error",
                [a.id, ...roots.map((r) => r.id)],
                roots.length === 0 ? `${a.id} has no root_agent: there is nothing to run` : `${a.id} has ${roots.length} root agents (${ids(roots)}): App takes one`,
                roots.length === 0 ? `root_agent -> the agent a run starts at` : `one root: a coordinator LlmAgent with the others as sub_agents, or a Workflow over them`,
              ),
            ];
      }),
  },
  {
    id: "adk.single-parent",
    doc: "An agent belongs to one parent: listing it in two sub_agents raises ValueError when ADK builds the tree.",
    check: (m) =>
      all(m)
        .filter((a) => parents(m, a.id).length > 1)
        .map((a) =>
          finding(
            "adk.single-parent",
            "error",
            [a.id, ...parents(m, a.id).map((p) => p.id)],
            `${a.id} is a sub-agent of ${ids(parents(m, a.id))}: ADK gives an agent one parent and raises ValueError on the second`,
            `keep one parent; call it from the others through an AgentTool, or make a second instance`,
          ),
        ),
  },
  {
    id: "adk.shape",
    doc: "Each agent has its shape: a SequentialAgent or ParallelAgent has steps to run, a LoopAgent something to repeat, a Workflow a START, an AgentTool an agent.",
    check: (m) => [
      ...els(m, K.sequential, K.parallel)
        .filter((a) => out(m, a.id, K.subAgents).length < 2)
        .map((a) => finding("adk.shape", "warn", [a.id], `${a.id} has ${out(m, a.id, K.subAgents).length} sub-agent(s): there is nothing to orchestrate`, `sub_agents -> each step`)),
      ...els(m, K.loop)
        .filter((a) => out(m, a.id, K.subAgents).length === 0)
        .map((a) => finding("adk.shape", "error", [a.id], `${a.id} loops over nothing`, `sub_agents -> what it repeats`)),
      ...els(m, K.workflow)
        .filter((w) => out(m, w.id, K.start).length === 0)
        .map((w) => finding("adk.shape", "error", [w.id], `${w.id} has no edge from START: the graph never begins`, `start -> its first node`)),
      ...els(m, K.agentTool)
        .filter((t) => out(m, t.id, K.agent).length !== 1)
        .map((t) => finding("adk.shape", "error", [t.id], `${t.id} wraps ${out(m, t.id, K.agent).length} agents: AgentTool(agent=...) takes one`, `agent -> the agent it runs`)),
    ],
  },
  {
    id: "adk.no-model",
    doc: "An LlmAgent without a model takes its nearest LlmAgent ancestor's; with none, it runs on whatever the default model is that day.",
    check: (m) =>
      els(m, K.llmAgent)
        .filter((a) => !modelOf(m, a).llm)
        .map((a) =>
          finding(
            "adk.no-model",
            "warn",
            [a.id],
            `${a.id} has no model and no LlmAgent above it has one: it runs on ADK's default model, which nobody chose for it`,
            `model -> the model it runs on, here or on the LlmAgent it sits under`,
          ),
        ),
  },
  {
    id: "adk.built-in-tool-alone",
    doc:
      "google_search, vertex_ai_search and code execution must be an agent's only tool, and cannot sit in a sub-agent, unless built " +
      "with bypass_multi_tools_limit=True. Wrap them in an AgentTool to mix them with others.",
    check: (m, ctx) =>
      els(m, K.llmAgent).flatMap((a): Finding[] => {
        const solo = soloBuiltIns(m, ctx, a);
        if (solo.length === 0) return [];
        const total = out(m, a.id, K.tools).length + (ctx.props(a)["code-executor"] === "BuiltInCodeExecutor" ? 1 : 0);
        const subjects = [a.id, ...solo.filter((s) => m.elements.has(s))];
        return [
          ...(total > 1
            ? [
                finding(
                  "adk.built-in-tool-alone",
                  "error",
                  subjects,
                  `${a.id} mixes ${solo.join(", ")} with other tools: ADK accepts those built-ins only as an agent's single tool`,
                  `give ${solo.join(", ")} its own LlmAgent and add that agent here as an AgentTool, or build it with bypass_multi_tools_limit=True (search tools only)`,
                ),
              ]
            : []),
          ...(parents(m, a.id).length > 0
            ? [
                finding(
                  "adk.built-in-tool-alone",
                  "error",
                  subjects,
                  `${a.id} is a sub-agent of ${ids(parents(m, a.id))} and uses ${solo.join(", ")}: built-in tools do not work inside a sub-agent`,
                  `call ${a.id} through an AgentTool instead of sub_agents, or set bypass_multi_tools_limit=True on a search tool`,
                ),
              ]
            : []),
        ];
      }),
  },
  {
    id: "adk.loop-exit",
    doc: "A LoopAgent stops at max_iterations or when an event escalates. With neither, it runs until max_llm_calls cuts the run.",
    check: (m, ctx) =>
      els(m, K.loop).flatMap((l) => {
        if (ctx.props(l)["max-iterations"] !== undefined) return [];
        const exits = subtree(m, l.id).filter((x) => x.kind === K.functionTool && ctx.props(x).escalates === true);
        const cap = appsOf(m, l.id).map((a) => Number(ctx.props(a)["max-llm-calls"]));
        const until = cap.length ? `max_llm_calls (${Math.min(...cap)})` : "max_llm_calls";
        return exits.length === 0
          ? [finding("adk.loop-exit", "error", [l.id], `${l.id} has no max_iterations and nothing in it escalates: it loops until ${until} ends the run with an error`, `max_iterations on ${l.id}, and an exit_loop tool that sets tool_context.actions.escalate`)]
          : [
              finding(
                "adk.loop-exit",
                "warn",
                [l.id, ...exits.map((x) => x.id)],
                `${l.id} stops only when the model calls ${ids(exits)}: a model that never does loops until ${until}`,
                `max_iterations on ${l.id} as a backstop`,
              ),
            ];
      }),
  },
  {
    id: "adk.template-workflow",
    doc: "SequentialAgent, ParallelAgent and LoopAgent are template workflows, superseded by graph and dynamic workflows in ADK 2.x (Python, TypeScript, Go, Kotlin).",
    check: (m) =>
      els(m, ...TEMPLATE_WORKFLOWS).map((a) =>
        finding(
          "adk.template-workflow",
          "info",
          [a.id],
          `${a.id} is a ${a.kind === K.sequential ? "SequentialAgent" : a.kind === K.parallel ? "ParallelAgent" : "LoopAgent"}: deprecated in ADK 2.x in favour of Workflow`,
          a.kind === K.sequential
            ? `a Workflow with START -> each step in turn`
            : a.kind === K.parallel
              ? `a Workflow that fans out: several edges from START, or a node that emits several routes`
              : `a dynamic workflow: an @node function that loops in code with its own cap`,
        ),
      ),
  },
  {
    id: "adk.state-unwritten",
    doc: "An instruction that templates {key} fails when nothing has written key: ADK raises KeyError. {key?} is optional.",
    check: (m, ctx) => {
      const written = new Set(all(m).flatMap((e) => writes(ctx, e)));
      return els(m, K.llmAgent).flatMap((a) =>
        listOf(ctx.props(a)["reads-state"])
          .filter((k) => !k.endsWith("?") && !written.has(k))
          .map((k) => {
            const s = scope(k);
            return s === "user" || s === "app"
              ? finding("adk.state-unwritten", "info", [a.id], `${a.id} reads {${k}}, which nothing in this design writes: it must be in ${s} state before the run`, `who seeds ${k}, or {${k}?} if it may be missing`)
              : finding(
                  "adk.state-unwritten",
                  "error",
                  [a.id],
                  `${a.id} reads {${k}}, which nothing writes: ADK raises KeyError when it fills the instruction`,
                  `output_key=${k} on the agent that produces it, a tool that sets tool_context.state["${k}"], or {${k}?}`,
                );
          }),
      );
    },
  },
  {
    id: "adk.parallel-state-clash",
    doc: "Branches that run at once share one state: two of them writing the same key race, and the last write wins.",
    check: (m, ctx) => {
      const branchesOf: [Element, Element[]][] = [
        ...els(m, K.parallel).map((p): [Element, Element[]] => [p, out(m, p.id, K.subAgents)]),
        ...els(m, K.workflow)
          .map((w): [Element, Element[]] => [w, out(m, w.id, K.start)])
          .filter(([, b]) => b.length > 1),
      ];
      return branchesOf.flatMap(([p, branches]) => {
        const by = new Map<string, string[]>();
        for (const b of branches) for (const k of new Set(subtree(m, b.id).flatMap((x) => writes(ctx, x)))) by.set(k, [...(by.get(k) ?? []), b.id]);
        return [...by]
          .filter(([, bs]) => bs.length > 1)
          .map(([k, bs]) =>
            finding(
              "adk.parallel-state-clash",
              "warn",
              [p.id, ...bs],
              `${bs.join(" and ")} run at once under ${p.id} and both write state["${k}"]: whichever finishes last wins`,
              `a key per branch (e.g. ${bs.map((b) => `${k}_${b.replace(/-/g, "_")}`).join(", ")}), merged by the step after`,
            ),
          );
      });
    },
  },
  {
    id: "adk.shared-state",
    doc: "app: state is shared by every user and session of the app. Writing a per-user answer there leaks it to everyone.",
    check: (m, ctx) =>
      els(m, K.app)
        .filter((a) => ctx.props(a).users === "many")
        .flatMap((a) =>
          out(m, a.id, K.rootAgent).flatMap((r) =>
            subtree(m, r.id).flatMap((x) =>
              writes(ctx, x)
                .filter((k) => scope(k) === "app")
                .map((k) =>
                  finding(
                    "adk.shared-state",
                    "warn",
                    [x.id, a.id],
                    `${x.id} writes state["${k}"], which every user of ${a.id} reads: one user's data shows up in another's run`,
                    `user:${k.slice(4)} for per-user data, or keep app: for values that are the same for everyone`,
                  ),
                ),
            ),
          ),
        ),
  },
  {
    id: "adk.ephemeral-services",
    doc: "In-memory session and artifact services live in one process: a deployed app loses every session on restart, and instances do not share them.",
    check: (m, ctx) =>
      els(m, K.app)
        .filter((a) => ctx.props(a).deploy !== "local")
        .flatMap((a): Finding[] => {
          const p = ctx.props(a);
          const many = Number(p.instances ?? 1) > 1;
          const pauses = out(m, a.id, K.rootAgent)
            .flatMap((r) => subtree(m, r.id))
            .concat(out(m, a.id, K.rootAgent).flatMap((r) => (r.kind === K.workflow ? graphNodes(m, r.id) : [])))
            .some((x) => x.kind === K.requestInput || x.kind === K.longRunning || ctx.props(x)["require-confirmation"] === true);
          const sessions = serviceOf(m, a.id, K.sessions);
          const artifacts = serviceOf(m, a.id, K.artifacts);
          const memory = serviceOf(m, a.id, K.memory);
          const lost = `sessions, their events and state${pauses ? ", and runs paused for a person" : ""}`;
          return [
            ...(!sessions || ctx.props(sessions).class === "InMemorySessionService"
              ? [
                  finding(
                    "adk.ephemeral-services",
                    many || crit(ctx, a) ? "error" : "warn",
                    [a.id, ...(sessions ? [sessions.id] : [])],
                    many
                      ? `${a.id} runs ${p.instances} instances on ${sessions ? "InMemorySessionService" : "the default in-memory sessions"}: each has its own ${lost}, and a user's next turn may land on one that has never seen them`
                      : `${a.id} is deployed (${p.deploy}) with ${sessions ? "InMemorySessionService" : "the default in-memory sessions"}: a restart forgets ${lost}`,
                    `DatabaseSessionService or VertexAiSessionService`,
                  ),
                ]
              : []),
            ...(artifacts && ctx.props(artifacts).class === "InMemoryArtifactService"
              ? [finding("adk.ephemeral-services", "warn", [a.id, artifacts.id], `${a.id} keeps artifacts in InMemoryArtifactService: every file and version is gone on restart`, `GcsArtifactService`)]
              : []),
            ...(memory && ctx.props(memory).class === "InMemoryMemoryService"
              ? [finding("adk.ephemeral-services", "info", [a.id, memory.id], `${a.id} uses InMemoryMemoryService: keyword matching, made for prototypes, forgotten on restart`, `VertexAiMemoryBankService (extraction and consolidation) or VertexAiRagMemoryService`)]
              : []),
          ];
        }),
  },
  {
    id: "adk.unconfirmed-irreversible",
    doc: "A model that can call an irreversible tool needs a check before it does: require_confirmation on the tool, a before_tool_callback, or a guarding plugin.",
    check: (m, ctx) =>
      els(m, K.llmAgent).flatMap((a) => {
        const callbacks = listOf(ctx.props(a).callbacks);
        const guarded = callbacks.includes("before_tool_callback") || appsOf(m, a.id).some((app) => out(m, app.id, K.plugins).some((p) => ctx.props(p)["guards-tools"] === true));
        if (guarded) return [];
        return out(m, a.id, K.tools)
          .filter((t) => t.kind !== K.agentTool && effectOf(m, ctx, t) === "irreversible" && ctx.props(t)["require-confirmation"] !== true)
          .map((t) =>
            finding(
              "adk.unconfirmed-irreversible",
              crit(ctx, a, t) ? "error" : "warn",
              [t.id, a.id],
              `${a.id} can call ${t.id}, which cannot be undone, and nothing asks first: the model alone decides`,
              `require_confirmation=True on ${t.id} (ADK pauses and asks through adk_request_confirmation), or a before_tool_callback or plugin that checks it`,
            ),
          );
      }),
  },
  {
    id: "adk.transfer-description",
    doc: "An LlmAgent picks the sub-agent to transfer_to_agent by its description. A sub-agent without one is a guess.",
    check: (m, ctx) =>
      els(m, K.llmAgent).flatMap((p) =>
        out(m, p.id, K.subAgents)
          .filter((s) => !ctx.props(s).description)
          .map((s) =>
            finding(
              "adk.transfer-description",
              "warn",
              [s.id, p.id],
              `${p.id} may transfer to ${s.id}, which has no description: the model has only its name to go on`,
              `description on ${s.id}: what it handles, and what it does not`,
            ),
          ),
      ),
  },
  {
    id: "adk.tool-overload",
    doc: `More than ${TOOL_LIMIT} tools on one agent and the model picks the wrong one more often. tool_filter on toolsets, or split by domain.`,
    check: (m, ctx) =>
      els(m, K.llmAgent)
        .map((a) => [a, toolCount(m, ctx, a.id)] as const)
        .filter(([, n]) => n > TOOL_LIMIT)
        .map(([a, n]) =>
          finding("adk.tool-overload", "warn", [a.id], `${a.id} offers its model ${n} tools`, `tool_filter on its toolsets, or specialist sub-agents with ${TOOL_LIMIT} tools or fewer each`),
        ),
  },
  {
    id: "adk.graph-shape",
    doc:
      "A Workflow's routes must be ones a node emits, emitted routes need an edge, and an agent in chat mode can only come " +
      "directly after START: later nodes run single_turn.",
    check: (m, ctx) =>
      els(m, K.workflow).flatMap((w) => {
        const nodes = graphNodes(m, w.id);
        const first = new Set(out(m, w.id, K.start).map((n) => n.id));
        return nodes.flatMap((n): Finding[] => {
          const routed = outEdges(m, n.id, K.edge).filter((e) => e.props.route !== undefined);
          const emits = n.kind === K.functionNode ? listOf(ctx.props(n).routes) : [];
          const hasDefault = outEdges(m, n.id, K.edge).some((e) => e.props.default === true);
          return [
            ...(emits.length
              ? routed
                  .filter((e) => !emits.includes(String(e.props.route)))
                  .map((e) => finding("adk.graph-shape", "error", [e.id, n.id], `${e.id} fires on route ${String(e.props.route)}, which ${n.id} never emits (${emits.join(", ")})`, `a route ${n.id} emits, or add it to its routes`))
              : []),
            ...(!hasDefault
              ? emits
                  .filter((r) => !routed.some((e) => String(e.props.route) === r))
                  .map((r) => finding("adk.graph-shape", "warn", [n.id], `${n.id} emits ${r} but no edge takes it: on ${r} the workflow stops there`, `an edge for ${r}, or a default edge`))
              : []),
            ...(n.kind === K.llmAgent && ctx.props(n).mode === "chat" && !first.has(n.id)
              ? [finding("adk.graph-shape", "error", [n.id, w.id], `${n.id} is in chat mode but runs after ${ids(inEdges(m, n.id, K.edge).map((e) => m.elements.get(e.from)!))}: only a node directly after START can chat`, `mode single_turn, or move it right after START`)]
              : []),
          ];
        });
      }),
  },
  {
    id: "adk.a2a-legacy",
    doc: "RemoteA2aAgent defaults to use_legacy=True; the newer A2A integration needs use_legacy=False.",
    check: (m, ctx) =>
      els(m, K.remote)
        .filter((r) => ctx.props(r)["use-legacy"] === true)
        .map((r) => finding("adk.a2a-legacy", "info", [r.id], `${r.id} uses the legacy A2A integration (use_legacy defaults to True)`, `use_legacy=False on new work, with an a2a-sdk 1.x server`)),
  },
];

