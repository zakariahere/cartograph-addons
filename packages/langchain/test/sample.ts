import type { Op, Props } from "@cartograph/core";

/**
 * The sample design: Lumen Freight's incident desk (fictional), on the whole LangChain stack. A
 * StateGraph takes an alert, fans out one investigator per service with Send, hands the findings to a
 * deep agent that looks for the cause with its subagents, asks a person, then rolls back. Some gaps are
 * planted on purpose; the rules find them (see sample.test.ts).
 */
const g = (id: string, name: string): Op => ({ op: "group", id, name });
const put = (id: string, kind: string, name: string, group: string, props: Props = {}): Op => ({ op: "put", id, kind: `langchain.${kind}`, name, group, props });
const link = (from: string, kind: string, to: string, props: Props = {}): Op => ({ op: "link", id: `${from}>langchain.${kind}>${to}`, kind: `langchain.${kind}`, from, to, props });

export const SAMPLE = "incident-desk";

export const sample: Op[] = [
  g("server", "Agent Server"),
  g("flow", "incident_flow (StateGraph)"),
  g("deep", "Deep agents"),
  g("files", "Files and permissions"),
  g("tools", "Tools"),
  g("models", "Models"),
  g("langsmith", "LangSmith"),

  // The Agent Server. Planted: no authentication, and a second message cuts a run that may be rolling back.
  put("incident-desk", "deployment", "incident-desk", "server", { target: "standalone", instances: 3, users: "many", "multitask-strategy": "interrupt", critical: true }),
  put("threads", "checkpointer", "Threads (PostgreSQL)", "server", { class: "agent-server" }),
  put("memory", "store", "Store (PostgreSQL)", "server", { class: "agent-server" }),

  // Models.
  put("haiku", "chat_model", "Claude Haiku", "models", { model: "anthropic:claude-haiku-4-5", timeout: "20s" }),
  put("sonnet", "chat_model", "Claude Sonnet", "models", { model: "anthropic:claude-sonnet-5", timeout: "60s", "max-retries": 3 }),
  put("gpt", "chat_model", "GPT", "models", { model: "openai:gpt-6.1-sol", timeout: "60s" }),

  // The graph. Planted: findings has no reducer, yet one investigator per service writes it at once.
  put("incident-flow", "state_graph", "incident_flow", "flow", { state: "messages:add_messages, alert, severity, plan, findings, decision", critical: true }),
  put("intake", "node", "intake", "flow", { writes: "alert, severity", impl: "Reads the alert and grades it" }),
  put("close-minor", "node", "close_minor", "flow", { writes: "messages", impl: "Answers and closes a minor alert" }),
  put("plan-probes", "node", "plan_probes", "flow", { writes: "plan", impl: "Lists the services to look at" }),
  put("investigate", "node", "investigate", "flow", { writes: "findings", async: true, timeout: "60s", "max-attempts": 3, impl: "Checks one service's metrics" }),
  put("approve", "node", "approve", "flow", { writes: "decision", interrupt: "Roll back to the last good release?" }),
  // Planted: the whole node is retried, and it rolls production back.
  put("remediate", "node", "remediate", "flow", { writes: "messages", "max-attempts": 3, impl: "Rolls the release back" }),
  // Planted: status_page is not a channel of the State, so this value vanishes.
  put("announce", "node", "announce", "flow", { writes: "messages, status_page", impl: "Tells everyone what happened" }),

  // The deep agent. Planted: no cap on its loop, and it can page people with nobody asking.
  put("detective", "deep_agent", "detective", "deep", {
    "system-prompt": "Find the cause of the incident from the findings. Keep notes in /memories/.",
    "interrupt-on": "restart-service",
    skills: "/skills/",
    memory: "/memories/AGENTS.md",
  }),
  put("log-diver", "subagent", "log-diver", "deep", { description: "Reads the logs of one service around a point in time", "system-prompt": "Quote the lines that matter." }),
  // Planted: its own permission replaces the detective's, so the runbooks are writable again.
  put("code-historian", "subagent", "code-historian", "deep", { description: "Says which commits could have caused a symptom", "system-prompt": "Name commits, not people." }),
  put("write-up", "async_subagent", "write-up", "deep", { description: "Writes the postmortem in the background" }),
  put("postmortem", "deep_agent", "postmortem", "deep", { "system-prompt": "Write a blameless postmortem.", "response-format": "Postmortem" }),
  put("fallback", "middleware", "ModelFallbackMiddleware", "deep", { class: "ModelFallbackMiddleware" }),
  // Planted, for the lens: it covers every tool, irreversible ones included.
  put("retry-tools", "middleware", "ToolRetryMiddleware", "deep", { class: "ToolRetryMiddleware", "max-retries": 2 }),
  put("cap", "middleware", "ModelCallLimitMiddleware", "deep", { class: "ModelCallLimitMiddleware", "run-limit": 40 }),

  // Files. Planted: team memory is one namespace for the whole company, and the agent writes it.
  put("workspace", "backend", "CompositeBackend", "files", { class: "CompositeBackend" }),
  put("scratch", "backend", "Scratch files", "files", { class: "StateBackend" }),
  put("team-memory", "backend", "Team memory", "files", { class: "StoreBackend", namespace: "org" }),
  put("runbooks", "backend", "Runbooks", "files", { class: "StoreBackend", namespace: "org" }),
  put("runbooks-locked", "permission", "Runbooks are read-only", "files", { operations: "write", paths: "/runbooks/**", mode: "deny" }),
  put("no-secrets", "permission", "No secrets", "files", { operations: "read", paths: "/scratch/secrets/**", mode: "deny" }),

  // Tools.
  put("metrics", "tool", "query_metrics", "tools", { effect: "read", timeout: "10s", impl: "GET /metrics/query" }),
  put("rollback", "tool", "rollback_release", "tools", { effect: "irreversible", timeout: "2m", impl: "POST /releases/{id}/rollback", critical: true }),
  put("restart-service", "tool", "restart_service", "tools", { effect: "irreversible", timeout: "30s", impl: "POST /services/{name}/restart" }),
  put("page-oncall", "tool", "page_oncall", "tools", { effect: "irreversible", timeout: "5s", impl: "POST /pages" }),
  put("search-incidents", "tool", "search_incidents", "tools", { effect: "read", timeout: "3s", impl: "Past incidents that look like this one" }),
  put("git-log", "tool", "git_log", "tools", { effect: "read", "handles-errors": true, timeout: "10s" }),
  put("publish-doc", "tool", "publish_doc", "tools", { effect: "write", idempotent: true, timeout: "10s", impl: "PUT /docs/{id}" }),
  // Planted: 31 tools, all of them in front of the log diver.
  put("logs-mcp", "mcp_adapter", "Logs MCP server", "tools", { target: "https://logs.lumen-freight.example/mcp", "tool-count": 31, effect: "read" }),
  put("incident-index", "vector_store", "Past incidents", "tools", { class: "PGVector", embeddings: "openai:text-embedding-3-large", k: 5 }),

  // LangSmith. Planted: root_cause_match needs a reference answer, which live runs do not have.
  put("prod-traces", "tracing_project", "incident-desk-prod", "langsmith", { masking: "anonymizer" }),
  put("past-incidents", "dataset", "past-incidents", "langsmith", { examples: 60 }),
  put("root-cause-match", "evaluator", "root_cause_match", "langsmith", { type: "llm-as-judge", "feedback-key": "root_cause", "needs-reference": true }),
  put("tone", "evaluator", "calm_tone", "langsmith", { type: "llm-as-judge", "feedback-key": "tone", "sampling-rate": 0.2 }),

  // Wiring: the server.
  link("incident-desk", "graphs", "incident-flow"),
  link("incident-desk", "graphs", "postmortem"),
  // Every super-step writes a checkpoint: the reliability lens's facet says how that call fails.
  link("incident-desk", "persistence", "threads", { "reliability:timeout": "5s", "reliability:retries": 3, "reliability:backoff": "exponential" }),
  link("incident-desk", "persistence", "memory"),
  link("incident-desk", "traces_to", "prod-traces"),
  link("prod-traces", "evaluators", "tone"),
  link("prod-traces", "evaluators", "root-cause-match"),
  link("past-incidents", "experiment", "incident-flow"),
  link("past-incidents", "evaluators", "root-cause-match"),
  link("root-cause-match", "model", "sonnet"),
  link("tone", "model", "haiku"),

  // The graph's edges.
  link("incident-flow", "start", "intake"),
  link("intake", "conditional_edge", "close-minor", { route: "minor" }),
  link("intake", "conditional_edge", "plan-probes", { route: "major" }),
  link("close-minor", "end", "incident-flow"),
  link("plan-probes", "send", "investigate"),
  link("investigate", "edge", "detective"),
  link("detective", "edge", "approve"),
  link("approve", "conditional_edge", "remediate", { route: "approved" }),
  link("approve", "conditional_edge", "detective", { route: "keep looking" }),
  link("remediate", "edge", "announce"),
  link("announce", "end", "incident-flow"),
  link("intake", "model", "haiku"),
  link("announce", "model", "haiku"),
  link("investigate", "tools", "metrics"),
  link("remediate", "tools", "rollback"),

  // The deep agents.
  link("detective", "model", "sonnet"),
  link("detective", "uses_middleware", "fallback", { order: 1 }),
  link("detective", "uses_middleware", "retry-tools", { order: 2 }),
  link("fallback", "model", "gpt"),
  link("detective", "tools", "search-incidents"),
  link("search-incidents", "retriever", "incident-index"),
  link("detective", "tools", "restart-service"),
  link("detective", "tools", "page-oncall"),
  link("detective", "subagents", "log-diver"),
  link("detective", "subagents", "code-historian"),
  link("detective", "subagents", "write-up"),
  link("write-up", "runnable", "postmortem"),
  link("log-diver", "model", "haiku"),
  link("log-diver", "tools", "logs-mcp"),
  link("code-historian", "tools", "git-log"),
  link("postmortem", "model", "sonnet"),
  link("postmortem", "tools", "publish-doc"),
  link("postmortem", "uses_middleware", "cap"),

  // Files.
  link("detective", "uses_backend", "workspace"),
  link("workspace", "routes", "scratch", { default: true }),
  link("workspace", "routes", "team-memory", { prefix: "/memories/" }),
  link("workspace", "routes", "runbooks", { prefix: "/runbooks/" }),
  link("detective", "permissions", "runbooks-locked", { order: 1 }),
  link("code-historian", "permissions", "no-secrets", { order: 1 }),
];
