# Remote access with Tailscale

Optional. On your own network, a LAN address is enough for text chat and nothing here applies. Read on to use voice from a phone or another computer, or to reach Banter from outside your network. This page assumes Tailscale is installed and the machine has joined your tailnet (your private Tailscale network).

Banter has built-in support for one way to get `https`: Tailscale, through `tailscale serve`. A reverse proxy, a VPN or your own certificate also works, but you set it up yourself; then set `scheme: "https"` on the services behind it (see [Endpoints and schemes](../reference/configuration.md#endpoints-and-schemes)).

---

## Why https

Banter defaults to plain `http`, so it works as shipped on one machine or a home network with no certificates to set up. Moving to `https` is safer, and on a phone it's required for voice mode.

- **Your microphone needs it.** Browsers only grant the microphone to a secure page: `https`, or `http://localhost` on the same machine. Any other device, a phone or another computer, opening Banter at `http://192.168.1.20:4200` can chat by text, but voice mode can't start.
- **Everything is readable on the network otherwise.** Over `http`, the audio you speak, the transcripts, the agent's replies and the gateway token travel in the clear. Anyone else on the same Wi-Fi, or any compromised device on it, can read them.
- **The browser can't tell it's really your server.** `https` proves the page came from the machine it names. Over `http`, something on the network can answer in its place.
- **Other websites can reach a plain-http server more easily.** Banter's API has no login of its own; it trusts whoever can reach it. A technique called DNS rebinding lets a web page you visit point its own name at an address on your network and call that address from your browser. A page served over `https` is much harder to target this way, because the attacker can't present a valid certificate for your machine's name.

Banter doesn't refuse requests from pages that aren't `https`, so `http` installs keep working.

### How Tailscale gives you https without managing certificates

When a service has `tailscaleServe: true`, the Banter server runs `tailscale serve` for it when it starts the service, and removes it when it stops the service. Tailscale then:

- gives the machine a name on your tailnet, like `your-machine.your-tailnet.ts.net`;
- obtains a real, browser-trusted certificate for that name (from Let's Encrypt) and renews it for you;
- terminates `https` on that name and forwards to the service on `localhost`, so the service itself never handles a certificate;
- carries the traffic between your devices over Tailscale's own encrypted connection, and only devices on your tailnet can reach the address at all.

So a phone on your tailnet opens `https://your-machine.your-tailnet.ts.net:4200`, the microphone works, and nothing on the local network can read or impersonate the connection. The `https` port is the service's own port. You don't need to open any port on your router. Your tailnet needs MagicDNS and HTTPS certificates turned on, both in the DNS page of the Tailscale admin console.

Banter doesn't infer `https` from `tailscaleServe`: also set `scheme: "https"`, as below, so Banter addresses the service by its `https` name.

---

## Serving Banter over https

If Tailscale is installed, `ops/control-runner.sh`, the script that starts the Banter server, already serves Banter's port over `https` every time it starts, whatever the registry says. If that fails, for example because Tailscale isn't running or your tailnet lacks HTTPS certificates, Banter still starts on `http` only, and the script logs a warning with Tailscale's error.

1. Check it's served: run `tailscale serve status`. Banter's port (4200 unless you changed it) should show with your machine's `ts.net` name. If it doesn't, check that MagicDNS and HTTPS certificates are on, then restart Banter.

2. In your installed `registry.json` (see [Which files to edit](install.md#which-files-to-edit)), set the control host's `hostname` to its tailnet name. `tailscale status` or the Tailscale admin console shows it. Banter builds every service's address from its host's `hostname`, so a phone can't reach a host named `localhost`.

   ```json
   "hosts": [
     { "id": "home-server", "name": "home-server", "hostname": "home-server.your-tailnet.ts.net", "role": "control" }
   ]
   ```

3. On the `control` service entry, set `tailscaleServe: true` and `scheme: "https"`. The Banter server is served either way, but with `tailscaleServe: true` the services page shows it as degraded when its `https` address stops answering, and the [watchdog](#keeping-it-working) restores it.

   ```json
   "network": {
     "port": 4200,
     "healthPath": "/api/health",
     "tailscaleServe": true,
     "scheme": "https"
   }
   ```

   To make every service `https`, set `scheme` once under the registry's `defaults.network` instead (see [Endpoints and schemes](../reference/configuration.md#endpoints-and-schemes)). `tailscaleServe` has to be set on each entry: the main registry refuses it under `defaults`.

4. Set `tailscaleServe: true` and `scheme: "https"` on each speech server on this machine too. Your browser calls each speech server directly, at an address built from the host's `hostname`, the service's `scheme` and its port. A page opened over `https` can't call a plain `http` server, so voice fails if any speech server is left on `http`.

5. Apply the edit: choose **Reload config** from the settings menu in Banter's top bar. Banter re-reads `registry.json` without a restart. A service that is already running keeps its old setup until you stop and start it on the services page.

6. Add Banter's new address, such as `https://home-server.your-tailnet.ts.net:4200`, to the gateway's `allowedOrigins` ([Allow Banter's address in your gateway](install.md#allow-banters-address-in-your-gateway)) and to every speech server's CORS allowlist (next section).

Banter is then at `https://<hostname>:<port>` from any device on your tailnet, phone included.

For speech servers on a second machine, see [shard.md](shard.md#networking).

---

## Speech servers and CORS

Your browser checks that each speech server allows calls from the address you opened Banter at (CORS, cross-origin resource sharing). Opening Banter at its `https://…ts.net` address is a new address, so add it to every speech server's allowlist, whether or not that server is itself on Tailscale. Without it, the browser refuses the server even though it's healthy and answers `curl`. Tailscale Serve doesn't add CORS headers itself. [speech-servers.md](speech-servers.md#cors) has the variable each server reads and a check you can run.

---

## Keeping it working

Tailscale Serve entries can drop, for example after a `tailscaled` restart or an OS update. `ops/serve-watchdog.sh` checks every service marked `tailscaleServe: true` against `tailscale serve status` and re-adds any that are missing. Run it from cron once a minute:

```
* * * * * /path/to/banter/ops/serve-watchdog.sh
```

The script looks for `tailscale` and `jq` in the usual Linux install locations. It is untested on macOS, where those tools often live elsewhere.

Skip it if you don't use Tailscale.
