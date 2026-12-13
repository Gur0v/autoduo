<h1><img src="src/assets/wordmark.svg" width="182" alt="autoduo"></h1>

autoduo is a Chrome extension that completes practice sessions in your active Duolingo course. It can earn XP and affect your streak without you answering the exercises.

[Releases](https://github.com/Gur0v/autoduo/releases) · [Changelog](CHANGELOG.md) · [Report a bug](https://github.com/Gur0v/autoduo/issues)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="The popup shows 13 XP earned against a 10 XP target. Settings shows a separate 80 XP target for weekday evenings.">
</picture>

## Before you install

autoduo is independent of Duolingo. Automated activity on your account may violate [Duolingo's terms](https://www.duolingo.com/terms).

Version 1.4.0 reads your sign-in token from an open Duolingo tab. When you update, autoduo deletes the copy that older versions saved locally. Treat your token like a password.

## Installation

1. Download the extension ZIP from [Releases](https://github.com/Gur0v/autoduo/releases) and extract it where you plan to keep it.
2. Open `chrome://extensions/` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.

To update, replace the files in the same folder. Then open `chrome://extensions/` and click **Reload** on autoduo's card.

## Usage

The popup remembers your XP target and **Bonus XP** preference. The default target is 10 XP. You can enter any whole number from 1 to 1,000. Closing the popup won't stop a run, and the final XP count can exceed your target.

Scheduled runs have their own XP target and bonus preference in **Settings**. The schedule uses your local time. The next run time is an estimate. Turning off the schedule keeps your selected days.

Settings save automatically. **Reset to defaults** resets the popup preferences too and turns off scheduling. To switch between light and dark mode, use the button in the top-right corner of **Settings**.

## Development

autoduo uses Chrome Manifest V3. To work from source, load the repository root in Chrome. There's nothing to install or build.

- The [popup](src/popup/) and [settings page](src/settings/) each have their own HTML, CSS, and JavaScript. Both use [ui.css](src/shared/ui.css) for shared controls.
- [preferences.js](src/shared/preferences.js) defines the defaults and validates schedules.
- [worker.js](src/background/worker.js) is the background service worker. [schedule.js](src/background/schedule.js) handles Chrome alarms, and [notifications.js](src/background/notifications.js) handles notification buttons.

Run the tests from the repository root with a recent version of Node.js:

```sh
node --test
```

The tests check local assets and simulate Chrome APIs to test the interface. They don't open Chrome or contact Duolingo.

## Reporting bugs

Include your Chrome and autoduo versions, what you expected, and what happened. For layout issues, a cropped screenshot helps. Never share sign-in tokens, cookies, or storage dumps.

## Credits and licensing

autoduo is a fork of [Duolingo Lazy](https://github.com/kenzn2/Duolingo-Lazy) by Kenzn2.

My changes are licensed under [0BSD](LICENSE). This license doesn't grant rights to the upstream code or artwork. The bundled Nunito font uses the [SIL Open Font License](src/assets/fonts/OFL.txt).
