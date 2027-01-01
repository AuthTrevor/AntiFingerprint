"use strict";

const browserApi = globalThis.browser ?? globalThis.chrome;
const storage = browserApi.storage;
const fields = {
  softwareType: document.querySelector("#software-type"),
  browserVersion: document.querySelector("#browser-version"),
  osFamily: document.querySelector("#os-family"),
  osVersion: document.querySelector("#os-version"),
  hardwareType: document.querySelector("#hardware-type"),
  architecture: document.querySelector("#architecture"),
  bitness: document.querySelector("#bitness"),
  layoutEngine: document.querySelector("#layout-engine"),
  platform: document.querySelector("#platform"),
  vendor: document.querySelector("#vendor"),
  touchPoints: document.querySelector("#touch-points"),
  devicePixelRatio: document.querySelector("#device-pixel-ratio"),
  languages: document.querySelector("#languages"),
  webglVendor: document.querySelector("#webgl-vendor"),
  webglRenderer: document.querySelector("#webgl-renderer")
};
const userAgentInput = document.querySelector("#user-agent");
const timeZoneInput = document.querySelector("#time-zone");
const proxyEnabledInput = document.querySelector("#proxy-enabled");
const proxyProtocolInput = document.querySelector("#proxy-protocol");
const proxyHostInput = document.querySelector("#proxy-host");
const proxyPortInput = document.querySelector("#proxy-port");
const proxyBypassInput = document.querySelector("#proxy-bypass");
const proxyUsernameInput = document.querySelector("#proxy-username");
const proxyPasswordInput = document.querySelector("#proxy-password");
const proxyCompatibilityText = document.querySelector("#proxy-compatibility");
const statusText = document.querySelector("#status");
let currentProfile = {};

function setField(name, value) {
  fields[name].value = value ?? "";
}

function readProfile() {
  const profile = {};
  for (const [name, field] of Object.entries(fields)) {
    const value = field.value.trim();
    if (value) profile[name] = value;
  }

  if (fields.touchPoints.value !== "") {
    profile.touchPoints = Number(fields.touchPoints.value);
  }
  if (fields.devicePixelRatio.value !== "") {
    profile.devicePixelRatio = Number(fields.devicePixelRatio.value);
  }
  if (fields.languages.value.trim()) {
    profile.languages = fields.languages.value.split(",").map((language) => language.trim());
  }
  return profile;
}

function validateProfile(profile) {
  if (profile.browserVersion && !/^\d+(?:\.\d+){0,3}$/.test(profile.browserVersion)) {
    return "Browser version must contain one to four numeric components.";
  }
  if (profile.osVersion && !/^[\w.-]+$/.test(profile.osVersion)) {
    return "Operating system version may contain letters, numbers, dots, underscores, and hyphens.";
  }
  if (profile.touchPoints !== undefined &&
      (!Number.isInteger(profile.touchPoints) || profile.touchPoints < 0 || profile.touchPoints > 20)) {
    return "Maximum touch points must be a whole number from 0 to 20.";
  }
  if (profile.devicePixelRatio !== undefined &&
      (!Number.isFinite(profile.devicePixelRatio) || profile.devicePixelRatio < 0.25 || profile.devicePixelRatio > 8)) {
    return "Device pixel ratio must be between 0.25 and 8.";
  }
  if (profile.languages?.length) {
    try {
      profile.languages = Intl.getCanonicalLocales(profile.languages);
    } catch {
      return "Enter valid language tags separated by commas.";
    }
    if (!profile.languages.length) return "Enter at least one configured language.";
  }
  if (profile.softwareType && !profile.browserVersion && !userAgentInput.value.trim()) {
    return "Enter a full browser version or provide a custom User-Agent.";
  }
  if (profile.browserVersion && !profile.softwareType && !userAgentInput.value.trim()) {
    return "Select a software type to use the configured browser version.";
  }
  if (profile.softwareType && profile.browserVersion && !profile.osFamily &&
      !userAgentInput.value.trim()) {
    return "Select an operating system to generate a matching User-Agent.";
  }
  if (profile.softwareType === "Safari" && !["macOS", "iOS"].includes(profile.osFamily)) {
    return "Safari profiles require macOS or iOS.";
  }
  return null;
}

