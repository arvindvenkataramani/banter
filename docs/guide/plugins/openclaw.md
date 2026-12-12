# OpenClaw voice-mode plugin

This OpenClaw plugin tells the agent it is being spoken to, so it answers in a way that works when heard rather than read. It adds the text in [`voice-guidance.md`](../../../plugins/openclaw/voice-mode/voice-guidance.md) to the system prompt of voice sessions. The plugin is in `plugins/openclaw/voice-mode/`.

It is optional: Banter works with OpenClaw without it. It runs inside the OpenClaw gateway and never contacts the Banter server, so it loads whether or not Banter is running.

## Install

From the repo root:

```bash
cd plugins/openclaw/voice-mode
bun install && bun run build
openclaw plugins install .
```

OpenClaw loads the built `dist/index.js`. The repo includes a build, but run `bun run build` anyway so it matches your checkout. Pass the directory to `openclaw plugins install`, not a file.

`openclaw plugins list` shows the plugin once it is installed.

## Choose which sessions get the guidance

The plugin adds its guidance to every session whose key starts with `sessionKeyPrefix`, and to no other. OpenClaw session keys have the form `agent:<agent-id>:<session>`, so the simplest setup is a dedicated agent for voice: every session of that agent gets the guidance, whichever client opened it, and your other agents are untouched.

Set the prefix in your gateway's `openclaw.json`, under the plugin's entry:

```json
{
  "plugins": {
    "entries": {
      "voice-mode": {
        "config": { "sessionKeyPrefix": "agent:voice:" }
      }
    }
  }
}
```

`agent:voice:` matches an agent with the id `voice`. For another id, use `agent:<that-id>:`. Then switch Banter's chat to that agent.

## Changing the plugin

Run `bun run build` in `plugins/openclaw/voice-mode` after every change, since OpenClaw loads the built `dist/`. To skip reinstalling after each rebuild, install with `openclaw plugins install --link .` instead.
