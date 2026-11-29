import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { RecordingMetadata } from "../types/simulation";
import { RecordingMetadataDetails } from "./RecordingMetadataDetails";
import {
  compareRecordingEngines,
  recordingIdentitySummary,
} from "./recordingIdentity";

// Presentation-only metadata; this does not identify a computed simulation.
const metadata: RecordingMetadata = {
  version: 1,
  engine_package_version: "0.1.0",
  engine_revision: "a".repeat(40),
  model_version: "continuous-2d-v1",
  contract_version: 1,
  frame_stride_steps: 4,
};

it("shows the recording's full identity in Details and a compact build label", () => {
  const html = renderToStaticMarkup(
    <RecordingMetadataDetails metadata={metadata} />,
  );
  for (const value of [
    metadata.engine_revision!,
    metadata.engine_package_version,
    metadata.model_version,
    "Contract version",
    "Every 4 physics steps",
  ])
    expect(html).toContain(value);
  expect(recordingIdentitySummary(metadata)).toBe(
    "Engine 0.1.0 · build aaaaaaaa",
  );
});
it("keeps missing legacy metadata distinct from a versioned build with no revision", () => {
  const legacy = renderToStaticMarkup(<RecordingMetadataDetails />);
  expect(legacy).toContain("older recording has no engine identity");
  expect(legacy).not.toContain("continuous-2d-v1");
  expect(recordingIdentitySummary()).toBe("Engine identity unavailable");
  const unknown = { ...metadata, engine_revision: null };
  expect(recordingIdentitySummary(unknown)).toBe(
    "Engine 0.1.0 · unverified build",
  );
  const html = renderToStaticMarkup(
    <RecordingMetadataDetails metadata={unknown} />,
  );
  expect(html).toContain("0.1.0");
  expect(html).toContain("did not supply a source revision");
  expect(html).not.toContain(metadata.engine_revision!);
});
it("only treats known matching engine/build/model identifiers as equivalent", () => {
  expect(compareRecordingEngines(metadata, { ...metadata })).toBe("same");
  expect(compareRecordingEngines(undefined, metadata)).toBe("unverified");
  expect(
    compareRecordingEngines(metadata, { ...metadata, engine_revision: null }),
  ).toBe("unverified");
  for (const change of [
    { engine_package_version: "0.2.0" },
    { engine_revision: "b".repeat(40) },
    { model_version: "continuous-2d-v2" },
    { contract_version: 2 },
  ])
    expect(compareRecordingEngines(metadata, { ...metadata, ...change })).toBe(
      "different",
    );
});