async function init() {
  const { profile = {}, userAgent = "", proxy = {} } =
    await storage.local.get(["profile", "userAgent", "proxy"]);
  currentProfile = profile;
  for (const [name, field] of Object.entries(fields)) {
    const value = profile[name];
    if (name === "languages" && Array.isArray(value)) {
      field.value = value.join(", ");
    } else {
      setField(name, value);
    }
  }
  userAgentInput.value = userAgent;

  proxyEnabledInput.checked = proxy.enabled === true;
  proxyProtocolInput.value = proxy.protocol || "http";
  proxyHostInput.value = proxy.host || "";
  proxyPortInput.value = proxy.port || "";
  proxyBypassInput.value = (proxy.bypassList || ["localhost", "127.0.0.1", "::1"]).join(", ");
  proxyUsernameInput.value = proxy.username || "";
  proxyPasswordInput.value = proxy.password || "";
  if (typeof browserApi.runtime.getBrowserInfo === "function") {
    const httpsOption = [...proxyProtocolInput.options].find(({ value }) => value === "https");
    if (httpsOption) httpsOption.disabled = true;
    proxyCompatibilityText.textContent =
      "Firefox proxy settings do not support HTTPS proxy transport; HTTP proxies can still carry HTTPS site traffic.";
  } else {
    proxyCompatibilityText.textContent =
      "HTTPS proxy transport and SOCKS5 support depend on the browser and proxy server.";
  }

  const { sessionTimeZone } = await storage.session.get("sessionTimeZone");
  if (sessionTimeZone && [...timeZoneInput.options].some(({ value }) => value === sessionTimeZone)) {
    timeZoneInput.value = sessionTimeZone;
  }
}

function readProxyConfig() {
  const bypassList = proxyBypassInput.value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return {
    enabled: proxyEnabledInput.checked,
    protocol: proxyProtocolInput.value,
    host: proxyHostInput.value.trim(),
    port: Number(proxyPortInput.value),
    bypassList,
    username: proxyUsernameInput.value,
    password: proxyPasswordInput.value
  };
}

function validateProxyConfig(proxy) {
  if (!proxy.enabled) return null;
  if (!proxy.host || /[\s/@?#]/.test(proxy.host)) {
    return "Enter a proxy host only, without a scheme, path, or credentials.";
  }
  if (!Number.isInteger(proxy.port) || proxy.port < 1 || proxy.port > 65535) {
    return "Proxy port must be a whole number from 1 to 65535.";
  }
  if (proxy.username.length > 256 || proxy.password.length > 512 ||
      /[\r\n]/.test(proxy.username) || /[\r\n]/.test(proxy.password)) {
    return "Proxy credentials are too long or contain line breaks.";
  }
  if ((proxy.username && !proxy.password) || (!proxy.username && proxy.password)) {
    return "Enter both a proxy username and password, or leave both blank.";
  }
  if (proxy.bypassList.length > 100 ||
      proxy.bypassList.some((item) => /[\r\n]/.test(item))) {
    return "The proxy bypass list is invalid or too long.";
  }
  if (proxy.protocol === "https" && typeof browserApi.runtime.getBrowserInfo === "function") {
    return "HTTPS proxy transport is not supported by Firefox. Choose HTTP or SOCKS5.";
  }
  return null;
}

async function requestProxyAuthPermission(proxy) {
  if (!proxy.enabled || !proxy.username) return true;
  const permissions = typeof browserApi.runtime.getBrowserInfo === "function"
    ? ["webRequest", "webRequestBlocking"]
    : ["webRequest", "webRequestAuthProvider"];
  return browserApi.permissions.request({ permissions });
}

document.querySelector("#options-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const editedProfile = readProfile();
  const proxy = readProxyConfig();
  const userAgent = userAgentInput.value.trim();
  if (userAgent.length > 512 || /[\r\n]/.test(userAgent)) {
    statusText.textContent = "User-Agent must be 512 characters or fewer and contain no line breaks.";
    return;
  }
  const profile = { ...currentProfile, ...editedProfile };
  for (const name of Object.keys(fields)) {
    if (!(name in editedProfile)) delete profile[name];
  }
  const validationError = validateProfile(profile);
  const proxyValidationError = validateProxyConfig(proxy);
  if (validationError || proxyValidationError) {
    statusText.textContent = validationError || proxyValidationError;
    return;
  }

  try {
    const authPermissionGranted = await requestProxyAuthPermission(proxy);
    if (!authPermissionGranted) {
      statusText.textContent = "Proxy authentication permission was not granted; the proxy was not enabled.";
      return;
    }
    await storage.local.set({ profile, userAgent, proxy });
    await storage.session.set({ sessionTimeZone: timeZoneInput.value });
    const response = await browserApi.runtime.sendMessage({ type: "configure-proxy" });
    if (!response?.ok) {
      statusText.textContent = `Profile saved, but the proxy could not be configured: ${response?.error ?? "unknown error"}`;
      return;
    }
    statusText.textContent = "Options saved. Reload pages to apply the profile.";
  } catch (error) {
    statusText.textContent = `Could not save options: ${error.message}`;
  }
});

init().catch((error) => {
  statusText.textContent = `Could not load options: ${error.message}`;
+});
