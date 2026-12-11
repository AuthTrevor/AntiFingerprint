# AntiFingerprint

AntiFingerprint lets users set a custom User-Agent and generate a consistent
device profile with chosen platform, CPU core count, memory, and screen size.

## Supported browsers

- Chrome and Chromium-based browsers
- Firefox

## Features

- Overrides the User-Agent request header and `navigator.userAgent`
- Aligns Chromium's low-entropy User-Agent Client Hints with a custom Chromium UA
- Overrides selected platform, CPU, memory, and screen properties
- Randomizes a timezone once per browser session for `Intl.DateTimeFormat` and
  common `Date` getters
- Randomizes a profile on demand and keeps it stable until changed
- Allows global protection and per-origin overrides

## Installation

### Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this repository folder.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on**.
3. Select `manifest.json` in this repository folder.

Reload a page after changing the protection setting. Per-origin settings apply
to the page origin (scheme, host, and port).

The extension cannot change the computer's actual hardware or network identity.
Timezone and Client Hints overrides are partial: browser internals, other
fingerprinting APIs, and network information can still expose details. The
timezone override does not change the operating system's timezone. These
settings do not provide anonymity or change your IP address. Inconsistent
settings can reduce compatibility or make a profile more unique.
