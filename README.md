# Puckflare

Neon air hockey, one player per device, first to 7.

- **Android app:** `build-apk.cmd` builds `apk\puckflare-debug.apk`. Install it on two phones on the same Wi-Fi,
  tap play on both: they find each other (UDP beacon on port 47801, game over TCP 47802).
- **Web app, online:** https://puckflare.netlify.app or https://rockenrooster.github.io/puckflare/. Two people
  who open the same link and tap play are paired and play browser to browser (WebRTC, introduced by the free
  PeerJS broker). Any static host works the same way: publish `www\`. A push to `main` that changes `www\`
  republishes GitHub Pages (`.github/workflows/pages.yml`); Netlify is deployed by hand with the Netlify CLI.
- **Web app, on this PC's network:** `run-web.cmd` serves `www\` on port 8098 (http) and 8099 (https,
  self-signed: tap through the warning once) and prints the PC's addresses. Open that link on two phones and
  tap play on both: the server pairs whoever is waiting. Allow Node through the Windows firewall the first
  time. Android 17 phones need the browser's **Local network** permission (Settings, Apps, Chrome,
  Permissions) to reach the PC.

The host (first device) runs the physics; the other sends its finger and draws the host's snapshots.
Apps play with apps, web with web. A ping readout sits top left during a match. `node check.mjs` checks the table physics.
