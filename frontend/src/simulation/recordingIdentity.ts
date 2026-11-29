import type { RecordingMetadata } from "../types/simulation";

export function recordingIdentitySummary(metadata?: RecordingMetadata): string {
  if (!metadata) return "Engine identity unavailable";
  return metadata.engine_revision
    ? `Engine ${metadata.engine_package_version} · build ${metadata.engine_revision.slice(0, 8)}`
    : `Engine ${metadata.engine_package_version} · unverified build`;
}

/** Matching identifiers aid comparison; they do not establish physical model validity. */
export function compareRecordingEngines(
  before?: RecordingMetadata,
  after?: RecordingMetadata,
): "same" | "different" | "unverified" {
  if (!before || !after) return "unverified";
  if (
    before.engine_package_version !== after.engine_package_version ||
    before.model_version !== after.model_version ||
    before.contract_version !== after.contract_version ||
    (before.engine_revision &&
      after.engine_revision &&
      before.engine_revision !== after.engine_revision)
  )
    return "different";
  return before.engine_revision && after.engine_revision
    ? "same"
    : "unverified";
}
