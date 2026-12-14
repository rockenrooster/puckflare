<h1 align="center">Puckflare</h1>

<p align="center">
  <b>Neon air hockey for two phones.</b><br>
  One player per device, first to 7. Open the same link on two phones and play.
</p>

<p align="center">
  <a href="https://rockenrooster.github.io/puckflare/"><img src="https://img.shields.io/badge/Play-in%20your%20browser-ff4fd8?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Play in your browser" height="40"></a>
</p>

<p align="center">
  <img src="docs/images/title.jpg" width="300" alt="Puckflare's neon table with TOUCH TO PLAY: two players on this link, first to 7 wins">
</p>

## Play

1. Two people open **https://rockenrooster.github.io/puckflare/** (or https://puckflare.netlify.app) on their phones.
2. Both tap the screen to play. The two are paired automatically and play browser to browser.
3. Drag your paddle with a finger. First to 7 goals wins.

A ping readout sits top left during a match. Apps play with apps, web with web.

## How it works

- **In the browser:** the pages pair up through the free PeerJS broker, then talk directly over WebRTC. Any static
  host works the same way: publish `www\`.
- **As an Android app:** `build-apk.cmd` builds `apk\puckflare-debug.apk`. Install it on two phones on the same Wi-Fi
  and tap play on both: they find each other (UDP beacon on port 47801, the game over TCP 47802).
- The host (the first device) runs the physics; the other sends its finger and draws the host's snapshots.

<details>
<summary><b>Run it on your own network, and publishing</b></summary>

- `run-web.cmd` serves `www\` on port 8098 (http) and 8099 (https, self-signed: tap through the warning once) and
  prints the PC's addresses. Open that link on two phones and tap play on both: the server pairs whoever is waiting.
  Allow Node through the Windows firewall the first time. Android 17 phones need the browser's **Local network**
  permission (Settings, Apps, Chrome, Permissions) to reach the PC.
- A push to `main` that changes `www\` republishes GitHub Pages (`.github/workflows/pages.yml`); Netlify is deployed by
  hand with the Netlify CLI.
- `node check.mjs` checks the table physics.

</details>
