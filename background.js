"use strict";

const api = globalThis.browser ?? globalThis.chrome;
const PROFILE_RULE_ID = 1;
const SESSION_TIME_ZONES = [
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
let sessionTimeZonePromise;
let proxyAuthListenerRegistered = false;

function getSessionTimeZone() {
  if (!sessionTimeZonePromise) {
    sessionTimeZonePromise = (async () => {
      const sessionStorage = api.storage.session;
      const { sessionTimeZone } = await sessionStorage.get("sessionTimeZone");
      if (sessionTimeZone) return sessionTimeZone;

      const timeZone = SESSION_TIME_ZONES[
        Math.floor(Math.random() * SESSION_TIME_ZONES.length)
      ];
      await sessionStorage.set({ sessionTimeZone: timeZone });
      return timeZone;
    })().catch((error) => {
      sessionTimeZonePromise = undefined;
      throw error;
    });
  }
  return sessionTimeZonePromise;
}

function getClientHints(profile) {
  const userAgent = profile.userAgent ?? "";
  const browserVersion = profile.browserVersion ||
    userAgent.match(/(?:Chrome|Chromium|Edg|Firefox|Version)\/([\d.]+)/)?.[1];
  const version = browserVersion?.split(".")[0];
  if (!version) return null;

  const platform = {
    Windows: "Windows",
    macOS: "macOS",
    Linux: "Linux",
    Android: "Android",
    iOS: "iOS"
  }[profile.osFamily] ?? ({
    Win32: "Windows",
    MacIntel: "macOS",
    "Linux x86_64": "Linux"
  }[profile.platform] ?? "");
  const mobile = profile.hardwareType
    ? profile.hardwareType === "Mobile"
    : /Android|iPhone|iPad|Mobile/i.test(userAgent);
  const browserFamily = profile.softwareType ||
    (userAgent.includes("Edg/") ? "Edge" : userAgent.includes("Firefox/") ? "Firefox" :
      userAgent.includes("Version/") && userAgent.includes("Safari/") ? "Safari" : "Chrome");
  const brands = browserFamily === "Edge"
    ? [
        { brand: "Chromium", version },
        { brand: "Microsoft Edge", version },
        { brand: "Not:A-Brand", version: "99" }
      ]
    : browserFamily === "Firefox" || browserFamily === "Safari"
      ? [{ brand: browserFamily, version }]
      : [
        { brand: "Chromium", version },
        { brand: "Google Chrome", version },
        { brand: "Not:A-Brand", version: "99" }
      ];
  const fullVersion = browserVersion;

  return {
    brands,
    mobile,
    platform,
    fullVersionList: brands.map(({ brand, version: major }) => ({
      brand,
      version: brand === "Not:A-Brand" ? "99.0.0.0" : fullVersion
    })),
    platformVersion: profile.osVersion || (platform === "Windows" ? "10.0.0"
      : platform === "macOS" ? "14.0.0"
        : platform === "Linux" ? "6.8.0" : ""),
    architecture: profile.architecture || "x86",
    bitness: profile.bitness || "64",
    model: "",
    wow64: false,
    formFactors: [profile.hardwareType || (mobile ? "Mobile" : "Desktop")]
  };
}

function getClientHintHeaders(profile) {
  const hints = getClientHints(profile);
  if (!hints) return [];

  return [
    {
      header: "sec-ch-ua",
      operation: "set",
      value: hints.brands
        .map(({ brand, version }) => `"${brand}";v="${version}"`)
        .join(", ")
    },
    {
      header: "sec-ch-ua-mobile",
      operation: "set",
      value: hints.mobile ? "?1" : "?0"
    },
    {
      header: "sec-ch-ua-platform",
      operation: "set",
      value: JSON.stringify(hints.platform)
    },
    {
      header: "sec-ch-ua-full-version",
      operation: "set",
      value: JSON.stringify(
        hints.fullVersionList.find(({ brand }) => brand !== "Not:A-Brand")?.version ?? ""
      )
    },
    {
      header: "sec-ch-ua-full-version-list",
      operation: "set",
      value: hints.fullVersionList
        .map(({ brand, version }) => `${JSON.stringify(brand)};v=${JSON.stringify(version)}`)
        .join(", ")
    },
    {
      header: "sec-ch-ua-platform-version",
      operation: "set",
      value: JSON.stringify(hints.platformVersion)
    },
    {
      header: "sec-ch-ua-arch",
      operation: "set",
      value: JSON.stringify(hints.architecture)
    },
    {
      header: "sec-ch-ua-bitness",
      operation: "set",
      value: JSON.stringify(hints.bitness)
    },
    {
      header: "sec-ch-ua-model",
      operation: "set",
      value: JSON.stringify(hints.model)
    },
    {
      header: "sec-ch-ua-wow64",
      operation: "set",
      value: hints.wow64 ? "?1" : "?0"
    },
    {
      header: "sec-ch-ua-form-factors",
      operation: "set",
      value: JSON.stringify(hints.formFactors)
    }
  ];
}

function getProfileUserAgent(profile, userAgent = "") {
  if (userAgent.trim()) return userAgent.trim();
  const { softwareType, browserVersion, osFamily, osVersion, architecture } = profile;
  if (!softwareType || !browserVersion || !osFamily) return "";

  const arch = architecture === "arm"
    ? (profile.bitness === "32" ? "armv7l" : "aarch64")
    : (profile.bitness === "32" ? "i686" : "x86_64");
  let platform;
  switch (osFamily) {
    case "Windows":
      platform = `Windows NT ${osVersion || "10.0"}; ${
        architecture === "arm"
          ? (profile.bitness === "32" ? "ARM" : "ARM64")
          : (profile.bitness === "32" ? "Win32; x86" : "Win64; x64")
      }`;
      break;
    case "macOS":
      platform = `Macintosh; Intel Mac OS X ${(osVersion || "14.0").replaceAll(".", "_")}`;
      break;
    case "Linux":
      platform = `X11; Linux ${arch}`;
      break;
    case "Android":
      platform = `Linux; Android ${osVersion || "14"}; ${profile.hardwareType === "Tablet" ? "Tablet" : "Mobile"}`;
      break;
    case "iOS":
      platform = `iPhone; CPU iPhone OS ${(osVersion || "17.0").replaceAll(".", "_")} like Mac OS X`;
      break;
    default:
      return "";
  }

  if (softwareType === "Firefox") {
    return `Mozilla/5.0 (${platform}; rv:${browserVersion}) Gecko/20100101 Firefox/${browserVersion}`;
  }
  if (softwareType === "Safari") {
    return `Mozilla/5.0 (${platform}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${browserVersion} Safari/605.1.15`;
  }

  const chromium = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`;
  return softwareType === "Edge" ? `${chromium} Edg/${browserVersion}` : chromium;
}

function isFirefoxApi() {
  return typeof api.runtime.getBrowserInfo === "function";
}

function getProxySettings() {
  if (isFirefoxApi()) {
    return api.proxy.settings.get({ incognito: false });
  }
  return new Promise((resolve, reject) => {
    api.proxy.settings.get({ incognito: false }, (settings) => {
      const error = api.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(settings);
    });
  });
}

function setProxySettings(value) {
  const details = isFirefoxApi() ? { value } : { value, scope: "regular" };
  if (isFirefoxApi()) return api.proxy.settings.set(details);
  return new Promise((resolve, reject) => {
    api.proxy.settings.set(details, () => {
      const error = api.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

function getProxyValue(proxy) {
  const { host, port, protocol, bypassList = [] } = proxy;
  if (!host || /[\s/@?#]/.test(host) ||
      !Number.isInteger(port) || port < 1 || port > 65535 ||
      !["http", "https", "socks5"].includes(protocol)) {
    throw new Error("The proxy host, protocol, or port is invalid.");
  }
  if (protocol === "https" && isFirefoxApi()) {
    throw new Error("Firefox does not support HTTPS proxy transport; choose HTTP or SOCKS5.");
  }

  if (isFirefoxApi()) {
    if (protocol === "socks5") {
      return {
        proxyType: "manual",
        socks: host,
        socksPort: port,
        socksVersion: 5,
        proxyDNS: true,
        passthrough: bypassList.join(",")
      };
    }
    return {
      proxyType: "manual",
      http: host,
      httpPort: port,
      ssl: host,
      sslPort: port,
      ftp: host,
      ftpPort: port,
      passthrough: bypassList.join(",")
    };
  }

  return {
    mode: "fixed_servers",
    rules: {
      singleProxy: { scheme: protocol, host, port },
      bypassList
    }
  };
}

async function getProxyAuthResponse(details) {
  if (!details.isProxy || !details.challenger) return {};
  const { proxy = {} } = await api.storage.local.get("proxy");
  if (!proxy.enabled || !proxy.username || !proxy.password) return {};
  const matchesHost = proxy.host.toLowerCase().replace(/^\[|\]$/g, "") ===
    details.challenger.host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!matchesHost || Number(proxy.port) !== Number(details.challenger.port)) return {};
  return {
    authCredentials: {
      username: proxy.username,
      password: proxy.password
    }
  };
}

async function registerProxyAuthListener() {
  if (proxyAuthListenerRegistered) return;
  if (!api.webRequest?.onAuthRequired) {
    throw new Error("This browser does not support proxy authentication in extensions.");
  }
  const permissions = isFirefoxApi()
    ? ["webRequest", "webRequestBlocking"]
    : ["webRequest", "webRequestAuthProvider"];
  if (!await api.permissions.contains({ permissions })) {
    throw new Error("Proxy authentication permission has not been granted.");
  }

  const filter = { urls: ["<all_urls>"] };
  if (isFirefoxApi()) {
    api.webRequest.onAuthRequired.addListener(
      async (details) => {
        try {
          return await getProxyAuthResponse(details);
        } catch (error) {
          console.error("AntiFingerprint could not read proxy authentication settings.", error);
          return {};
        }
      },
      filter,
      ["asyncBlocking"]
    );
  } else {
    api.webRequest.onAuthRequired.addListener((details, callback) => {
      getProxyAuthResponse(details).then(callback).catch((error) => {
        console.error("AntiFingerprint could not read proxy authentication settings.", error);
        callback({});
      });
      return true;
    }, filter, ["asyncBlocking"]);
  }
  proxyAuthListenerRegistered = true;
}

async function configureProxy() {
  if (!api.proxy?.settings) {
    throw new Error("This browser does not provide the extension proxy API.");
  }
  const { proxy = {}, proxyPreviousSettings } =
    await api.storage.local.get(["proxy", "proxyPreviousSettings"]);

  if (!proxy.enabled) {
    if (proxyPreviousSettings) {
      await setProxySettings(proxyPreviousSettings);
      await api.storage.local.remove("proxyPreviousSettings");
    }
    return;
  }

  const proxyValue = getProxyValue(proxy);
  if ((proxy.username && !proxy.password) || (!proxy.username && proxy.password)) {
    throw new Error("Enter both proxy credentials or leave both blank.");
  }
  if (proxy.username) await registerProxyAuthListener();

  if (!proxyPreviousSettings) {
    const currentSettings = await getProxySettings();
    if (!currentSettings || currentSettings.value === undefined) {
      throw new Error("Could not read the current browser proxy setting.");
    }
    if (["not_controllable", "controlled_by_other_extensions", "controlled_by_policy"]
      .includes(currentSettings.levelOfControl)) {
      throw new Error("Another extension or browser policy controls proxy settings.");
    }
    await api.storage.local.set({ proxyPreviousSettings: currentSettings.value });
  }
  await setProxySettings(proxyValue);
}

async function applyProfileToTab(tabId, profile) {
  const timeZone = await getSessionTimeZone();
  const resolvedProfile = {
    ...profile,
    userAgent: getProfileUserAgent(profile, profile.userAgent ?? "")
  };
  const clientHints = getClientHints(resolvedProfile);
  await api.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [{ ...resolvedProfile, timeZone, clientHints }],
    func: (settings) => {
      function override(target, property, value) {
        Object.defineProperty(target, property, {
          configurable: true,
          get: () => value
        });
      }

      const nav = Navigator.prototype;
      if (settings.userAgent) {
        override(nav, "userAgent", settings.userAgent);
        override(nav, "appVersion", settings.userAgent.replace(/^Mozilla\//, ""));
        const oscpu = settings.userAgent.match(/^Mozilla\/5\.0 \(([^)]+)\)/)?.[1]
          ?.replace(/; rv:.*$/, "");
        if (oscpu && "oscpu" in nav) override(nav, "oscpu", oscpu);
      }
      const defaultPlatform = {
        Windows: "Win32",
        macOS: "MacIntel",
        Linux: settings.architecture === "arm" ? "Linux armv8l" : "Linux x86_64",
        Android: "Android",
        iOS: "iPhone"
      }[settings.osFamily];
      if (settings.platform || defaultPlatform) {
        override(nav, "platform", settings.platform || defaultPlatform);
      }
      const browserVendor = {
        Chrome: "Google Inc.",
        Edge: "Google Inc.",
        Safari: "Apple Computer, Inc.",
        Firefox: ""
      }[settings.softwareType];
      if (settings.vendor || browserVendor !== undefined) {
        override(nav, "vendor", settings.vendor ?? browserVendor);
      }
      if (settings.layoutEngine) override(nav, "product", settings.layoutEngine);
      if (settings.languages?.length) {
        const languages = Object.freeze([...settings.languages]);
        override(nav, "languages", languages);
        override(nav, "language", languages[0]);
      }
      if (Number.isFinite(settings.cores)) {
        override(nav, "hardwareConcurrency", settings.cores);
      }
      if (Number.isFinite(settings.memory)) {
        override(nav, "deviceMemory", settings.memory);
      }
      const defaultTouchPoints = ["Mobile", "Tablet"].includes(settings.hardwareType) ? 5 : 0;
      override(nav, "maxTouchPoints", settings.touchPoints ?? defaultTouchPoints);

      if (Number.isFinite(settings.devicePixelRatio)) {
        override(Window.prototype, "devicePixelRatio", settings.devicePixelRatio);
      }

      if (settings.clientHints && "userAgentData" in nav) {
        const hints = settings.clientHints;
        const lowEntropy = {
          brands: hints.brands,
          mobile: hints.mobile,
          platform: hints.platform,
          toJSON() {
            return {
              brands: this.brands,
              mobile: this.mobile,
              platform: this.platform
            };
          },
          async getHighEntropyValues(requestedHints) {
            const available = {
              architecture: hints.architecture,
              bitness: hints.bitness,
              brands: hints.brands,
              fullVersionList: hints.fullVersionList,
              mobile: hints.mobile,
              model: hints.model,
              platform: hints.platform,
              platformVersion: hints.platformVersion,
              uaFullVersion: hints.fullVersionList.find(
                ({ brand }) => brand !== "Not:A-Brand"
              )?.version ?? "",
              wow64: hints.wow64,
              formFactors: hints.formFactors
            };
            return Object.fromEntries(
              requestedHints
                .filter((name) => name in available)
                .map((name) => [name, available[name]])
            );
          }
        };
        try {
          override(nav, "userAgentData", Object.freeze(lowEntropy));
        } catch (_) {}
      }

      if (Number.isFinite(settings.screenWidth)) {
        override(Screen.prototype, "width", settings.screenWidth);
        override(Screen.prototype, "availWidth", settings.screenWidth);
      }
      if (Number.isFinite(settings.screenHeight)) {
        override(Screen.prototype, "height", settings.screenHeight);
      }
      if (Number.isFinite(settings.availableHeight)) {
        override(Screen.prototype, "availHeight", settings.availableHeight);
      }
      if (Number.isFinite(settings.colorDepth)) {
        override(Screen.prototype, "colorDepth", settings.colorDepth);
        override(Screen.prototype, "pixelDepth", settings.colorDepth);
      }

      if (settings.webglVendor || settings.webglRenderer) {
        const patchWebGL = (constructor) => {
          const prototype = constructor?.prototype;
          const nativeGetParameter = prototype?.getParameter;
          if (typeof nativeGetParameter !== "function") return;
          Object.defineProperty(prototype, "getParameter", {
            configurable: true,
            writable: true,
            value(parameter) {
              if (parameter === 0x1f00 || parameter === 0x9245) {
                return settings.webglVendor || Reflect.apply(nativeGetParameter, this, [parameter]);
              }
              if (parameter === 0x1f01 || parameter === 0x9246) {
                return settings.webglRenderer || Reflect.apply(nativeGetParameter, this, [parameter]);
              }
              return Reflect.apply(nativeGetParameter, this, [parameter]);
            }
          });
        };
        patchWebGL(globalThis.WebGLRenderingContext);
        patchWebGL(globalThis.WebGL2RenderingContext);
      }

      const timeZone = settings.timeZone;
      if (timeZone) {
        const NativeDateTimeFormat = Intl.DateTimeFormat;
        const configuredLocales = settings.languages?.length ? settings.languages : undefined;
        const withTimeZone = (args) => {
          const options = args[1] ?? {};
          return [
            args[0] ?? configuredLocales,
            { ...options, timeZone: options.timeZone ?? timeZone }
          ];
        };
        Intl.DateTimeFormat = new Proxy(NativeDateTimeFormat, {
          apply(target, thisArg, args) {
            return Reflect.apply(target, thisArg, withTimeZone(args));
          },
          construct(target, args, newTarget) {
            return Reflect.construct(target, withTimeZone(args), newTarget);
          }
        });

        const getLocalParts = (date) => {
          if (!Number.isFinite(Date.prototype.getTime.call(date))) return null;
          const parts = new NativeDateTimeFormat("en-US-u-ca-gregory-nu-latn", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
            timeZoneName: "long"
          }).formatToParts(date);
          return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
        };
        const localGetters = {
          getFullYear: (parts) => parts ? Number(parts.year) : NaN,
          getMonth: (parts) => parts ? Number(parts.month) - 1 : NaN,
          getDate: (parts) => parts ? Number(parts.day) : NaN,
          getDay: (parts) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
            .indexOf(parts?.weekday),
          getHours: (parts) => parts ? Number(parts.hour) % 24 : NaN,
          getMinutes: (parts) => parts ? Number(parts.minute) : NaN,
          getSeconds: (parts) => parts ? Number(parts.second) : NaN
        };
        for (const [method, getValue] of Object.entries(localGetters)) {
          Date.prototype[method] = function () {
            const parts = getLocalParts(this);
            return getValue(parts);
          };
        }
        Date.prototype.getMilliseconds = function () {
          return this.getUTCMilliseconds();
        };
        Date.prototype.getYear = function () {
          return this.getFullYear() - 1900;
        };
        Date.prototype.getTimezoneOffset = function () {
          const parts = getLocalParts(this);
          if (!parts) return NaN;
          const localAsUtc = Date.UTC(
            Number(parts.year),
            Number(parts.month) - 1,
            Number(parts.day),
            Number(parts.hour) % 24,
            Number(parts.minute),
            Number(parts.second),
            this.getUTCMilliseconds()
          );
          return (this.getTime() - localAsUtc) / 60000;
        };
        const getDateStringParts = (date) => {
          const parts = getLocalParts(date);
          if (!parts) return null;
          const month = new NativeDateTimeFormat("en-US", {
            timeZone,
            month: "short"
          }).format(date);
          const offset = Date.prototype.getTimezoneOffset.call(date);
          const offsetSign = offset > 0 ? "-" : "+";
          const offsetHours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
          const offsetMinutes = String(Math.abs(offset) % 60).padStart(2, "0");
          return {
            date: `${parts.weekday} ${month} ${parts.day} ${parts.year}`,
            time: `${parts.hour}:${parts.minute}:${parts.second}`,
            zone: `GMT${offsetSign}${offsetHours}${offsetMinutes} (${parts.timeZoneName})`
          };
        };
        Date.prototype.toDateString = function () {
          return getDateStringParts(this)?.date ?? "Invalid Date";
        };
        Date.prototype.toTimeString = function () {
          const parts = getDateStringParts(this);
          return parts ? `${parts.time} ${parts.zone}` : "Invalid Date";
        };
        Date.prototype.toString = function () {
          const parts = getDateStringParts(this);
          return parts ? `${parts.date} ${parts.time} ${parts.zone}` : "Invalid Date";
        };
        for (const method of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
          const nativeMethod = Date.prototype[method];
          Date.prototype[method] = function (locales, options = {}) {
            return Reflect.apply(nativeMethod, this, [
              locales ?? configuredLocales,
              { ...options, timeZone: options.timeZone ?? timeZone }
            ]);
          };
        }
      }
    }
  });
}

async function updateUserAgentRule() {
  const { enabled = true, userAgent = "", domainOverrides = {}, profile = {} } =
    await api.storage.local.get(["enabled", "userAgent", "domainOverrides", "profile"]);
  const domainsFor = (enabledValue) => [...new Set(
    Object.entries(domainOverrides)
      .filter(([, siteEnabled]) => siteEnabled === enabledValue)
      .map(([origin]) => {
        try {
          return new URL(origin).hostname;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
  )];

  const disabledDomains = domainsFor(false);
  const enabledDomains = domainsFor(true);
  const effectiveUserAgent = getProfileUserAgent(profile, userAgent);
  const makeRule = (id, condition) => ({
    id,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [{
        header: "user-agent",
        operation: "set",
        value: effectiveUserAgent
      }]
    },
    condition: {
      urlFilter: "|http",
      ...condition
    }
  });

  const addRules = [];
  if (effectiveUserAgent && enabled) {
    const rule = makeRule(
      PROFILE_RULE_ID,
      disabledDomains.length ? { excludedRequestDomains: disabledDomains } : {}
    );
    rule.action.requestHeaders.push(
      ...getClientHintHeaders({ ...profile, userAgent: effectiveUserAgent })
    );
    addRules.push(rule);
  } else if (effectiveUserAgent) {
    enabledDomains.forEach((domain, index) => {
      const rule = makeRule(PROFILE_RULE_ID + index, {
        requestDomains: [domain]
      });
      rule.action.requestHeaders.push(
        ...getClientHintHeaders({ ...profile, userAgent: effectiveUserAgent })
      );
      addRules.push(rule);
    });
  }

  const existingRules = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingRules.map(({ id }) => id),
    addRules
  });
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "configure-proxy") {
    configureProxy()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error.message ?? error) }));
    return true;
  }
  if (message?.type !== "apply-profile" || !sender.tab?.id) return;

  applyProfileToTab(sender.tab.id, message.profile ?? {})
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: String(error) }));
  return true;
});

api.storage.onChanged.addListener((_changes, areaName) => {
  if (areaName === "local") {
    updateUserAgentRule().catch((error) => {
      console.error("AntiFingerprint could not update the User-Agent rule.", error);
    });
  } else if (areaName === "session" && _changes.sessionTimeZone?.newValue) {
    sessionTimeZonePromise = Promise.resolve(_changes.sessionTimeZone.newValue);
  }
});

api.runtime.onInstalled.addListener(() => {
  getSessionTimeZone().catch((error) => {
    console.error("AntiFingerprint could not select a session timezone.", error);
  });
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not initialize the User-Agent rule.", error);
  });
  configureProxy().catch((error) => {
    console.error("AntiFingerprint could not restore the browser proxy setting.", error);
  });
});

api.runtime.onStartup?.addListener(() => {
  getSessionTimeZone().catch((error) => {
    console.error("AntiFingerprint could not select a session timezone.", error);
  });
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not restore the User-Agent rule.", error);
  });
  configureProxy().catch((error) => {
    console.error("AntiFingerprint could not restore the browser proxy setting.", error);
  });
});
