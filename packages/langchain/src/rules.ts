import type { Element, Finding, Model, Rule, RuleCtx, Severity } from "@cartograph/core";
import {
  all,
  backendOf,
  channelsOf,
  covers,
  deploymentsOf,
  effectOf,
  els,
  endlessCycles,
  graphNodes,
  has,
  into,
  isDeployed,
  lists,
  middlewareOf,
  mounts,
  onServer,
  out,
  outEdges,
  pathCovers,
  subtree,
  targetOf,
  toolCount,
  topsOf,
  writes,
} from "./graph.ts";
import { EXECUTES, K, MODEL_DRIVEN, NODES, OPEN_BY_DEFAULT, RECURSION_LIMIT, SUBAGENTS, TOOL_PICKERS, listOf } from "./kinds.ts";

const crit = (ctx: RuleCtx, ...xs: Element[]) => xs.some((x) => ctx.props(x).critical === true);
const ids = (xs: readonly Element[]) => xs.map((x) => x.id).join(", ");
const finding = (rule: string, severity: Severity, subjects: string[], message: string, fix?: string): Finding => ({
  severity,
  rule: `langchain.${rule}`,
  subjects,
  message,
  ...(fix ? { fix } : {}),
});

/** Above this many tools, models pick the wrong one more often. */
export const TOOL_LIMIT = 20;

/** Why an element pauses a run for a person, if it does. Every reason needs a checkpointer to resume from. */
const pauses = (ctx: RuleCtx, x: Element): string | undefined => {
  const p = ctx.props(x);
  if (x.kind === K.node && p.interrupt) return "calls interrupt()";
  if (x.kind === K.tool && p.interrupt === true) return "calls interrupt()";
  if (listOf(p["interrupt-on"]).length) return x.kind === K.middleware ? `(${String(p.class)}) pauses on ${String(p["interrupt-on"])}` : `has interrupt_on for ${String(p["interrupt-on"])}`;
  if (x.kind === K.permission && p.mode === "interrupt") return `asks before touching ${String(p.paths)}`;
  if (x.kind === K.middleware && p["thread-limit"] !== undefined) return `counts calls per thread (thread_limit=${String(p["thread-limit"])})`;
  return undefined;
};

/** An element, or the agent it configures: middleware and permissions run in the graph of their agent. */
const homes = (m: Model, x: Element): Element[] => [...into(m, x.id, K.usesMiddleware), ...into(m, x.id, K.permissions)];
const topsAround = (m: Model, x: Element): Element[] => {
  const from = has([K.middleware, K.permission], x.kind) ? homes(m, x) : [x];
  return [...new Map(from.flatMap((h) => topsOf(m, h.id)).map((t) => [t.id, t])).values()];
};
const checkpointersOf = (m: Model, id: string) => out(m, id, K.persistence).filter((p) => p.kind === K.checkpointer);

/** Whether something stands between an agent's model and this tool: a person, or a check that can refuse. */
const isGated = (m: Model, ctx: RuleCtx, agent: Element, tool: Element): boolean => {
  if (ctx.props(tool).interrupt === true || lists(ctx.props(agent)["interrupt-on"], tool)) return true;
  if (
    middlewareOf(m, agent.id).some((mw) => {
      const p = ctx.props(mw);
      if (p.class === "HumanInTheLoopMiddleware") return lists(p["interrupt-on"], tool);
      return (p.class === "AutoModeMiddleware" || p["guards-tools"] === true) && covers(ctx, mw, tool);
    })
  )
    return true;
  // A subagent takes its parent's interrupt_on unless it sets its own. Middleware does not pass down.
  return agent.kind === K.subagent && !ctx.props(agent)["interrupt-on"] && into(m, agent.id, K.subagents).some((p) => lists(ctx.props(p)["interrupt-on"], tool));
};

