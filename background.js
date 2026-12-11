"use strict";

const api = globalThis.browser ?? globalThis.chrome;
const PROFILE_RULE_ID = 1;

async function applyProfileToTab(tabId, profile) {
  await api.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [profile],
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
    }
  });
}

async function updateUserAgentRule() {
  const { enabled = true, userAgent = "", domainOverrides = {} } =
    await api.storage.local.get(["enabled", "userAgent", "domainOverrides"]);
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
    addRules.push(makeRule(
      PROFILE_RULE_ID,
      disabledDomains.length ? { excludedRequestDomains: disabledDomains } : {}
    ));
  } else if (userAgent.trim()) {
    enabledDomains.forEach((domain, index) => {
      addRules.push(makeRule(PROFILE_RULE_ID + index, {
        requestDomains: [domain]
      }));
    });
  }

  const existingRules = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingRules.map(({ id }) => id),
    addRules
  });
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not initialize the User-Agent rule.", error);
  });
});

api.runtime.onStartup?.addListener(() => {
  updateUserAgentRule().catch((error) => {
    console.error("AntiFingerprint could not restore the User-Agent rule.", error);
  });
});
