# @cartograph/addon-adk

Google's Agent Development Kit (ADK 2.x) for Cartograph, in ADK's own words: App and Runner, LlmAgent, Workflow graphs with FunctionNode, RequestInput and routes, the template workflows, RemoteA2aAgent, FunctionTool, AgentTool, built-in tools, McpToolset and OpenAPIToolset, plugins, and the session, memory and artifact services. Sixteen rules, an overlay for routes and state, `adk_python` (an agent.py skeleton from the design) and a reliability lens adapter.

An add-on for [Cartograph](https://github.com/zakariahere/cartograph). Install it next to the server and name it in your workspace's `cartograph.json`:

```json
{ "addons": { "adk": {} } }
```

See [the design notes](https://github.com/zakariahere/cartograph-addons/blob/main/docs/adk.md) for the kinds, the rules and a sample.
