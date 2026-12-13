# autoduo

autoduo is a Chrome extension that completes practice sessions in your active Duolingo course. Set an XP target and start a run from the popup, or set a schedule in Settings.

This is a fork of [Duolingo Lazy](https://github.com/kenzn2/Duolingo-Lazy) by Kenzn2. It is not affiliated with Duolingo.

## Install

Download and extract a ZIP from [GitHub Releases](https://github.com/Gur0v/autoduo/releases), or clone the repository:

```bash
git clone https://github.com/Gur0v/autoduo.git
```

Open `chrome://extensions/`, turn on **Developer mode**, and click **Load unpacked**. Select the folder containing `manifest.json`.

## Use

1. Sign in at [duolingo.com](https://duolingo.com) and switch to the course you want to use.
2. Open autoduo from the Chrome toolbar. Enter an XP target (the default is 10) and select the bonus option if you want bonus XP.
3. Click **Start**. The popup shows earned XP and progress. You can close it during a run and reopen it to check on it.

Open Settings to choose when scheduled runs happen and whether to show notifications. Use the moon or sun button to switch themes.

The extension runs in Chrome and uses your signed-in Duolingo session to create and complete practice sessions through Duolingo's API. Check Duolingo's terms before using it.

## Troubleshooting

If autoduo can't find Duolingo or asks you to sign in, open [duolingo.com](https://duolingo.com) in Chrome and check that you're signed in. If the connection fails, reload the Duolingo tab and wait for it to finish loading. If that doesn't help, reload autoduo from `chrome://extensions/`.

## Project structure

```
autoduo/
├── src/
│   ├── background.js       # Service worker for API calls and automation
│   ├── content.js          # Content script for Duolingo page interaction
│   ├── popup/
│   │   ├── popup.html      # Extension popup UI structure
│   │   ├── popup.js        # Popup logic and user interactions
│   │   └── popup.css       # Modern styling with theme support
│   ├── options/
│   │   ├── options.html    # Settings page structure
│   │   ├── options.js      # Settings page logic
│   │   └── options.css     # Settings page styling
│   └── icons/              # Extension icons
├── manifest.json           # Chrome extension configuration
└── README.md               # This documentation
```

## Contributing

Open an issue for a bug or send a pull request with a fix.

## License

Gurov's changes are under the [Zero-Clause BSD license (0BSD)](LICENSE). This does not grant rights to the upstream code or artwork.
