# Cartograph add-ons

The domain add-ons for [Cartograph](https://github.com/zakariahere/cartograph), the design tool
whose boards are checked. Each one is an npm package that teaches Cartograph a vocabulary of kinds,
the rules that review a design written in it, a tool or two, and an adapter for the reliability
lens.

| Package | Id | Brings |
| --- | --- | --- |
| [`@cartograph/addon-kafka`](packages/kafka) | `kafka` | topics, partitions, producers and consumers, ordering, durability, dead letters; 7 rules; `kafka_check_ordering` |
| [`@cartograph/addon-mongo`](packages/mongo) | `mongo` | clusters and collections, embed vs reference, ESR indexes, shard keys; 8 rules; `mongo_plan` |
| [`@cartograph/addon-cqrs`](packages/cqrs) | `cqrs` | the event-storming kinds, bridges to channels and stores; 10 rules; `cqrs_trace` |
| [`@cartograph/addon-agents`](packages/agents) | `agents` | agents by pattern, models, tools, MCP servers, A2A, memory, evals, tracing; 18 rules; `agents_budget` |
| [`@cartograph/addon-adk`](packages/adk) | `adk` | Google ADK 2.x in its own words: App, LlmAgent, Workflow graphs, tools and toolsets, A2A, sessions, state, memory; 16 rules; `adk_python` |
| [`@cartograph/addon-langchain`](packages/langchain) | `langchain` | LangChain, LangGraph, Deep Agents and LangSmith in their own words: agents, StateGraphs, subagents, backends, middleware, persistence, Agent Server, evals; 26 rules; `langchain_python` |

None of them imports another. They meet only in a workspace's `cartograph.json`, which says which
add-ons a workspace uses and how they connect:

```json
{
  "addons": {
    "kafka": {},
    "mongo": {},
    "cqrs": { "channels": ["kafka.topic"], "stores": ["mongo.collection"] },
    "agents": {
      "effects": ["cqrs.command", "kafka.topic"],
      "reads": ["cqrs.query", "cqrs.projection"],
      "triggers": ["cqrs.event", "kafka.topic"]
    },
    "reliability": {}
  }
}
```

The server loads add-on `<id>` from the package `@cartograph/addon-<id>`. Give an entry a
`"package"` to load it from another name. How a package is shaped, and how to write your own, is
in [add-on-packages.md](https://github.com/zakariahere/cartograph/blob/main/docs/add-on-packages.md).

Design notes: [CQRS and MongoDB](docs/cqrs-and-mongo.md), [AI agent systems](docs/agent-design.md),
[Google ADK](docs/adk.md), [the LangChain family](docs/langchain.md). [`examples/adk`](examples/adk)
and [`examples/langchain`](examples/langchain) are workspaces with a sample to open in the live view.

## Claude Code skills

[`plugins/cartograph-addons`](plugins/cartograph-addons) is a Claude Code plugin with one skill
per add-on: when to reach for each kind, each rule and each tool. Use it next to the `cartograph`
plugin, which runs the server.

## Working on the add-ons

Node 24. Until `@cartograph/core` is on npm, install it and the reliability lens from
Cartograph's own repo:

```
node scripts/host.mjs main
npm run typecheck
npm test
npm run build
```

`scripts/host.mjs <ref>` clones Cartograph into `.host/`, builds and packs the two packages and
installs the tarballs without touching `package.json`. CI does the same every morning, so these
add-ons are checked against the host's latest main.

Each add-on declares `@cartograph/core` and `zod` as peers: the server and every add-on share one
core and one zod, so an `OpError` thrown by an add-on is still an `OpError` to the server.

## Releasing

Set every `packages/*/package.json` to the new version, merge to main, then push a tag
`v<version>` on that commit. The release workflow checks the commit is on main and the versions
match, then publishes the six packages with npm provenance from the `npm` environment.

## License

[Apache-2.0](LICENSE)
