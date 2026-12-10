import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { appStoreCredentials } from "./app-store-name.ts";

interface Build {
  id: string;
  attributes: { version: string; processingState: string; expired: boolean; uploadedDate: string };
  relationships: {
    betaAppReviewSubmission?: { data: { id: string } | null };
    buildBetaDetail: { data: { id: string } };
    betaGroups: { data: { id: string }[]; meta?: { paging?: { total: number } } };
  };
}
interface Included {
  id: string;
  type: string;
  attributes: {
    internalBuildState?: string;
    externalBuildState?: string;
    autoNotifyEnabled?: boolean;
    isInternalGroup?: boolean;
    betaReviewState?: string;
  };
}
interface Builds {
  data: Build[];
  included?: Included[];
  links: { next?: string };
}
const api = "https://api.appstoreconnect.apple.com/v1/";
const manual = process.argv[2] === "--check-existing";
const [build] = manual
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
const publish = !manual || process.env.TESTFLIGHT_DISTRIBUTE === "true";
class TemporaryFailure extends Error {}

async function request(path: string, method = "GET", data?: unknown) {
  const url = new URL(path, api);
  if (url.origin !== new URL(api).origin) throw new Error("Unexpected App Store Connect origin");
  const { token } = appStoreCredentials();
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: data ? JSON.stringify({ data }) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 429 || response.status >= 500) throw new TemporaryFailure();
  if (!response.ok) {
    const errors = (await response.json()).errors ?? [];
    const codes = errors
      .map((error: { code?: string }) => error.code)
      .filter((code: string) => /^[A-Z_.0-9]+$/.test(code));
    throw new Error(
      `TestFlight ${method} ${url.pathname.split("/")[2]} failed (HTTP ${response.status} ${codes.join(", ")})`,
    );
  }
  return response.status === 204 ? undefined : response.json();
}

function betaDetail(build: Build, page: Builds) {
  return page.included?.find(
    (r) => r.type === "buildBetaDetails" && r.id === build.relationships.buildBetaDetail.data?.id,
  );
}
function externalGroups(build: Build, page: Builds) {
  const relation = build.relationships.betaGroups;
  if (relation.data.length !== (relation.meta?.paging?.total ?? relation.data.length))
    throw new Error("Cannot verify the complete TestFlight group list");
  return relation.data.filter(({ id }) => {
    const group = page.included?.find((r) => r.type === "betaGroups" && r.id === id);
    if (typeof group?.attributes.isInternalGroup !== "boolean")
      throw new Error("Could not identify the beta group type");
    return !group.attributes.isInternalGroup;
  });
}
async function previousExternalGroups(query: URLSearchParams, target: Build) {
  query.delete("filter[version]");
  query.delete("filter[preReleaseVersion.version]");
  query.set("filter[expired]", "false");
  query.set("sort", "-uploadedDate");
  query.set("limit", "50");
  let next: string | undefined = `builds?${query}`;
  while (next) {
    const page: Builds = await request(next);
    for (const other of page.data) {
      if (
        other.id === target.id ||
        betaDetail(other, page)?.attributes.externalBuildState !== "IN_BETA_TESTING"
      )
        continue;
      if (Date.parse(other.attributes.uploadedDate) >= Date.parse(target.attributes.uploadedDate))
        throw new Error("A newer iOS build already serves external testers");
      const groups = externalGroups(other, page);
      if (!groups.length)
        throw new Error("The previous external build has no identifiable external tester group");
      return groups;
    }
    next = page.links.next;
  }
  return [];
}

async function setTestNotes(id: string, appId: string) {
  const { data: app } = await request(`apps/${appId}?fields[apps]=primaryLocale`);
  const locale = app.attributes.primaryLocale;
  const { data: texts } = await request(`builds/${id}/betaBuildLocalizations?limit=200`);
  const current = texts.find(
    (entry: { attributes: { locale: string } }) => entry.attributes.locale === locale,
  );
  if (current?.attributes.whatsNew?.trim()) return;
  const notes = (
    manual
      ? readFileSync(process.env.TESTFLIGHT_NOTES_FILE!, "utf8")
      : JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, "utf8")).release.body
  )?.trim();
  if (!notes || notes.length > 4000)
    throw new Error("Provide release notes of up to 4000 characters for external testers");
  const type = "betaBuildLocalizations";
  if (current)
    await request(`${type}/${current.id}`, "PATCH", {
      type,
      id: current.id,
      attributes: { whatsNew: notes },
    });
  else
    await request(type, "POST", {
      type,
      attributes: { locale, whatsNew: notes },
      relationships: { build: { data: { type: "builds", id } } },
    });
}

