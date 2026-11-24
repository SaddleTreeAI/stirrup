// edition-seam:A1-server
import { defaultEdition } from "@rakazo/edition-default/server";
import { resolveEdition } from "@rakazo/edition-sdk";

const registry = {
  default: defaultEdition,
};

/** Resolve after loadRootEnv() so STIRRUP_EDITION is available. */
export function getEdition() {
  return resolveEdition(process.env.STIRRUP_EDITION?.trim() || "default", registry);
}
