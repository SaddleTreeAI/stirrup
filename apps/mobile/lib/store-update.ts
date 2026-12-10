import { t } from "@lingui/core/macro";
import { ANDROID_APK_URL } from "@rakazo/contracts";
import * as Application from "expo-application";
import { Alert, Linking, Platform } from "react-native";

const DOWNLOADS = "https://downloads.saddletree.ai";
const LAST_RELEASE = `${DOWNLOADS}/zapstore/stirrup/latest.json`;
const TESTFLIGHT = "itms-beta://";
const ANDROID_PACKAGE = "com.rakazo.personal.fork";

export async function openNativeUpdate(): Promise<void> {
  if (Platform.OS === "ios") {
    try {
      await Linking.openURL(TESTFLIGHT);
    } catch {
      await Linking.openURL("https://apps.apple.com/app/testflight/id899247664");
    }
    return;
  }
  await Linking.openURL(
    Application.applicationId === ANDROID_PACKAGE
      ? ANDROID_APK_URL
      : `https://play.google.com/store/apps/details?id=${encodeURIComponent(Application.applicationId ?? "")}`,
  );
}

export function newerApk(
  release: unknown,
  installed: number,
): { code: number; url: string } | null {
  if (
    !release ||
    typeof release !== "object" ||
    !("package" in release) ||
    release.package !== Application.applicationId ||
    !("versionCode" in release) ||
    typeof release.versionCode !== "number" ||
    !Number.isSafeInteger(release.versionCode) ||
    release.versionCode < 1 ||
    !Number.isSafeInteger(installed) ||
    installed < 1 ||
    !("apk" in release) ||
    typeof release.apk !== "string"
  )
    throw new Error("Invalid release");
  const url = new URL(release.apk);
  if (url.origin !== DOWNLOADS || url.username || url.password || !url.pathname.endsWith(".apk"))
    throw new Error("Invalid APK location");
  return release.versionCode > installed ? { code: release.versionCode, url: url.href } : null;
}

let lastOffered = 0;
let pending: Promise<void> | null = null;
let manualCheck = false;

export function checkNativeUpdate(manual = true): Promise<void> {
  const failed = () => Alert.alert(t`Could not check for updates. Try again.`);
  if (Platform.OS !== "android" || Application.applicationId !== ANDROID_PACKAGE) {
    return manual ? openNativeUpdate().catch(failed) : Promise.resolve();
  }
  manualCheck ||= manual;
  pending ??= (async () => {
    const response = await fetch(LAST_RELEASE, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error("Release feed unavailable");
    const update = newerApk(await response.json(), Number(Application.nativeBuildVersion));
    if (!update) {
      if (manualCheck) Alert.alert(t`Up to date`);
    } else if (manualCheck || lastOffered !== update.code) {
      lastOffered = update.code;
      Alert.alert(t`Update available`, undefined, [
        { text: t`Later`, style: "cancel" },
        {
          text: t`Update`,
          onPress: () => {
            void Linking.openURL(update.url).catch(() =>
              Alert.alert(t`Could not open the update.`),
            );
          },
        },
      ]);
    }
  })()
    .catch(() => {
      if (manualCheck) failed();
    })
    .finally(() => {
      pending = null;
      manualCheck = false;
    });
  return pending;
}
