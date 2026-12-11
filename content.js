"use strict";

const api = globalThis.browser ?? globalThis.chrome;

async function applyCurrentProfile() {
  const { enabled = true, domainOverrides = {}, profile = {}, userAgent = "" } =
    await api.storage.local.get(["enabled", "domainOverrides", "profile", "userAgent"]);
  const override = domainOverrides[location.origin];
  if (override === false || (override !== true && enabled === false)) return;

  const response = await api.runtime.sendMessage({
    type: "apply-profile",
    profile: { ...profile, userAgent }
  });
  if (!response?.ok) {
    console.error("AntiFingerprint could not apply the device profile.", response?.error);
  }
}

applyCurrentProfile().catch((error) => {
  console.error("AntiFingerprint could not load its settings.", error);
});
