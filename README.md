# YouTube Interface Clone

An unofficial front-end learning project built with plain HTML, CSS, and JavaScript. The default version is a working interface demo: no API key, sign-in, build step, npm install, or external appearance assets.

## Run the demo locally

Clone the current `version-2.0` branch and start a static server with Python 3:

```sh
git clone --branch version-2.0 --single-branch https://github.com/ysathyasai/youtube-interface-clone.git
cd youtube-interface-clone
python -m http.server 8000 --bind 127.0.0.1
```

Open [the local demo](http://127.0.0.1:8000/main.html). If your system calls Python `python3` or `py`, substitute that command. Press Ctrl+C in the terminal to stop the server.

Try these first:

1. Browse the four sample cards on Home or the two featured samples in Trending.
2. Enter `C++`, `CSS`, `city`, or `chess` in the search field. Enter and the search button use the same form. The page displays the submitted query and explains when nothing matches.
3. Open the sidebar, use Tab to choose a section, and press Escape to close it. Settings opens an informational dialog.

Sample cards are fictional and do not link to playable videos. The clone does not embed a player, authenticate accounts, or read or store subscriptions, playlists, and watch history. Help and Feedback are external links.

## Optional public YouTube results

The checked-in `USE_YOUR_API_KEY` placeholder selects sample mode. If you configure your own YouTube Data API v3 key in a local copy of [script.js](script.js), the page can fetch public video metadata and open watch links on YouTube. Keep the default placeholder in committed code. Any key placed in the script is visible to the browser, so never use or commit a private/server credential. Live requests depend on your project configuration, network and quota.

Home and Trending reuse successful results for one minute in the current page. Search is not cached. Superseded requests in the same pane are cancelled, and active requests time out after ten seconds. Missing or failed thumbnails fall back to a same-size placeholder.

## Verify changes

Use Node.js 24, the same major version as CI. No dependencies need to be installed:

```sh
node --test --test-reporter=tap tests/*.test.mjs
```

The tests use synthetic API responses and check request ordering, error states, the sample catalog, navigation and local assets without contacting YouTube. The browser behavior was also checked separately with local Chromium fixtures; GitHub Actions runs the offline Node suite.

| File | Purpose |
| --- | --- |
| [main.html](main.html) | Page shell, search form, sidebar, and Settings dialog |
| [styles.css](styles.css) | Responsive layout and video-card styles |
| [script.js](script.js) | Sample catalog, navigation, API responses, and rendering |
| [tests/](tests/) | Offline UI and document contract checks |

## Branches and license

[`version-2.0`](https://github.com/ysathyasai/youtube-interface-clone/tree/version-2.0) is the default development branch. [`version-1.0`](https://github.com/ysathyasai/youtube-interface-clone/tree/version-1.0) preserves the original interface. The project is available under the [MIT license](LICENSE).

## Contact
For any questions or inquiries, please contact [ysatyasai.dev@gmail.com](mailto:ysatyasai.dev@gmail.com).
