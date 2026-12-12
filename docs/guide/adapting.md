# Adapting Banter to another harness

Banter's web app talks to one kind of agent harness: an OpenClaw gateway, which the browser connects to directly over a WebSocket. Banter's voice engine, the part that listens, decides when you've finished speaking, speaks the reply as it arrives and stops when you talk over it, is a separate package (`@platform/voice-engine`, in [`voice-engine/`](../../voice-engine)). It already runs in two places: Banter's web app, and the [dsh voice plugin](plugins/dsh-voice/README.md) inside DeepSeek Harness's own web UI.

So there are two ways to bring Banter's voice to another harness:

- **Put the voice engine into the harness's own UI**, as the dsh plugin does. The harness keeps its conversation view, composer and run controls; you supply an adapter that lets the engine read a session and send to it. See [Adding voice to another harness's UI](#adding-voice-to-another-harnesss-ui).
- **Point Banter's web app at a different backend.** Banter's chat and voice stay as they are, and you replace the layer that talks to OpenClaw. See [Pointing Banter's web app at another backend](#pointing-banters-web-app-at-another-backend).

This page is a map of the code involved, not a step-by-step build guide. For what a second backend costs and what is reusable, read [`dev/design/agent-backend-abstraction.md`](../../dev/design/agent-backend-abstraction.md). It works through Claude Code over ACP (the Agent Client Protocol), but the seams it identifies are the general ones.

## Start with the backend's protocol

[`docs/reference/protocols/`](../reference/protocols/) holds wire notes for three harnesses, worked out by reading their source:

- [`openclaw/`](../reference/protocols/openclaw/): what Banter's web app speaks today.
- [`dsh/dsh-web-protocol.md`](../reference/protocols/dsh/dsh-web-protocol.md): DeepSeek Harness's browser protocol.
- [`opencode/opencode-server-protocol.md`](../reference/protocols/opencode/opencode-server-protocol.md): OpenCode's server, which a client can connect to directly, as it can to OpenClaw's gateway.

Each note is pinned to the version it was read against. Check it against the build you run before you write a parser, since the parser has to match the frames that build actually sends.

## Adding voice to another harness's UI

The engine reads a chat session through one interface, `VoiceSession`, in [`voice-engine/src/session.ts`](../../voice-engine/src/session.ts):

- `conversation.getSnapshot()` and `conversation.subscribe()`: whether a run is active, its id, and what the agent is doing.
- `conversation.onEvent()`: the stream of `RunEvent` values (see [Translate events into RunEvent](#translate-events-into-runevent)).
- `controls.send(text, { annotation })` and `controls.abort()`: send what the person said, and stop the agent's run.

Write an object that satisfies it for the harness's session. The dsh plugin's [`session-adapter.ts`](../../plugins/dsh/voice/src/client/session-adapter.ts) does this for a dsh session, with [`run-reader.ts`](../../plugins/dsh/voice/src/client/run-reader.ts) translating dsh's session events into `RunEvent` values. Its [`system.ts`](../../plugins/dsh/voice/src/client/system.ts) builds the engine's `VoiceSystem` the way Banter's web app builds it.

The engine also needs its host to serve its browser models and tones, and to reach the speech services. [`docs/reference/design/voice-engine-package.md`](../reference/design/voice-engine-package.md#what-the-host-supplies) lists what the host supplies, and [`docs/reference/design/dsh-voice-plugin.md`](../reference/design/dsh-voice-plugin.md) describes how the dsh plugin does each part.

## Pointing Banter's web app at another backend

### Decide where the parsing runs

OpenClaw's gateway is reachable directly, so its frames arrive in the browser and are parsed there. If your harness exposes a server the browser can reach, the same holds for it.

If your harness is reachable only by spawning a subprocess and reading its stdio, as most ACP agents are, the browser can't do it: a browser tab can't spawn a process or read its output. The Banter server (or a process it manages) has to own the subprocess and translate its events, and those events then need a way from the server to the browser. Banter has no such path yet; you would build it.

### Replace the connection and session layer

These files speak OpenClaw's protocol, and a new backend needs its own version of each:

- [`dashboard/src/lib/gateway-connection.ts`](../../dashboard/src/lib/gateway-connection.ts): the `GatewayConnection` class owns the WebSocket to OpenClaw. It handles the handshake, reconnects with backoff, matches responses to requests, and passes `chat`, `agent` and `session.tool` events to per-session listeners. [`gateway-context.tsx`](../../dashboard/src/lib/gateway-context.tsx) creates it once, from the `{ url, token }` the Banter server returns at `GET /api/gateway`.
- [`dashboard/src/lib/session.ts`](../../dashboard/src/lib/session.ts): one chat session. It sends, aborts and loads history through OpenClaw calls (`chat.send`, `chat.abort`, `chat.history`), and feeds incoming frames to the parsers in `run-state.ts`.
- [`dashboard/src/lib/session-manager.ts`](../../dashboard/src/lib/session-manager.ts): lists agents, models and sessions and creates new sessions (`agents.list`, `models.list`, `sessions.list`, `sessions.create`), using OpenClaw's session keys, `agent:<agentId>:<name>`.

### Translate events into RunEvent

`RunEvent` is the shape everything after the wire layer reads. It is defined in [`voice-engine/src/run-event.ts`](../../voice-engine/src/run-event.ts) and re-exported by [`dashboard/src/lib/run-state.ts`](../../dashboard/src/lib/run-state.ts):

```ts
export type RunEvent =
  | { kind: 'chat'; runId: string; state: 'delta' | 'final' | 'status' | 'aborted' | 'error'; text: string; errorMessage?: string; at: number }
  | { kind: 'run-status'; runId: string; phase: string; at: number }
  | { kind: 'tool'; runId: string; phase: 'start' | 'update' | 'result'; toolCallId: string; name: string; isError?: boolean; at: number }
  | { kind: 'item'; runId: string; toolCallId: string; title: string; at: number }
  | { kind: 'lifecycle'; runId: string; phase: 'start' | 'finishing' | 'end' | 'error'; aborted?: boolean; stopReason?: string; at: number }
  | { kind: 'thinking'; runId: string; text: string; at: number }
  | { kind: 'compaction'; phase: 'start' | 'end'; completed?: boolean; willRetry?: boolean; at: number }
  | { kind: 'unknown'; runId: string | null; stream: string; raw: unknown; at: number }
```

It carries none of OpenClaw's vocabulary: no `sessionKey`, no `agentId`. `run-state.ts` holds the functions that turn OpenClaw's frames into these values (`normalizeAgentEvent`, `normalizeSessionToolEvent`, `chatToRunEvent`), and `reduceRunEvent`, which folds a stream of `RunEvent` values into a `RunState`: what is being said, which tools are open, what the agent is doing.

Write the equivalent functions for your backend, beside these or on the server if the parsing runs there. Everything after them should work unchanged:

- [`dashboard/src/lib/conversation-store.ts`](../../dashboard/src/lib/conversation-store.ts): the `Conversation` class wraps `reduceRunEvent` and exposes `ingest(event)`, `onEvent(cb)` and `waitForRunEnd(timeoutMs)`. The voice engine's [`speech-chunker.ts`](../../voice-engine/src/agent/speech-chunker.ts) listens through `session.conversation.onEvent(...)`, and [`controls.ts`](../../dashboard/src/lib/controls.ts) calls `waitForRunEnd`.
- `MessageBubble` ([`message-bubble.tsx`](../../dashboard/src/features/chat/message-bubble.tsx)) takes `{ role, text, isStreaming, senderAgentId, delivery, onResend }`, and `ToolCard` ([`tool-card.tsx`](../../dashboard/src/features/chat/tool-card.tsx)) takes `{ title, status }`. Neither sees a wire-level type.

**The test for a clean adapter:** if `conversation-store.ts`, `MessageBubble` or `ToolCard` has to know which backend produced an event, the abstraction has leaked.

A backend with ideas OpenClaw doesn't have, such as a plan, or a thought separate from a tool call, may need a new `RunEvent` variant. That is expected.

### Tell the agent it is being spoken to

The [OpenClaw voice-mode plugin](plugins/openclaw.md) adds [`voice-guidance.md`](../../plugins/openclaw/voice-mode/voice-guidance.md) to the system prompt of voice sessions, so the agent answers for a listener rather than a reader. It hooks OpenClaw's `before_prompt_build` ([`index.ts`](../../plugins/openclaw/voice-mode/index.ts)) and has nothing to do with the connection or events above. The dsh plugin adds the same text through dsh's own system-prompt hook ([`host/index.ts`](../../plugins/dsh/voice/src/host/index.ts)).

For another harness, find its hook for adding to the system prompt per session. If it has none, skip this part; replies will read as written for the screen.

## No tool approvals

Banter has no screen or spoken step for approving a tool call or action, by design. `gateway-connection.ts` asks OpenClaw for the `operator.approvals` scope when it connects, but neither the web app nor the Banter server ever shows an approval request or answers one. Whether a tool call runs without confirmation is up to your agent and its own configuration. OpenClaw has its own approval calls (`exec.approval.*`, `plugin.approval.*`); [`agent-backend-abstraction.md`](../../dev/design/agent-backend-abstraction.md#questions-and-approvals) found them present but off by default on the build it checked. In DeepSeek Harness, approvals appear in dsh's own UI, which the dsh plugin leaves in place.

Banter leaves approvals out because a confirmation step in a voice interface has to work by ear, under time pressure, against a spoken command that may be ambiguous. Built in haste, it would be insecure: it could let real damage through while looking safe. Doing it properly is a design problem this repository doesn't attempt.

If your harness needs approvals, build your own gate against it. Don't assume voice input through Banter carries any protection. Two projects that have built one:

- **[Cicero](https://github.com/5uck1ess/cicero)**: a voice daemon that drives a single agent over ACP. Its `src/brain/acp.ts` holds a risky request until you say yes, and refuses when the answer is unclear.
- **[Grimoire](https://github.com/sandsaber/Grimoire)**: an Obsidian plugin that drives ten agents over ACP. It sets a mode per session (ask before writes, approve everything, or plan first) instead of judging each call, and shows ACP's own `permissionOptions` to the user.

Neither drops into Banter, since both assume a UI or way of interacting that Banter doesn't have. Read them before designing your own.
