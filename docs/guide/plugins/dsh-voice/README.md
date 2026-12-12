# Voice for dsh

This plugin adds Banter's voice mode to the web UI of dsh (DeepSeek Harness). dsh keeps the conversation, its composer and its run controls. The plugin adds a few buttons to the composer. You talk, your words appear in the text box and are sent when you finish your turn, and Banter speaks the reply. You can talk over it to cut it off, and you can type at any time.

You need this plugin to use Banter's voice in dsh. It needs a Banter server you run, which manages the speech-to-text and text-to-speech servers; see [setup.md](setup.md). If the plugin can't reach that server at the URL in its settings, voice won't start and the voice button turns red.

While voice is on in a conversation, the plugin also tells the agent it is being spoken to, so its replies suit being heard rather than read.

The voice, the transcription service and how patient the turn-taking is are set in Banter's settings dialog. The plugin's own [settings page](settings.md) holds the Banter server URL, a status check and a few options for dsh.

## Turn voice on

Install the plugin ([setup.md](setup.md)), then open a conversation in dsh. The waveform button in the composer's tool row turns voice on. The first time, allow microphone access when the browser asks.

![The dsh composer with the voice button circled at the right of the tool row.](images/turn-on.png)

*The voice button is the waveform at the right of the composer's tool row.*

Press it. A turning ring shows while voice starts; press the ring to cancel. Once voice is on, speak.

## The controls

The buttons show state by colour, never by text. Hover a button for its name.

| Button | What it shows |
|---|---|
| Waveform, plain | Voice is off. Press to turn it on. |
| Turning ring | Voice is starting. Press to cancel. |
| Microphone, green | Voice is on and listening. |
| Microphone, green on a green tint | It hears you speaking. |
| Crossed-out microphone, amber | The mic is muted. Press to unmute. |
| Crossed-out microphone, amber outline | The mic is muted because you are typing; see [Typing while voice is on](#typing-while-voice-is-on). |
| Speaker with sound waves, plain | Speech is on. Press to mute speech only. |
| Speaker with sound waves, green tint | Banter is speaking the reply. |
| Crossed-out speaker, amber | Speech is muted. Press to unmute. |
| Broken chain link | The mic and speech are muted separately. Press to link them again. It appears only then. |
| X | Turn voice off. Red when voice has a problem: hover it for the reason. |

While the mic and speech are linked, the mic button mutes and unmutes both. Muting speech alone stops Banter speaking the reply, but the agent keeps working.

![The composer while voice is on and hearing speech: the speaker, microphone and X buttons, with the microphone green on a tint.](images/listening.png)

*Staged: the page was set into the listening state for this capture, with no microphone or speech service in use.*

If voice can't start, the waveform button turns red and its tooltip gives the reason. Press it to try again. If another session is using the transcription server, the tooltip says so, and pressing the button takes the server over; voice in that other session ends.

## The mic shortcut

Muting the mic has no keyboard shortcut by default. To add one, open dsh's Settings, then General, then Keyboard shortcuts (Edit shortcuts), and give "Mute or unmute the voice mic" a key; searching for "voice mute" finds it. Once bound, it works from the text box too. It does nothing while voice is off.

## Typing while voice is on

Your speech appears in the composer's text box as you talk, and is sent when your turn ends. If you type in the box:

- The mic mutes itself, so spoken words never land in the middle of your text. The mic button shows the amber outline.
- Voice never writes over what you typed.
- Press Send as usual and the mute ends: voice goes back to listening.
- Or unmute the mic yourself, with the button or the shortcut. Your text is kept, and what you say next is added after it.

If the box already holds text when you turn voice on, voice starts with the mic muted in the same way.

## Where next

- [setup.md](setup.md): build, install and start.
- [settings.md](settings.md): the plugin's settings page.
