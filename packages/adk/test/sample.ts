import type { Op, Props } from "@cartograph/core";

/**
 * The sample design: Ohmstead's repair concierge (fictional), on Google's ADK 2.x. A Workflow
 * greets the customer, triages the claim by route (screen, battery, water damage), quotes it and
 * pays out. Some gaps are planted on purpose; the rules find them (see sample.test.ts).
 */
const g = (id: string, name: string): Op => ({ op: "group", id, name });
const put = (id: string, kind: string, name: string, group: string, props: Props = {}): Op => ({ op: "put", id, kind: `adk.${kind}`, name, group, props });
const link = (from: string, kind: string, to: string, props: Props = {}): Op => ({ op: "link", id: `${from}>adk.${kind}>${to}`, kind: `adk.${kind}`, from, to, props });

export const SAMPLE = "repair-concierge";

export const sample: Op[] = [
  g("runtime", "App and Runner"),
  g("flow", "claim_flow (Workflow)"),
  g("quotes", "Quotes"),
  g("tools", "Tools"),
  g("models", "Models"),
  g("partners", "Partners"),

  // The App, deployed on Agent Runtime, exposed over A2A, served by a Runner with its services.
  put("repair-concierge", "app", "repair_concierge", "runtime", {
    deploy: "agent-runtime",
    instances: 2,
    exposed: "a2a",
    "streaming-mode": "SSE",
    resumable: true,
    compaction: "sliding-window",
    critical: true,
  }),
  put("sessions", "session_service", "VertexAiSessionService", "runtime", { class: "VertexAiSessionService" }),
  put("memory-bank", "memory_service", "Memory Bank", "runtime", { class: "VertexAiMemoryBankService" }),
  // Planted: artifacts (damage photos) in memory, on a deployed app.
  put("photos-store", "artifact_service", "Damage photos", "runtime", { class: "InMemoryArtifactService" }),
  put("logging", "plugin", "LoggingPlugin", "runtime", { class: "LoggingPlugin" }),
  put("retry", "plugin", "ReflectAndRetryToolPlugin", "runtime", { class: "ReflectAndRetryToolPlugin", "max-retries": 2 }),
  put("evals", "eval_set", "concierge.evalset.json", "runtime", { file: "evals/concierge.evalset.json", criteria: "tool_trajectory_avg_score, response_match_score" }),

  // Models.
  put("flash", "llm", "Gemini Flash", "models", { class: "Gemini", model: "gemini-flash-latest", timeout: "30s", retries: 2 }),
  put("pro", "llm", "Gemini Pro", "models", { class: "Gemini", model: "gemini-pro-latest", timeout: "60s", retries: 1 }),
  put("claude", "llm", "Claude Sonnet", "models", { class: "Claude", model: "claude-sonnet-4-6", timeout: "60s", fallback: "route to Gemini Pro" }),

  // The Workflow: START -> concierge -> triage, then one branch per route, all ending at payout.
  put("claim-flow", "workflow", "claim_flow", "flow", { description: "Takes a repair claim from first message to payout", critical: true }),
  // Planted: google_search mixed with other tools.
  put("concierge", "llm_agent", "concierge", "flow", {
    description: "Greets the customer and writes down the claim",
    instruction: "Ask what happened to the device, find the order, write the claim down.",
    mode: "chat",
    "output-key": "claim",
    "output-schema": "Claim",
  }),
  put("triage", "function_node", "triage", "flow", { routes: "SCREEN, BATTERY, WATER", "writes-state": "category", impl: "Reads claim.symptom" }),
  put("photos", "request_input", "Damage photos", "flow", { message: "Please upload photos of the water damage", "response-schema": "DamagePhotos" }),
  put("water-assessor", "llm_agent", "water_assessor", "flow", {
    description: "Assesses water damage from the photos",
    instruction: "Assess {claim} from the photos; ask FixIt when the board is corroded.",
    "reads-state": "claim",
    "output-key": "quote",
  }),
  // Planted: the payout agent can send a voucher with nobody asking first, and has too many tools.
  put("payout", "llm_agent", "payout", "flow", {
    description: "Pays out the quote: refund, voucher or courier pickup",
    instruction: "Pay out {quote} for {claim}.",
    mode: "single_turn",
    "reads-state": "quote, claim",
  }),

  // Screen: two quotes at once, in a template workflow. Planted: both write state["quote"].
  put("gather", "parallel_agent", "gather_quotes", "quotes", { description: "Prices parts and labour at once" }),
  put("parts-quote", "llm_agent", "parts_quote", "quotes", { description: "Prices the parts", "output-key": "quote", "reads-state": "claim" }),
  put("labor-quote", "llm_agent", "labor_quote", "quotes", { description: "Prices the labour", "output-key": "quote", "reads-state": "claim" }),
  // Battery: a diagnostic loop that only stops when the model calls exit_loop. Planted: it reads a key nobody writes.
  put("battery-check", "loop_agent", "battery_check", "quotes", { description: "Runs diagnostics until the battery verdict is clear" }),
  put("diagnose", "llm_agent", "diagnose", "quotes", {
    description: "Runs one diagnostic and reads the result",
    instruction: "Diagnose the {device_model} battery for {claim}.",
    "reads-state": "claim, device_model",
    "output-key": "quote",
  }),

  // Tools.
  put("load-memory", "built_in_tool", "load_memory", "tools", { tool: "load_memory" }),
  put("web-search", "built_in_tool", "google_search", "tools", { tool: "google_search" }),
  put("lookup-order", "function_tool", "lookup_order", "tools", { effect: "read", timeout: "2s", impl: "GET /orders/{id}" }),
  put("parts-catalog", "openapi_toolset", "Parts catalog API", "tools", { spec: "parts-catalog.json", "tool-count": 6, effect: "read" }),
  put("labor-rates", "function_tool", "labor_rates", "tools", { effect: "read", timeout: "1s" }),
  put("run-diagnostic", "function_tool", "run_diagnostic", "tools", { effect: "read", timeout: "20s", impl: "POST /devices/{id}/diagnostics" }),
  put("exit-loop", "function_tool", "exit_loop", "tools", { effect: "read", escalates: true }),
  put("issue-refund", "function_tool", "issue_refund", "tools", { effect: "irreversible", "require-confirmation": true, timeout: "5s", impl: "POST /refunds", critical: true }),
  put("send-voucher", "function_tool", "send_voucher", "tools", { effect: "irreversible", timeout: "5s", impl: "POST /vouchers" }),
  put("courier", "mcp_toolset", "Courier MCP", "tools", {
    connection: "StreamableHTTPConnectionParams",
    url: "https://courier.ohmstead.example/mcp",
    "tool-count": 24,
    effect: "write",
    timeout: "10s",
  }),
  put("courier-oauth", "auth_credential", "Courier OAuth client", "tools", { "auth-type": "OAUTH2" }),

  // Partners. Planted: no description, so the assessor cannot tell when to transfer to it.
  put("fixit", "remote_a2a_agent", "FixIt repairs (A2A)", "partners", { "agent-card": "https://agents.fixit-repairs.example/.well-known/agent-card.json", owner: "partner", timeout: "30s" }),

  // Wiring: the App and Runner.
  link("repair-concierge", "root_agent", "claim-flow"),
  // Every turn reads and appends the session: the reliability lens's facet says how that call fails.
  link("repair-concierge", "service", "sessions", { "reliability:timeout": "5s", "reliability:retries": 3, "reliability:backoff": "exponential" }),
  link("repair-concierge", "service", "memory-bank"),
  link("repair-concierge", "service", "photos-store"),
  link("repair-concierge", "plugins", "logging", { order: 1 }),
  link("repair-concierge", "plugins", "retry", { order: 2 }),
  link("evals", "evaluates", "repair-concierge"),

  // The graph.
  link("claim-flow", "start", "concierge"),
  link("concierge", "edge", "triage"),
  link("triage", "edge", "gather", { route: "SCREEN" }),
  link("triage", "edge", "battery-check", { route: "BATTERY" }),
  link("triage", "edge", "photos", { route: "WATER" }),
  link("photos", "edge", "water-assessor"),
  link("gather", "edge", "payout"),
  link("battery-check", "edge", "payout"),
  link("water-assessor", "edge", "payout"),

  // Agents: models, tools, sub_agents.
  link("concierge", "model", "flash"),
  link("concierge", "tools", "load-memory"),
  link("concierge", "tools", "lookup-order"),
  link("concierge", "tools", "web-search"),
  link("water-assessor", "model", "pro"),
  link("water-assessor", "sub_agents", "fixit"),
  link("payout", "model", "claude"),
  link("payout", "tools", "issue-refund"),
  link("payout", "tools", "send-voucher"),
  link("payout", "tools", "courier"),
  link("courier", "auth_config", "courier-oauth"),
  link("gather", "sub_agents", "parts-quote", { order: 1 }),
  link("gather", "sub_agents", "labor-quote", { order: 2 }),
  link("parts-quote", "model", "flash"),
  link("parts-quote", "tools", "parts-catalog"),
  link("labor-quote", "model", "flash"),
  link("labor-quote", "tools", "labor-rates"),
  link("battery-check", "sub_agents", "diagnose"),
  link("diagnose", "model", "flash"),
  link("diagnose", "tools", "run-diagnostic"),
  link("diagnose", "tools", "exit-loop"),
];
