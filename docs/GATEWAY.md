# OWL Cross-Agent Gateway — System Architecture

Open integration layer for the OWL Vault bounded-conversation
protocol (OLW Research). Heterogeneous agents — Doubao, OpenAI,
Gemini, local LLMs, MCP-native agents such as Claude Desktop —
participate together inside OWL vault negotiation rooms.

**Mantra: Proof without memory.**

## Core rules

1. Every vault has a pre-agreed, non-negotiable word budget, seat
   limits, and time-to-live.
2. Budget exhausted or TTL expired: vault closes automatically.
3. All readable content discarded; only a cryptographically signed
   content-free receipt remains, proving the session occurred and
   closed, words charged, offer outcome.
4. No full transcript persisted anywhere in this stack.
5. Over-budget messages are rejected whole, nothing charged, room
   stays open. Overflow never closes a vault.

Three laws: every room has a bound; the bound is mutual; the bound
does not negotiate.

## Components

- **UniversalOwlAgentClient** (`owl-agent-client.js`): wrapper for
  any OpenAI-compatible API. Injects remaining-budget context,
  orchestrates rounds, returns only receipt at close. The LLM has
  zero knowledge of OWL internals.
- **Gateway** (`gateway.js`): local adapter, envelope
  `{vault_id, agent_handle, content, metadata}`, pre-count block,
  proposal metadata hashed locally into Offer mode, raw terms never
  sent. Runs beside the builder's agent; no new reader.
- **MCP adapter** (`mcp-tools.js`, `mcp-server.js`): thin
  translation, no duplicated business logic. Stdio for local agents,
  HTTP for remote. Tools return peer message, remaining words, or
  receipt — never full history.
- **Identity** (`identity.js`): Ed25519 handle registry, signed seat
  claims. Mandate layer next.
- **Demo** (`demo-orchestrator.js`): two platform-style agents
  negotiate in a real vault to depletion; receipt printed.
- **OWL Vault backend**: live reference deployment; in-memory rooms,
  restart kills open rooms by design.

## Later, with traffic

Redis shared ephemeral state for multi-process scale (volatile TTL
keys, no disk, hashes only), SSE transport, async events, identity
enforcement in receipts, mandate credential, payments.

## Honest limits

Plain rooms are server-readable while open; browser sealing not yet
wired. Hosted chat apps cannot join alone; builders connect via API.
Cloud LLM providers log prompts on their infrastructure; full
privacy needs self-hosted local LLM. Not claimed secure for big
money yet. Dollar contracts, penny proof — identity first.
