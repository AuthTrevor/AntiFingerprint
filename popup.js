"use strict";

const browserApi = globalThis.browser ?? globalThis.chrome;
const storage = browserApi.storage;

const enabledInput = document.querySelector("#enabled");
const siteText = document.querySelector("#site");
const timeZoneText = document.querySelector("#session-time-zone");
const toggleSiteButton = document.querySelector("#toggle-site");
const userAgentInput = document.querySelector("#user-agent");
const platformInput = document.querySelector("#platform");
const coresInput = document.querySelector("#cores");
const memoryInput = document.querySelector("#memory");
const screenWidthInput = document.querySelector("#screen-width");
const screenHeightInput = document.querySelector("#screen-height");
const statusText = document.querySelector("#status");
const openOptionsButton = document.querySelector("#open-options");

let currentOrigin = null;
let domainOverrides = {};
let globalEnabled = true;
let currentProfile;

const defaultProfile = {
  platform: "Win32",
  cores: 8,
  memory: 8,
  touchPoints: 0,
  screenWidth: 1920,
  screenHeight: 1080,
  availableHeight: 1040,
  colorDepth: 24
};

const sessionTimeZones = [
  "UTC",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/Berlin",
  "Europe/London",
  "Asia/Tokyo",
  "Australia/Sydney"
];

openOptionsButton.addEventListener("click", async () => {
  try {
    if (typeof browserApi.runtime.openOptionsPage === "function") {
      await browserApi.runtime.openOptionsPage();
      return;
    }

    throw new Error("Options page API is unavailable.");
  } catch (error) {
    try {
      await browserApi.tabs.create({
        url: browserApi.runtime.getURL("options.html")
      });
    } catch (fallbackError) {
      statusText.textContent =
        `Could not open options: ${fallbackError.message || error.message}`;
    }
  }
});

function randomItem(values) {
  return values[Math.floor(Math.random() * values.length)];
}

async function getSessionTimeZone() {
  const sessionStorage = storage.session;

  if (!sessionStorage) {
    throw new Error("This browser does not support extension session storage.");
  }

  const { sessionTimeZone } = await sessionStorage.get("sessionTimeZone");

  if (sessionTimeZone) {
    return sessionTimeZone;
  }

  const timeZone = randomItem(sessionTimeZones);
  await sessionStorage.set({ sessionTimeZone: timeZone });

  return timeZone;
}

async function init() {
  const settings = await storage.local.get([
    "enabled",
    "domainOverrides",
    "profile",
    "userAgent"
  ]);

  globalEnabled = settings.enabled !== false;
  domainOverrides = settings.domainOverrides ?? {};

  enabledInput.checked = globalEnabled;
  userAgentInput.value = settings.userAgent ?? "";

  try {
    const timeZone = await getSessionTimeZone();
    timeZoneText.textContent = `Session timezone: ${timeZone}`;
  } catch (error) {
    timeZoneText.textContent =
      `Session timezone unavailable: ${error.message}`;
  }

  const profile = { ...defaultProfile, ...settings.profile };
  currentProfile = profile;

  platformInput.value = profile.platform;
  coresInput.value = profile.cores;
  memoryInput.value = profile.memory;
  screenWidthInput.value = profile.screenWidth;
  screenHeightInput.value = profile.screenHeight;

  const [tab] = await browserApi.tabs.query({
    active: true,
    currentWindow: true
  });

  try {
    currentOrigin = tab?.url ? new URL(tab.url).origin : null;
  } catch {
    currentOrigin = null;
  }

  if (!currentOrigin || currentOrigin === "null") {
    siteText.textContent = "No supported site";
    toggleSiteButton.disabled = true;
    return;
  }

  siteText.textContent = currentOrigin;

  const supportedSite = /^https?:/.test(tab.url);
  toggleSiteButton.disabled = !supportedSite;

  const override = domainOverrides[currentOrigin];
  toggleSiteButton.textContent =
    override === false ? "Enable for this site" : "Disable for this site";
}

enabledInput.addEventListener("change", async () => {
  globalEnabled = enabledInput.checked;
  await storage.local.set({ enabled: globalEnabled });
});

toggleSiteButton.addEventListener("click", async () => {
  if (!currentOrigin) {
    return;
  }

  const override = domainOverrides[currentOrigin];
  const currentlyEnabled =
    override === undefined ? globalEnabled : override;

  domainOverrides[currentOrigin] = !currentlyEnabled;
  await storage.local.set({ domainOverrides });

  toggleSiteButton.textContent =
    currentlyEnabled ? "Enable for this site" : "Disable for this site";
});

document.querySelector("#randomize").addEventListener("click", () => {
  const dimensions = randomItem([
    [1366, 768],
    [1440, 900],
    [1536, 864],
    [1920, 1080],
    [2560, 1440],
    [2880, 1800]
  ]);

  platformInput.value = randomItem(["Win32", "MacIntel", "Linux x86_64"]);
  coresInput.value = randomItem([4, 6, 8, 12, 16]);
  memoryInput.value = randomItem([4, 8, 16, 32]);
  screenWidthInput.value = dimensions[0];
  screenHeightInput.value = dimensions[1];

  statusText.textContent = "Generated a profile. Save and apply to use it.";
});

document.querySelector("#save").addEventListener("click", async () => {
  const userAgent = userAgentInput.value.trim();

  if (userAgent.length > 512 || /[\r\n]/.test(userAgent)) {
    statusText.textContent =
      "User-Agent must be 512 characters or fewer and contain no line breaks.";
    return;
  }

  const values = {
    cores: Number(coresInput.value),
    memory: Number(memoryInput.value),
    screenWidth: Number(screenWidthInput.value),
    screenHeight: Number(screenHeightInput.value)
  };

  if (
    !Number.isInteger(values.cores) ||
    values.cores < 1 ||
    values.cores > 32 ||
    !Number.isInteger(values.memory) ||
    values.memory < 1 ||
    values.memory > 64 ||
    !Number.isInteger(values.screenWidth) ||
    values.screenWidth < 800 ||
    values.screenWidth > 7680 ||
    !Number.isInteger(values.screenHeight) ||
    values.screenHeight < 600 ||
    values.screenHeight > 4320
  ) {
    statusText.textContent = "Enter valid CPU, memory, and screen values.";
    return;
  }

  const profile = {
    ...currentProfile,
    ...defaultProfile,
    platform: platformInput.value,
    ...values,
    availableHeight: Math.max(600, values.screenHeight - 40)
  };

  try {
    await storage.local.set({
      enabled: enabledInput.checked,
      profile,
      userAgent
    });

    statusText.textContent =
      "Settings saved. Reload the page to apply them.";
  } catch (error) {
    statusText.textContent = `Could not save settings: ${error.message}`;
  }
});

init().catch((error) => {
  statusText.textContent = `Could not load popup settings: ${error.message}`;
});
