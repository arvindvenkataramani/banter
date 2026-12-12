# Set up the dsh voice plugin

Build the plugin, install it into a dsh profile, and start dsh. The plugin is tested with dsh 0.2.2-rc.5 and declares `>=0.2.2-rc.5`, so newer dsh versions load it. A later dsh that changes something the plugin relies on may break it.

## Prerequisites

- **A running Banter server with speech services.** The plugin gets speech-to-text and text-to-speech from the servers Banter manages, so register at least one of each: [install Banter](../../install.md) first, then [set up speech](../../install.md#step-2-set-up-speech). The plugin asks Banter which speech services to use, and Banter starts them when needed.
- **Speech servers reachable from the machine running dsh.** The plugin sends speech audio from dsh straight to each speech server, at the address Banter reports for it, not through Banter. If dsh and the speech servers are on different machines, check that those addresses work from the dsh machine.
- **A checkout of this repository** with its dependencies installed (`bun install` at the repo root; [the install script](../../install.md#step-1-install-banter) runs it for you).
- **[Bun](https://bun.sh)** to build and install the plugin, **pnpm** on your path (dsh's plugin command needs it), and **Node.js**, for `npx` and `npm`.
- **A browser that allows the microphone** on the dsh page. Browsers give the microphone only to a secure page: `localhost` and `127.0.0.1` count, and any other address needs https. See [the https note](../../install.md#from-a-phone-or-another-computer).

The plugin runs in the DeepSeek Harness desktop app and in `dsh web` (`npx @deepseek-ai/dsh web`). Each has its own dsh profile: `desktop` for the app, `web` for `dsh web`.

## Build and install

1. If you use the desktop app, quit it fully (⌘Q on macOS). dsh changes the `desktop` profile only while the app is closed, and the script stops without changing any profile if the app is open. The app's profile exists once you have opened the app at least once.
2. From the repo root, run the script with your [Banter server URL](#the-banter-server-url):

   ```bash
   ops/dsh-plugin-install.sh http://localhost:4200
   ```

   It checks that Banter answers at that URL, builds the plugin, and installs it into every dsh profile it finds. To install into one profile only, add `--profile desktop` or `--profile web`. It prints a line for each profile it installed into, then what to do next.

Each profile gets its own copy of the plugin, so it keeps working whatever happens to this checkout. For development, `--link` links the checkout's build instead, so a rebuild shows up when dsh restarts.

On macOS, if the desktop app is installed in `/Applications`, the script uses the app's own dsh command, which matches the app's version. Otherwise it uses `npx @deepseek-ai/dsh`. The check for a running desktop app looks for the macOS app only; on other systems, make sure the app is closed yourself.

To remove the plugin and its settings, run `ops/dsh-plugin-uninstall.sh`. It removes them from every profile, or from those you name with `--profile`.

### From a release, without a checkout

Each [Banter release](https://github.com/arvindvenkataramani/banter/releases) includes the plugin built from it, `banter-dsh-voice-<version>.tgz`. Use the one that matches your Banter server's version.

1. Download it and quit the desktop app fully.
2. Add it to a profile with dsh's own command. If the app's `dsh` isn't on your path, use `npx @deepseek-ai/dsh` in its place:

   ```bash
   dsh plugin --profile desktop add ./banter-dsh-voice-<version>.tgz   # or --profile web for dsh web
   ```

3. Start dsh, then enter the Banter server URL on the plugin's page in **Plugins**.

### The Banter server URL

This is the address you open Banter at. [The install script](../../install.md#step-1-install-banter) prints it when it finishes: `http://localhost:4200` unless you changed the port. Use it in the install command above. The install script asks for an OpenClaw gateway; you don't need one for dsh, so press Enter to skip it.

### What install writes

In each profile, the install adds the plugin through dsh's own plugin command and keeps a copy of the package at `vendor/banter-dsh-voice.tgz`. It sets the plugin's Banter server URL in the profile's `cordis.patch.yml`, keeping your "Keep voice on outside a conversation" setting, and changes no other line of that file.

The voice settings stay on the Banter server, and the plugin reads them from there. Change them in Banter's settings dialog. The plugin's [settings page](settings.md#voice-settings) shows what is in use and links to the dialog.

dsh keeps its profiles under `~/.dsh`. To use another location, set `DSH_HOME` both when you run the install command and when you start dsh.

## Start dsh

Open the desktop app, or start `dsh web` and open the address it prints:

```bash
npx @deepseek-ai/dsh web
```

dsh loads a newly installed plugin only when its profile starts, so restart whichever one was already running. In dsh's **Plugins** page, make sure **@banter/dsh-voice** is on. When you turn it on, a short "Set up voice" dialog offers to ask for microphone access and checks the speech services; **Open settings** goes to the plugin's [settings](settings.md). Then open a conversation: the voice button is in the composer ([Turn voice on](README.md#turn-voice-on)).

## If something is wrong

- **No voice button.** The plugin is off, or you installed it into a different profile from the one dsh started with.
- **Voice won't start.** Hover the red button for the reason. On the plugin's settings page, check the Banter server URL and press **Test connection**. Then check that the speech servers are reachable from the machine running dsh.