export const rules: Rule[] = [
  {
    id: "langchain.shape",
    doc: "Each piece has what its constructor requires: a deployment a graph, a CompiledSubAgent a runnable, a CompositeBackend a default, a StoreBackend a namespace, a fallback a model.",
    check: (m, ctx) => [
      ...els(m, K.deployment)
        .filter((d) => out(m, d.id, K.graphs).length === 0)
        .map((d) => finding("shape", "error", [d.id], `${d.id} serves no graph`, `graphs -> each graph its langgraph.json lists`)),
      ...els(m, K.compiledSubagent)
        .filter((s) => out(m, s.id, K.runnable).length !== 1)
        .map((s) => finding("shape", "error", [s.id], `${s.id} has ${out(m, s.id, K.runnable).length} runnables: a CompiledSubAgent takes one`, `runnable -> the graph it runs`)),
      ...els(m, K.backend)
        .filter((b) => ctx.props(b).class === "CompositeBackend" && outEdges(m, b.id, K.routes).filter((e) => e.props.default === true).length !== 1)
        .map((b) => finding("shape", "error", [b.id], `${b.id} is a CompositeBackend without one default backend: paths no prefix takes have nowhere to go`, `one routes edge with default=true, usually to a StateBackend`)),
      ...els(m, K.backend)
        .filter((b) => ctx.props(b).class === "StoreBackend" && !ctx.props(b).namespace)
        .map((b) => finding("shape", "error", [b.id], `${b.id} is a StoreBackend without a namespace, which it requires: nobody has decided who shares its files`, `namespace=user for private files, assistant or org for shared ones`)),
      ...els(m, K.middleware)
        .filter((x) => ctx.props(x).class === "ModelFallbackMiddleware" && out(m, x.id, K.model).length === 0)
        .map((x) => finding("shape", "error", [x.id], `${x.id} falls back to no model`, `model -> each model to try, in order`)),
      ...els(m, K.dataset)
        .filter((d) => out(m, d.id, K.experiment).length > 0 && out(m, d.id, K.evaluators).length === 0)
        .map((d) => finding("shape", "warn", [d.id], `experiments on ${d.id} have no evaluator: they run the graph and score nothing`, `evaluators -> what says a run is good`)),
    ],
  },
  {
    id: "langchain.no-model",
    doc: "create_agent needs a model. create_deep_agent still has a default one, deprecated and gone in 1.0. A subagent takes its parent's.",
    check: (m, ctx) => [
      ...els(m, K.agent, K.deepAgent)
        .filter((a) => out(m, a.id, K.model).length === 0)
        .map((a) =>
          a.kind === K.agent
            ? finding("no-model", "error", [a.id], `${a.id} has no model: create_agent requires one`, `model -> its chat model`)
            : finding("no-model", "warn", [a.id], `${a.id} has no model: create_deep_agent picks its own default, which is deprecated and goes away in 1.0`, `model -> its chat model`),
        ),
      ...els(m, K.evaluator)
        .filter((e) => ctx.props(e).type === "llm-as-judge" && out(m, e.id, K.model).length === 0)
        .map((e) => finding("no-model", "warn", [e.id], `${e.id} judges with an unnamed model: its scores cannot be compared from one month to the next`, `model -> the judge`)),
    ],
  },
  {
    id: "langchain.graph-shape",
    doc: "A StateGraph needs an edge from START to compile. A node nothing reaches compiles and never runs. A cycle needs a way to END.",
    check: (m) => {
      const graphs = els(m, K.stateGraph);
      const reached = new Set(graphs.flatMap((g) => graphNodes(m, g.id).map((n) => n.id)));
      return [
        ...graphs
          .filter((g) => out(m, g.id, K.start).length === 0)
          .map((g) => finding("graph-shape", "error", [g.id], `${g.id} has no edge from START: compile() raises ValueError`, `start -> its first node`)),
        ...els(m, K.node)
          .filter((n) => !reached.has(n.id))
          .map((n) => finding("graph-shape", "warn", [n.id], `no path from START reaches ${n.id}: the graph compiles without a word and never runs it`, `an edge, a conditional edge or a Command(goto) that leads to ${n.id}`)),
        ...graphs.flatMap((g) =>
          endlessCycles(m, g.id).map((loop) =>
            finding(
              "graph-shape",
              "error",
              [loop[0]!.id, ...loop.slice(1).map((n) => n.id), g.id],
              `${ids(loop)} ${loop.length > 1 ? "go round in a cycle" : "loops on itself"} with no way out: ${g.id} runs until GraphRecursionError`,
              `a conditional edge out of the cycle, or a route to END`,
            ),
          ),
        ),
      ];
    },
  },
  {
    id: "langchain.mixed-edges",
    doc: "Edges add up, they do not replace each other: add_edge next to conditional edges, or a Command(goto) next to either, runs both.",
    check: (m) =>
      els(m, ...NODES).flatMap((n) => {
        const to = (...kinds: string[]) => outEdges(m, n.id, ...kinds).map((e) => e.to);
        const report = (always: string[], also: string[], how: string, fix: string) => [
          finding("mixed-edges", "warn", [n.id, ...always, ...also], `${n.id} ${how} ${also.join(", ")}, and its edges to ${always.join(", ")} fire all the same: both run`, fix),
        ];
        const goto = to(K.goto);
        const edges = to(K.edge, K.conditional, K.send);
        if (goto.length && edges.length) return report(edges, goto, n.kind === K.node ? "goes with Command(goto) to" : "can hand off to", `choose the next step in one place: only Command(goto), or only edges`);
        const plain = to(K.edge);
        const chosen = to(K.conditional, K.send);
        return plain.length && chosen.length ? report(plain, chosen, "picks among", `make ${plain.join(", ")} one of the routes, or drop the plain edge`) : [];
      }),
  },
  {
    id: "langchain.undeclared-channel",
    doc: "A node that returns a key the State does not declare loses it: LangGraph drops it and raises nothing.",
    check: (m, ctx) =>
      els(m, K.stateGraph).flatMap((g) => {
        const declared = channelsOf(ctx, g);
        if (declared.size === 0) return [];
        return graphNodes(m, g.id).flatMap((n) =>
          writes(ctx, n)
            .filter((c) => !declared.has(c))
            .map((c) =>
              finding(
                "undeclared-channel",
                "error",
                [n.id, g.id],
                `${n.id} writes ${c}, which ${g.id}'s State does not declare: LangGraph drops the value and raises nothing`,
                c === "messages" ? `messages:add_messages in ${g.id}'s state (or start from MessagesState)` : `${c} in ${g.id}'s state`,
              ),
            ),
        );
      }),
  },
  {
    id: "langchain.parallel-writes",
    doc: "Nodes that run in the same super-step cannot write one channel unless it has a reducer: InvalidUpdateError.",
    check: (m, ctx) =>
      els(m, K.stateGraph).flatMap((g) => {
        const declared = channelsOf(ctx, g);
        const bare = (n: Element) => writes(ctx, n).filter((c) => declared.has(c) && declared.get(c) === undefined);
        const nodes = graphNodes(m, g.id);
        const plain = (es: { to: string; props: Element["props"] }[]) => es.filter((e) => e.props.route === undefined).map((e) => m.elements.get(e.to)!);
        const forks: [Element, Element[]][] = [[g, plain(outEdges(m, g.id, K.start))], ...nodes.map((n): [Element, Element[]] => [n, plain(outEdges(m, n.id, K.edge))])];
        const fix = (c: string) => `a reducer on ${c} (Annotated[list, operator.add]), or one channel per branch`;
        return [
          ...forks.flatMap(([from, branches]) => {
            const by = new Map<string, Element[]>();
            for (const b of branches) for (const c of bare(b)) by.set(c, [...(by.get(c) ?? []), b]);
            return [...by]
              .filter(([, bs]) => bs.length > 1)
              .map(([c, bs]) =>
                finding("parallel-writes", "error", [from.id, ...bs.map((b) => b.id), ...(from.id === g.id ? [] : [g.id])], `${ids(bs)} run at once after ${from.id === g.id ? "START" : from.id} and all write ${c}, which has no reducer: InvalidUpdateError`, fix(c)),
              );
          }),
          ...nodes.flatMap((n) =>
            out(m, n.id, K.send).flatMap((w) =>
              bare(w).map((c) => finding("parallel-writes", "error", [w.id, n.id, g.id], `${n.id} sends work to several ${w.id} at once and each writes ${c}, which has no reducer: InvalidUpdateError as soon as there are two`, fix(c))),
            ),
          ),
        ];
      }),
  },
  {
    id: "langchain.sync-timeout",
    doc: "A node timeout only works on async nodes: on a sync one, compile() raises ValueError.",
    check: (m, ctx) =>
      els(m, K.node)
        .filter((n) => ctx.props(n).timeout !== undefined && ctx.props(n).async !== true)
        .map((n) => finding("sync-timeout", "error", [n.id], `${n.id} has a timeout but is a sync node: LangGraph refuses it when the graph compiles`, `async def, with blocking calls in asyncio.to_thread`)),
  },
  {
    id: "langchain.rerun-side-effect",
    doc: "A retry and a resumed interrupt() both run the node again from its first line. What it already did, it does twice.",
    check: (m, ctx) =>
      els(m, K.node).flatMap((n): Finding[] => {
        const p = ctx.props(n);
        const effect = effectOf(m, ctx, n);
        if (effect === "read" || p.idempotent === true) return [];
        const does = effect === "irreversible" ? "something that cannot be undone" : "a write";
        return [
          ...(Number(p["max-attempts"] ?? 1) > 1
            ? [
                finding(
                  "rerun-side-effect",
                  effect === "irreversible" ? "error" : "warn",
                  [n.id],
                  `${n.id} does ${does} and its RetryPolicy runs the whole node up to ${String(p["max-attempts"])} times: a failure after the effect does it again`,
                  `an idempotency key (then idempotent=true), or put the effect in a node of its own without retries`,
                ),
              ]
            : []),
          ...(p.interrupt
            ? [
                finding(
                  "rerun-side-effect",
                  effect === "irreversible" ? "warn" : "info",
                  [n.id],
                  `${n.id} asks a person and does ${does} in one node: on resume it starts again from its first line, so anything before interrupt() happens twice`,
                  `ask in one node, act in the next`,
                ),
              ]
            : []),
        ];
      }),
  },
  {
    id: "langchain.needs-checkpointer",
    doc: "Interrupts, interrupt_on and thread limits all read the thread's saved state. Without a checkpointer the run stops for a person and can never resume.",
    check: (m, ctx) =>
      all(m).flatMap((x) => {
        const why = pauses(ctx, x);
        if (!why) return [];
        return topsAround(m, x)
          .filter((t) => checkpointersOf(m, t.id).length === 0)
          .filter((t) => {
            const ds = deploymentsOf(m, t.id);
            return ds.length === 0 || ds.some((d) => !onServer(ctx, d) && checkpointersOf(m, d.id).length === 0);
          })
          .map((t) => finding("needs-checkpointer", "error", x.id === t.id ? [x.id] : [x.id, t.id], `${x.id} ${why}, but ${t.id} has no checkpointer: there is no saved thread to come back to`, `persistence -> a checkpointer on ${t.id}, or serve it from an Agent Server, which brings one`));
      }),
  },
  {
    id: "langchain.server-persistence",
    doc: "An Agent Server injects its own checkpointer and store. The docs say not to configure them in graph code.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => onServer(ctx, d))
        .flatMap((d) =>
          out(m, d.id, K.graphs).flatMap((g) =>
            out(m, g.id, K.persistence).map((p) =>
              finding("server-persistence", "warn", [g.id, p.id, d.id], `${g.id} compiles with its own ${p.kind === K.checkpointer ? "checkpointer" : "store"} (${p.id}), but ${d.id} is an Agent Server and injects one`, `drop it from the graph; to choose another, link it from ${d.id} (langgraph.json)`),
            ),
          ),
        ),
  },
  {
    id: "langchain.ephemeral-persistence",
    doc: "InMemorySaver and InMemoryStore live in one process, and SQLite on one disk: a restart, or a second instance, loses every thread.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => isDeployed(ctx, d))
        .flatMap((d) =>
          [d, ...(onServer(ctx, d) ? [] : out(m, d.id, K.graphs))].flatMap((holder) =>
            out(m, holder.id, K.persistence).flatMap((p): Finding[] => {
              const cls = String(ctx.props(p).class);
              const many = Number(ctx.props(d).instances ?? 1) > 1;
              const memory = cls.startsWith("InMemory");
              if (!memory && !(cls === "SqliteSaver" && many)) return [];
              const what = p.kind === K.checkpointer ? "every conversation and every run waiting for a person" : "everything agents remember across threads";
              return [
                finding(
                  "ephemeral-persistence",
                  many || crit(ctx, d, holder) ? "error" : "warn",
                  [p.id, d.id],
                  many ? `${d.id} runs ${String(ctx.props(d).instances)} instances on ${cls}: each has its own ${memory ? "memory" : "file"}, and the next turn may land on one that never saw the thread` : `${d.id} keeps ${what} in ${cls}: a restart forgets it`,
                  p.kind === K.checkpointer ? `PostgresSaver, or an Agent Server` : `PostgresStore, or an Agent Server`,
                ),
              ];
            }),
          ),
        ),
  },
  {
    id: "langchain.ungated-irreversible",
    doc: "A model that can call an irreversible tool needs something in between: interrupt_on, HumanInTheLoopMiddleware, interrupt() in the tool, or middleware that can refuse.",
    check: (m, ctx) =>
      els(m, ...MODEL_DRIVEN).flatMap((a) =>
        out(m, a.id, K.tools)
          .filter((t) => ctx.props(t).effect === "irreversible" && !isGated(m, ctx, a, t))
          .map((t) =>
            finding(
              "ungated-irreversible",
              crit(ctx, a, t) ? "error" : "warn",
              [t.id, a.id],
              `${a.id} can call ${t.id}, which cannot be undone, and nothing asks first: the model alone decides`,
              a.kind === K.agent ? `HumanInTheLoopMiddleware with interrupt_on for ${t.id}` : `interrupt_on for ${t.id}`,
            ),
          ),
      ),
  },
  {
    id: "langchain.host-access",
    doc: "LocalShellBackend, FilesystemBackend and a ShellToolMiddleware on HostExecutionPolicy let the model act on the machine it runs on. Fine on a laptop, not on a server.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => isDeployed(ctx, d))
        .flatMap((d) => {
          const agents = [...new Map(out(m, d.id, K.graphs).flatMap((g) => subtree(m, g.id)).map((x) => [x.id, x])).values()];
          return agents.flatMap((a): Finding[] => [
            ...mounts(m, out(m, a.id, K.usesBackend)[0]).flatMap(({ backend: b }): Finding[] => {
              const cls = ctx.props(b).class;
              if (cls === "LocalShellBackend")
                return [finding("host-access", "error", [b.id, a.id, d.id], `${a.id} runs shell commands on ${d.id}'s own host through ${b.id} (LocalShellBackend): one injected prompt owns the server`, `a sandbox backend, e.g. LangSmithSandbox`)];
              if (cls === "FilesystemBackend")
                return [
                  ctx.props(b)["virtual-mode"] === false
                    ? finding("host-access", "error", [b.id, a.id, d.id], `${a.id} can read and write any file of ${d.id}'s host: ${b.id} is a FilesystemBackend with virtual_mode=False`, `StateBackend, StoreBackend or a sandbox`)
                    : finding("host-access", "warn", [b.id, a.id, d.id], `${a.id} works on ${d.id}'s own disk through ${b.id} (FilesystemBackend): every user shares it, and it is not made for servers`, `StateBackend for scratch files, StoreBackend for files that stay`),
                ];
              return [];
            }),
            ...middlewareOf(m, a.id, "ShellToolMiddleware")
              .filter((s) => ctx.props(s)["execution-policy"] === "HostExecutionPolicy")
              .map((s) => finding("host-access", "error", [s.id, a.id, d.id], `${a.id} has a shell on ${d.id}'s own host: ${s.id} uses HostExecutionPolicy, the default`, `DockerExecutionPolicy or CodexSandboxExecutionPolicy`)),
          ]);
        }),
  },
  {
    id: "langchain.shell-interrupt",
    doc: "ShellToolMiddleware's persistent session does not work with interrupts yet: a pause for a person loses the shell.",
    check: (m, ctx) =>
      els(m, ...MODEL_DRIVEN).flatMap((a) => {
        const shell = middlewareOf(m, a.id, "ShellToolMiddleware")[0];
        const asks = [a, ...middlewareOf(m, a.id), ...out(m, a.id, K.tools)].find((x) => listOf(ctx.props(x)["interrupt-on"]).length > 0 || (x.kind === K.tool && ctx.props(x).interrupt === true));
        return shell && asks
          ? [finding("shell-interrupt", "warn", [shell.id, a.id, ...(asks.id === a.id ? [] : [asks.id])], `${a.id} has a persistent shell and pauses for a person: ShellToolMiddleware does not support interrupts yet, so its session does not survive the pause`, `a deep agent on a sandbox backend, or move the shell to an agent that never pauses`)]
          : [];
      }),
  },
  {
    id: "langchain.shared-memory",
    doc: "Files many users share and the agent can write are a way in: one user's prompt plants text every other user's agent reads.",
    check: (m, ctx) =>
      els(m, K.deepAgent).flatMap((a) => {
        const many = deploymentsOf(m, a.id).filter((d) => ctx.props(d).users === "many");
        if (many.length === 0) return [];
        const locked = out(m, a.id, K.permissions).filter((p) => ctx.props(p).mode !== "allow" && String(ctx.props(p).operations).includes("write"));
        return mounts(m, backendOf(m, a))
          .filter(({ backend: b }) => ctx.props(b).class === "StoreBackend" && has(["assistant", "org", "global"], String(ctx.props(b).namespace)))
          .filter(({ prefix }) => !locked.some((p) => listOf(ctx.props(p).paths).some((g) => pathCovers(g, `${prefix}**`))))
          .map(({ prefix, backend: b }) =>
            finding(
              "shared-memory",
              "warn",
              [b.id, a.id, many[0]!.id],
              `every user of ${many[0]!.id} shares the files under ${prefix} (namespace ${String(ctx.props(b).namespace)}) and ${a.id} can write them: what one user makes it note down, everyone's agent reads as fact`,
              `namespace=user, or a permission that denies writes on ${prefix}**`,
            ),
          );
      }),
  },
  {
    id: "langchain.permissions",
    doc: "FilesystemPermission: the first match wins, a subagent's list replaces its parent's, and none of it works on a backend that can execute commands.",
    check: (m, ctx) =>
      els(m, K.deepAgent, K.subagent).flatMap((a): Finding[] => {
        const own = out(m, a.id, K.permissions);
        if (own.length === 0) return [];
        const p = (x: Element) => ctx.props(x);
        const pathsOf = (x: Element) => listOf(p(x).paths);
        const ops = (x: Element) => listOf(p(x).operations);
        const shadowed = own.flatMap((late, i) => {
          const early = own.slice(0, i).find((e) => p(e).mode !== p(late).mode && ops(late).every((o) => ops(e).includes(o)) && pathsOf(late).every((n) => pathsOf(e).some((w) => pathCovers(w, n))));
          return early ? [finding("permissions", p(late).mode === "allow" ? "warn" : "error", [late.id, early.id, a.id], `${late.id} (${String(p(late).mode)}) never applies: ${early.id} (${String(p(early).mode)} ${String(p(early).paths)}) comes first on ${a.id} and the first match wins`, `put ${late.id} before ${early.id}`)] : [];
        });
        const at = mounts(m, backendOf(m, a));
        const root = at.find((x) => x.prefix === "/")?.backend;
        const routed = at.filter((x) => x.prefix !== "/").map((x) => x.prefix);
        const loose = root && EXECUTES.includes(String(p(root).class)) ? own.filter((x) => pathsOf(x).some((g) => !routed.some((r) => g.startsWith(r)))) : [];
        const denied = a.kind === K.subagent ? into(m, a.id, K.subagents).flatMap((parent) => out(m, parent.id, K.permissions).filter((x) => p(x).mode === "deny")) : [];
        const lost = denied.filter((d) => !own.some((o) => p(o).mode === "deny" && pathsOf(d).every((n) => pathsOf(o).some((w) => pathCovers(w, n)))));
        return [
          ...shadowed,
          ...(loose.length ? [finding("permissions", "error", [a.id, root!.id, ...loose.map((x) => x.id)], `${a.id} sets permissions on ${root!.id} (${String(p(root!).class)}), which can execute commands: Deep Agents raises NotImplementedError, since a shell would walk around them`, `keep only paths under a CompositeBackend route, or let the sandbox itself enforce them`)] : []),
          ...(lost.length ? [finding("permissions", "warn", [a.id, ...lost.map((x) => x.id)], `${a.id} has permissions of its own, which replace its parent's: ${ids(lost)} no longer applies to it`, `repeat ${ids(lost)} on ${a.id}`)] : []),
        ];
      }),
  },
  {
    id: "langchain.subagent-spec",
    doc: "A subagent needs a description (the main agent delegates on it alone), and a fork takes its parent's skills, not its own.",
    check: (m, ctx) =>
      els(m, ...SUBAGENTS).flatMap((s): Finding[] => [
        ...(!ctx.props(s).description ? [finding("subagent-spec", "error", [s.id], `${s.id} has no description: Deep Agents requires one, and it is all the main agent reads to decide when to delegate`, `description: what it is good at, and what to hand it`)] : []),
        ...(ctx.props(s).mode === "fork" && ctx.props(s).skills ? [finding("subagent-spec", "error", [s.id], `${s.id} is a fork with skills of its own: Deep Agents raises ValueError, a fork inherits its parent's`, `drop its skills, or mode=isolated`)] : []),
      ]),
  },
  {
    id: "langchain.async-subagent",
    doc: "An AsyncSubAgent runs on an Agent Protocol server: another graph of the same langgraph.json when it has no url.",
    check: (m, ctx) =>
      els(m, K.asyncSubagent)
        .filter((s) => !ctx.props(s).url)
        .flatMap((s) => {
          const graph = out(m, s.id, K.runnable)[0];
          if (!graph) return [finding("async-subagent", "error", [s.id], `${s.id} has neither a url nor a graph: there is nothing to start`, `runnable -> a graph of the same deployment, or url`)];
          return into(m, s.id, K.subagents)
            .flatMap((a) => deploymentsOf(m, a.id))
            .flatMap((d): Finding[] => {
              if (!onServer(ctx, d)) return [finding("async-subagent", "error", [s.id, d.id], `${s.id} is co-deployed (no url), but ${d.id} (${targetOf(ctx, d)}) is not an Agent Server: nothing serves its graph`, `an Agent Server target, or a url`)];
              return out(m, d.id, K.graphs).some((g) => g.id === graph.id) ? [] : [finding("async-subagent", "error", [s.id, graph.id, d.id], `${s.id} starts ${graph.id}, which ${d.id}'s langgraph.json does not list: the run is not found`, `graphs -> ${graph.id} on ${d.id}`)];
            });
        }),
  },
  {
    id: "langchain.uncapped-loop",
    doc: `An agent loops until its model stops calling tools, or ${RECURSION_LIMIT} steps. In production, cap the model calls.`,
    check: (m, ctx) =>
      els(m, K.agent, K.deepAgent).flatMap((a) => {
        const live = deploymentsOf(m, a.id).filter((d) => isDeployed(ctx, d));
        if (live.length === 0 || ctx.props(a)["recursion-limit"] !== undefined) return [];
        if (middlewareOf(m, a.id, "ModelCallLimitMiddleware").some((x) => ctx.props(x)["run-limit"] !== undefined || ctx.props(x)["thread-limit"] !== undefined)) return [];
        return [finding("uncapped-loop", "warn", [a.id, live[0]!.id], `${a.id} may take ${RECURSION_LIMIT} steps before LangGraph stops it: a confused model burns tokens all that time`, `ModelCallLimitMiddleware(run_limit=...), or a lower recursion_limit`)];
      }),
  },
  {
    id: "langchain.tool-error",
    doc: "An exception a tool does not catch ends the whole run. ToolErrorMiddleware or ToolRetryMiddleware hands it to the model instead.",
    check: (m, ctx) =>
      els(m, ...MODEL_DRIVEN).flatMap((a) => {
        const nets = middlewareOf(m, a.id, "ToolErrorMiddleware", "ToolRetryMiddleware").filter((x) => ctx.props(x).class === "ToolErrorMiddleware" || ctx.props(x)["on-failure"] === "continue");
        const bare = out(m, a.id, K.tools).filter((t) => t.kind === K.tool && ctx.props(t)["handles-errors"] !== true && out(m, t.id, K.runnable).length === 0 && !nets.some((x) => covers(ctx, x, t)));
        return bare.length ? [finding("tool-error", crit(ctx, a) ? "warn" : "info", [a.id, ...bare.map((t) => t.id)], `an exception in ${ids(bare)} ends ${a.id}'s run: the model never sees it, so it cannot try something else`, `ToolErrorMiddleware on ${a.id}, or ToolRetryMiddleware for the ones worth retrying`)] : [];
      }),
  },
  {
    id: "langchain.tool-overload",
    doc: `More than ${TOOL_LIMIT} tools on one agent and the model picks the wrong one more often. Keep fewer, search them, or split by subagent.`,
    check: (m, ctx) =>
      els(m, ...MODEL_DRIVEN)
        .map((a) => [a, toolCount(m, ctx, a.id)] as const)
        .filter(([a, n]) => n > TOOL_LIMIT && middlewareOf(m, a.id, ...TOOL_PICKERS).length === 0)
        .map(([a, n]) => finding("tool-overload", "warn", [a.id], `${a.id} offers its model ${n} tools`, `keep the MCP tools it needs, ToolSearchMiddleware or LLMToolSelectorMiddleware, or subagents with ${TOOL_LIMIT} or fewer each`)),
  },
  {
    id: "langchain.double-texting",
    doc: "multitask_strategy interrupt and rollback stop a run halfway. Rollback erases its history, not what its tools already did.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => onServer(ctx, d) && has(["interrupt", "rollback"], String(ctx.props(d)["multitask-strategy"])))
        .flatMap((d) => {
          const risky = [...new Map(out(m, d.id, K.graphs).flatMap((g) => subtree(m, g.id)).filter((x) => ctx.props(x).effect === "irreversible").map((x) => [x.id, x])).values()];
          const rollback = ctx.props(d)["multitask-strategy"] === "rollback";
          return risky.length
            ? [
                finding(
                  "double-texting",
                  "warn",
                  [d.id, ...risky.map((x) => x.id)],
                  rollback
                    ? `a second message rolls ${d.id}'s run back, but not ${ids(risky)}: the effect stays and the new run knows nothing of it`
                    : `a second message cuts ${d.id}'s run while ${ids(risky)} may be halfway: the new run cannot tell whether it happened`,
                  `multitask_strategy enqueue or reject`,
                ),
              ]
            : [];
        }),
  },
  {
    id: "langchain.open-server",
    doc: "A self-hosted or standalone Agent Server checks nobody until you add an @auth.authenticate handler.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => {
          const auth = ctx.props(d).auth;
          return isDeployed(ctx, d) && onServer(ctx, d) && (auth === "none" || (auth === undefined && OPEN_BY_DEFAULT.includes(targetOf(ctx, d))));
        })
        .map((d) => finding("open-server", crit(ctx, d) ? "error" : "warn", [d.id], `${d.id} (${targetOf(ctx, d)}) has no authentication: whoever reaches it reads every thread and starts runs`, `auth=custom: an @auth.authenticate handler, with @auth.on for who owns which thread`)),
  },
  {
    id: "langchain.evaluator-reference",
    doc: "Online runs have no reference output and no second experiment: evaluators that need one only work on a dataset.",
    check: (m, ctx) =>
      els(m, K.project).flatMap((p) =>
        out(m, p.id, K.evaluators)
          .filter((e) => ctx.props(e)["needs-reference"] === true || ctx.props(e).type === "pairwise")
          .map((e) =>
            finding(
              "evaluator-reference",
              "error",
              [e.id, p.id],
              ctx.props(e).type === "pairwise" ? `${e.id} compares two experiments, but ${p.id} only has live runs` : `${e.id} compares with a reference output, but live runs in ${p.id} have none`,
              `run it on a dataset, and score live runs with a reference-free judge`,
            ),
          ),
      ),
  },
  {
    id: "langchain.unobserved",
    doc: "A deployed agent needs traces to debug it and at least one evaluator, offline or online, to know whether it got worse.",
    check: (m, ctx) =>
      els(m, K.deployment)
        .filter((d) => isDeployed(ctx, d))
        .flatMap((d): Finding[] => {
          const projects = out(m, d.id, K.tracesTo);
          const online = projects.some((p) => out(m, p.id, K.evaluators).length > 0);
          const unscored = out(m, d.id, K.graphs).filter((g) => into(m, g.id, K.experiment).length === 0);
          return [
            ...(projects.length === 0 ? [finding("unobserved", "warn", [d.id], `${d.id} sends its traces nowhere: when an agent goes wrong there is nothing to look at`, `traces_to -> a LangSmith tracing project`)] : []),
            ...(!online && unscored.length > 0 ? [finding("unobserved", "info", [d.id, ...unscored.map((g) => g.id)], `nothing evaluates ${ids(unscored)}, offline or online: a new prompt or model may make it worse unseen`, `a dataset with an experiment, or an online evaluator on its tracing project`)] : []),
          ];
        }),
  },
  {
    id: "langchain.legacy-mcp",
    doc: "langchain-mcp-adapters (MultiServerMCPClient) is superseded by langchain.mcp's MCPAdapter, itself in beta.",
    check: (m, ctx) =>
      els(m, K.mcp)
        .filter((x) => ctx.props(x).class === "MultiServerMCPClient")
        .map((x) => finding("legacy-mcp", "info", [x.id], `${x.id} uses langchain-mcp-adapters, which langchain.mcp replaces`, `MCPAdapter from langchain.mcp (langchain[mcp], in beta)`)),
  },
];
