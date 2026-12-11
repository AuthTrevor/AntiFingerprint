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
  const version = userAgent.match(/(?:Chrome|Chromium)\/(\d+)/)?.[1];
  if (!version) return null;

  const platform = {
    Win32: "Windows",
    MacIntel: "macOS",
    "Linux x86_64": "Linux"
  }[profile.platform] ?? "";
  const mobile = /Android|iPhone|iPad|Mobile/i.test(userAgent);
  const brands = userAgent.includes("Edg/")
    ? [
        { brand: "Chromium", version },
        { brand: "Microsoft Edge", version },
        { brand: "Not:A-Brand", version: "99" }
      ]
    : [
        { brand: "Chromium", version },
        { brand: "Google Chrome", version },
        { brand: "Not:A-Brand", version: "99" }
      ];

  return {
    brands,
    mobile,
    platform,
    fullVersionList: brands.map(({ brand, version: major }) => ({
      brand,
      version: brand === "Not:A-Brand" ? "99.0.0.0" : `${major}.0.0.0`
    })),
    platformVersion: platform === "Windows" ? "10.0.0"
      : platform === "macOS" ? "14.0.0"
        : platform === "Linux" ? "6.8.0" : "",
    architecture: "x86",
    bitness: "64",
    model: "",
    wow64: false,
    formFactors: [mobile ? "Mobile" : "Desktop"]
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
    }
  ];
}

async function applyProfileToTab(tabId, profile) {
  const timeZone = await getSessionTimeZone();
  const clientHints = getClientHints(profile);
  await api.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [{ ...profile, timeZone, clientHints }],
    func: (settings) => {
      function override(target, property, value) {
        Object.defineProperty(target, property, {
          configurable: true,
          get: () => value
        });
      }

      const nav = Navigator.prototype;
      if (settings.userAgent) override(nav, "userAgent", settings.userAgent);
      if (settings.platform) override(nav, "platform", settings.platform);
      if (Number.isFinite(settings.cores)) {
        override(nav, "hardwareConcurrency", settings.cores);
      }
      if (Number.isFinite(settings.memory)) {
        override(nav, "deviceMemory", settings.memory);
      }
      override(nav, "maxTouchPoints", settings.touchPoints ?? 0);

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

      const timeZone = settings.timeZone;
      if (timeZone) {
        const NativeDateTimeFormat = Intl.DateTimeFormat;
        const withTimeZone = (args) => {
          const options = args[1] ?? {};
          return [
            args[0],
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
          const parts = new NativeDateTimeFormat("en-US-u-ca-gregory-nu-latn", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23"
          }).formatToParts(date);
          return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
        };
        const localGetters = {
          getFullYear: (parts) => Number(parts.year),
          getMonth: (parts) => Number(parts.month) - 1,
          getDate: (parts) => Number(parts.day),
          getDay: (parts) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
            .indexOf(parts.weekday),
          getHours: (parts) => Number(parts.hour) % 24,
          getMinutes: (parts) => Number(parts.minute),
          getSeconds: (parts) => Number(parts.second)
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
        for (const method of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
          const nativeMethod = Date.prototype[method];
          Date.prototype[method] = function (locales, options = {}) {
            return Reflect.apply(nativeMethod, this, [
              locales,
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
  const makeRule = (id, condition) => ({
    id,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [{
        header: "user-agent",
        operation: "set",
        value: userAgent.trim()
      }]
    },
    condition: {
      urlFilter: "|http",
      ...condition
    }
  });

  const addRules = [];
  if (userAgent.trim() && enabled) {
    const rule = makeRule(
      PROFILE_RULE_ID,
      disabledDomains.length ? { excludedRequestDomains: disabledDomains } : {}
    );
    rule.action.requestHeaders.push(
      ...getClientHintHeaders({ ...profile, userAgent })
    );
    addRules.push(rule);
  } else if (userAgent.trim()) {
    enabledDomains.forEach((domain, index) => {
      const rule = makeRule(PROFILE_RULE_ID + index, {
        requestDomains: [domain]
      });
      rule.action.requestHeaders.push(
        ...getClientHintHeaders({ ...profile, userAgent })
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
  if (message?.type === "get-session-time-zone") {
    getSessionTimeZone()
      .then((timeZone) => sendResponse({ timeZone }))
      .catch((error) => sendResponse({ error: String(error) }));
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
  }
});

api.runtime.onInstalled.addListener(() => {
  getSessionTimeZone().catch((error) => {
    console.error("AntiFingerprint could not select a session timezone.", error);
  });
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not initialize the User-Agent rule.", error);
  });
});

api.runtime.onStartup?.addListener(() => {
  getSessionTimeZone().catch((error) => {
    console.error("AntiFingerprint could not select a session timezone.", error);
  });
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not restore the User-Agent rule.", error);
  });
});
