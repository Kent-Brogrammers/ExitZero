import { expect, it } from "vitest";
import { comparisonContext } from "./comparison";
import {
  syntheticBuilding,
  syntheticResult,
} from "../simulation/playback.fixture";
import type { RecordingMetadata } from "../types/simulation";

const metadata: RecordingMetadata = {
  version: 1,
  engine_package_version: "0.1.0",
  engine_revision: "a".repeat(40),
  model_version: "continuous-2d-v1",
  contract_version: 1,
  frame_stride_steps: 1,
};

it("compares layout changes only under matching starting conditions and discloses incompatible experiments", () => {
  const before = {
    building: syntheticBuilding,
    result: { ...syntheticResult, recording_metadata: metadata },
    source: "computed" as const,
  };
  const changed = structuredClone(syntheticBuilding);
  changed.exits[0]!.width += 0.5;
  const controlled = comparisonContext(before, changed, before.result);
  expect(controlled.differences).toEqual([]);
  expect(controlled.changes.join()).toContain("→");
  changed.seed += 1;
  changed.disaster = { kind: "fire", center: { x: 1, y: 1 }, radius: 0.2 };
  changed.max_steps += 1;
  const context = comparisonContext(before, changed, {
    ...syntheticResult,
    frames: [],
  });
  expect(context.differences).toEqual(
    expect.arrayContaining([
      "random seed changed",
      "hazard or shelter configuration changed",
      "simulation settings changed",
      "starting-position fairness is unverified",
    ]),
  );
  expect(
    comparisonContext(
      { ...before, source: "recorded_demo" },
      syntheticBuilding,
      syntheticResult,
    ).differences.join(),
  ).toContain("engine-version equivalence is unverified");
});

it("discloses unknown or changed engines without changing comparison metrics", () => {
  const before = {
    building: syntheticBuilding,
    result: { ...syntheticResult, recording_metadata: metadata },
    source: "computed" as const,
  };
  expect(
    comparisonContext(before, syntheticBuilding, syntheticResult).differences,
  ).toContain("engine-build equivalence is unverified");
  expect(
    comparisonContext(before, syntheticBuilding, {
      ...syntheticResult,
      recording_metadata: { ...metadata, engine_revision: "b".repeat(40) },
    }).differences,
  ).toContain("engine build or model version changed");
  expect(syntheticResult).not.toHaveProperty("recording_metadata");
});
