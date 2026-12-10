import { afterEach, expect, it, vi } from "vitest";

const { alert, openURL } = vi.hoisted(() => ({ alert: vi.fn(), openURL: vi.fn() }));
vi.mock("expo-application", () => ({
  applicationId: "com.rakazo.personal.fork",
  nativeBuildVersion: "14",
}));
vi.mock("react-native", () => ({
  Alert: { alert },
  Linking: { openURL },
  Platform: { OS: "android" },
}));

import { checkNativeUpdate, newerApk } from "./store-update";

const release = {
  package: "com.rakazo.personal.fork",
  versionCode: 15,
  apk: "https://downloads.saddletree.ai/releases/stirrup/update.apk",
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("compares native builds and refuses a different application or host", () => {
  expect(newerApk(release, 14)?.url).toBe(release.apk);
  expect(newerApk(release, 15)).toBeNull();
  expect(newerApk(release, 16)).toBeNull();
  expect(() => newerApk({ ...release, package: "example.app" }, 14)).toThrow();
  expect(() => newerApk({ ...release, apk: "https://example.com/app.apk" }, 14)).toThrow();
});
it("coalesces startup and manual checks and opens the verified release on request", async () => {
  const fetch = vi.fn(async () => Response.json(release));
  vi.stubGlobal("fetch", fetch);
  await Promise.all([checkNativeUpdate(false), checkNativeUpdate()]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(alert).toHaveBeenCalledOnce();
  openURL.mockResolvedValue(true);
  alert.mock.calls[0]?.[2][1].onPress();
  expect(openURL).toHaveBeenCalledWith(release.apk);
  await checkNativeUpdate(false);
  expect(alert).toHaveBeenCalledOnce();
});
it("reports an unreachable release only on a manual check", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 503 })),
  );
  await checkNativeUpdate(false);
  expect(alert).not.toHaveBeenCalled();
  await checkNativeUpdate();
  expect(alert).toHaveBeenCalledWith("Could not check for updates. Try again.");
});