async function releaseRecorded() {
  const { appId } = appStoreCredentials();
  const query = new URLSearchParams({
    "filter[app]": appId,
    "filter[version]": buildNumber,
    "filter[preReleaseVersion.version]": build.appVersion,
    "filter[preReleaseVersion.platform]": "IOS",
    include: "buildBetaDetail,betaGroups,betaAppReviewSubmission",
    "fields[betaAppReviewSubmissions]": "betaReviewState",
    "fields[buildBetaDetails]": "internalBuildState,externalBuildState,autoNotifyEnabled",
    "fields[betaGroups]": "isInternalGroup",
    "limit[betaGroups]": "50",
    "fields[builds]":
      "version,uploadedDate,processingState,expired,buildBetaDetail,betaGroups,betaAppReviewSubmission",
  });
  const page: Builds = await request(`builds?${query}`);
  const target = page.data.find((row) => row.attributes.version === buildNumber);
  if (!target) return false;
  if (
    target.attributes.expired ||
    ["INVALID", "FAILED"].includes(target.attributes.processingState)
  )
    throw new Error("Apple rejected or expired the uploaded build");
  if (target.attributes.processingState !== "VALID") return false;
  const detail = betaDetail(target, page);
  if (!detail) return false;
  const { internalBuildState, externalBuildState, autoNotifyEnabled } = detail.attributes;
  console.log(
    `TestFlight build ${buildNumber}: internal ${internalBuildState}, external ${externalBuildState}`,
  );
  const groups = await previousExternalGroups(query, target);
  if (!groups.length)
    return internalBuildState === "IN_BETA_TESTING" || externalBuildState === "IN_BETA_TESTING";
  const assigned = new Set(externalGroups(target, page).map((row) => row.id));
  const missing = groups.filter((row) => !assigned.has(row.id));
  if (!missing.length && externalBuildState === "IN_BETA_TESTING") return true;
  const reviewId = target.relationships.betaAppReviewSubmission?.data?.id;
  const review = page.included?.find(
    (row) => row.type === "betaAppReviewSubmissions" && row.id === reviewId,
  )?.attributes.betaReviewState;
  if (
    !missing.length &&
    autoNotifyEnabled &&
    (review === "WAITING_FOR_REVIEW" || review === "IN_REVIEW")
  ) {
    const message = `Apple accepted build ${buildNumber} for external TestFlight review (${review}). Existing groups will receive it after approval.`;
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    return true;
  }
  if (!publish)
    throw new Error("The existing external TestFlight audience does not yet have this build");
  if (externalBuildState === "BETA_REJECTED" || externalBuildState === "REJECTED")
    throw new Error("Apple rejected external beta review");
  if (externalBuildState === "READY_FOR_BETA_SUBMISSION") await setTestNotes(target.id, appId);
  if (!autoNotifyEnabled)
    await request(`buildBetaDetails/${detail.id}`, "PATCH", {
      type: "buildBetaDetails",
      id: detail.id,
      attributes: { autoNotifyEnabled: true },
    });
  if (missing.length) {
    await request(
      `builds/${target.id}/relationships/betaGroups`,
      "POST",
      missing.map(({ id }) => ({ type: "betaGroups", id })),
    );
    console.log("Assigned the build to its existing external TestFlight groups.");
    return false;
  }
  const relation = { build: { data: { type: "builds", id: target.id } } };
  if (externalBuildState === "READY_FOR_BETA_SUBMISSION") {
    await request("betaAppReviewSubmissions", "POST", {
      type: "betaAppReviewSubmissions",
      relationships: relation,
    });
    console.log("Submitted the build for external TestFlight review.");
  }
  return false;
}

for (let attempt = 0; attempt < 60; attempt++) {
  try {
    if (await releaseRecorded()) process.exit(0);
  } catch (error) {
    if (!(error instanceof TemporaryFailure)) throw error;
  }
  await delay(30000);
}
throw new Error("Apple has not confirmed availability to the existing TestFlight audience");
