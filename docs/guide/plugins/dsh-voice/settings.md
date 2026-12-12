# Settings

The plugin's settings are on its card in dsh's **Plugins** page, all on one page. Each setting has a short description on the page itself; this page says where things are.

There is no Save button: each setting saves as you change it. "Saved" appears briefly beside it, or the reason if the change was refused.

![The plugin's settings page.](images/settings.png)

*The plugin's settings page.*

## Banter server

| Setting | What it does |
|---|---|
| Banter server URL | The address you open Banter at. The plugin asks this server which speech services to use, and has it start them. The URL saves when you leave the field or press Enter; Escape puts back the saved value. Only an `http://` or `https://` address is saved; anything else shows the problem under the field. |

## Service status

One row per check, with its state in words and, when something is wrong, the reason and what to do.

| Row | What it shows |
|---|---|
| Banter | Whether the server at the URL answers. |
| Transcription service, Speech service | Whether each service named in the voice settings is running, not running (voice starts it when needed) or unreachable, with the service's name after the badge. Checking doesn't start anything. |
| Microphone | Whether the browser allows the microphone. **Allow microphone** asks for it and releases it at once. |
| This page | Whether the page can use the microphone, and whether turn detection can run on more than one thread. On one thread it still works, but responds more slowly. |

**Test connection** runs every check again; if you are part-way through editing the URL, it saves the edit first. The checks also run when the page opens and after the URL saves.

## Voice settings

A read-only summary of the voice settings in use, as set in Banter: the transcription service with its model and mode (and, while voice is on, which mode is in use and why), the speech provider, model and voice, speed, chunking mode and take-over, and when they were loaded. If Banter can't use a transcription service or voice, the reason shows under its row; change it in Banter's settings.

- **Reload voice settings** fetches them from Banter again. The plugin also fetches them when the page opens, when the page regains focus, and when voice starts. If the voice selection changes while voice is on, voice switches to it. A failed reload says why and keeps the settings already in use.
- **Open voice settings in Banter** opens Banter's settings dialog in a new tab. Change the voice, transcription service, chunking, take-over and the speech-detection and turn-taking sliders there; they apply to every client. The link is disabled until a URL is saved.

## In dsh

| Setting | What it does |
|---|---|
| Keep voice on outside a conversation | Voice keeps running when you move to another dsh page, instead of turning off. |
| Playback method | How speech audio reaches the browser: Auto, MMS, MSE or Blob. Leave it on Auto unless speech stutters or cuts out. Saved in this browser at once; takes effect when you reload the page. |
| Mute shortcut | Muting the mic has no key by default. Bind one in dsh's keyboard shortcuts settings; see [the mic shortcut](README.md#the-mic-shortcut). |

For what the speech-detection and turn-taking settings do in practice, see [what the settings mean](../../../reference/components/voice-interface.md#what-the-settings-mean).
