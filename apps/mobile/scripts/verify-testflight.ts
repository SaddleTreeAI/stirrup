import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { appStoreCredentials } from "./app-store-name.ts";

const [build] =
  process.argv[2] === "--check-existing"
    ? [
        {
          appBuildVersion: process.env.TESTFLIGHT_BUILD,
          appVersion: JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8")).expo
            .version,
        },
      ]
    : JSON.parse(readFileSync(process.argv[2], "utf8"));
const buildNumber = String(build.appBuildVersion);
if (!/^\d+$/.test(buildNumber)) throw new Error("Expected a numeric iOS build number");
for (let attempt = 0; attempt < 60; attempt++) {
  const { appId, token } = appStoreCredentials();
  const query = new URLSearchParams({
    "filter[app]": appId,
    "filter[version]": buildNumber,
    "filter[preReleaseVersion.version]": build.appVersion,
    "filter[preReleaseVersion.platform]": "IOS",
    include: "buildBetaDetail",
    "fields[buildBetaDetails]": "internalBuildState,externalBuildState",
    "fields[builds]": "version,processingState,expired,buildBetaDetail",
  });
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1/builds?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30000),
  });
  if (response.ok) {
    const { data, included } = await response.json();
    const match = data.find(
      (item: { attributes: { version: string } }) => item.attributes.version === buildNumber,
    );
    if (match?.attributes.processingState === "VALID" && !match.attributes.expired) {
      const detailId = match.relationships?.buildBetaDetail?.data?.id;
      const detail = included?.find(
        (row: { type: string; id: string }) =>
          row.type === "buildBetaDetails" && row.id === detailId,
      )?.attributes;
      if (detail) {
        const { internalBuildState, externalBuildState } = detail;
        console.log(
          `TestFlight build ${buildNumber}: internal ${internalBuildState}, external ${externalBuildState}`,
        );
        if (internalBuildState === "IN_BETA_TESTING" || externalBuildState === "IN_BETA_TESTING") {
          // An internal-only build cannot verify delivery to an existing external beta.
          if (externalBuildState !== "IN_BETA_TESTING") {
            const external = new URLSearchParams({
              "filter[app]": appId,
              "filter[preReleaseVersion.platform]": "IOS",
              "filter[expired]": "false",
              include: "buildBetaDetail",
              "fields[builds]": "version,buildBetaDetail",
              "fields[buildBetaDetails]": "externalBuildState",
              limit: "200",
            });
            let page: string | undefined =
              `https://api.appstoreconnect.apple.com/v1/builds?${external}`;
            while (page) {
              if (new URL(page).origin !== "https://api.appstoreconnect.apple.com")
                throw new Error("Unexpected App Store Connect pagination URL");
              const result = await fetch(page, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(30_000),
              });
              if (!result.ok)
                throw new Error(
                  `Could not verify the existing external beta (HTTP ${result.status})`,
                );
              const history = await result.json();
              if (
                history.included?.some(
                  (row: { type: string; attributes: { externalBuildState?: string } }) =>
                    row.type === "buildBetaDetails" &&
                    row.attributes.externalBuildState === "IN_BETA_TESTING",
                )
              )
                throw new Error("Existing external testers are still receiving an earlier build");
              page = history.links?.next;
            }
            console.log("No active earlier iOS build is in external beta testing.");
          }
          process.exit(0);
        }
      }
    }
    if (
      match?.attributes.expired ||
      ["FAILED", "INVALID"].includes(match?.attributes.processingState)
    )
      throw new Error("Apple rejected or expired the uploaded build");
  } else if (response.status !== 429 && response.status < 500) {
    throw new Error(`Could not verify TestFlight build (HTTP ${response.status})`);
  }
  await delay(30000);
}
throw new Error("TestFlight has not confirmed that the submitted build is available to testers");
