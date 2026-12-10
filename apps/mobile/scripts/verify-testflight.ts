import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { appStoreCredentials } from "./app-store-name.ts";

const [build] = JSON.parse(readFileSync(process.argv[2], "utf8"));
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
        if (internalBuildState === "IN_BETA_TESTING" || externalBuildState === "IN_BETA_TESTING")
          process.exit(0);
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
