# iOS and mobile use

Voice works on iPhone and iPad, in Safari. Android and Windows clients are untested.

## Before you start

Voice on a phone needs a secure page: `https`, or `localhost`. A phone opening Banter at a plain `http://<lan-ip>` address can chat by text, but voice mode cannot start. See [remote-access.md](remote-access.md#why-https) for why, and for one way to get `https`.

## Turning voice on

Tap the voice button to turn voice on. Safari only lets a page open the microphone, and speak to you without another tap, when you've just tapped something, so that tap is what lets Banter both hear you and speak.

Voice only starts from that button; nothing else on the page turns it on. If voice is on and Banter answers in text but you hear nothing, tap somewhere else on the page, which can let Safari play Banter's voice. If that doesn't help, turn voice off and on again.

## Keeping the screen on

When the screen locks or you switch to another app, Safari stops running Banter, so it stops listening until you come back.

On a phone, while voice is on, the lock button in the voice controls keeps the screen awake and switches Banter to its dark theme. Tap it again, or turn voice off, to let the screen sleep. This uses Safari's screen wake lock; on an iOS version without it, the button has no effect. The button isn't shown on wider screens, such as most iPads.

## Adding Banter to your Home Screen

In Safari, use **Share → Add to Home Screen**. Banter then opens full screen, without Safari's address bar.
