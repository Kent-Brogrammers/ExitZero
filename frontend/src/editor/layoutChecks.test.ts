import { expect, it } from "vitest";
import example from "../../../shared/examples/building.json";
import type { BuildingScenario } from "../types/simulation";
import { buildingError, buildingIssue } from "./geometry";
import { checkLayout } from "./layoutChecks";
import { configureWindowEscape } from "./openings";
import { buildingPresets, halloweenPreset } from "./presets";

const fixture = (): BuildingScenario => ({
  ...structuredClone(example),
  agent_radius: 0.25,
});
it("locates the existing validator's first wall, opening, overlap, name and duplicate-ID failures", () => {
  let b = fixture();
  b.walls[0]!.end.x = b.width + 1;
  expect(buildingIssue(b)?.targets).toEqual([
    { kind: "walls", id: b.walls[0]!.id },
  ]);
  expect(buildingError(b)).toMatch(/endpoints inside/);
  b = fixture();
  b.doors[0]!.wall_id = "missing";
  expect(checkLayout(b)[0]).toMatchObject({
    severity: "error",
    targets: [{ kind: "doors", id: b.doors[0]!.id }],
  });
  b = fixture();
  b.doors.push({ ...b.doors[0]!, id: "overlap" });
  expect(buildingIssue(b)?.targets).toEqual([
    { kind: "doors", id: b.doors[0]!.id },
    { kind: "doors", id: "overlap" },
  ]);
  b = fixture();
  b.doors[0]!.name = " ";
  expect(buildingIssue(b)).toMatchObject({
    message: expect.stringContaining("names"),
    targets: [{ kind: "doors", id: b.doors[0]!.id }],
  });
  b = fixture();
  b.doors[0]!.id = b.walls[0]!.id;
  expect(buildingIssue(b)?.targets.map((t) => t.kind)).toEqual([
    "walls",
    "doors",
  ]);
});
it("locates invalid spawn geometry and exact occupants without prohibiting area spawning over walls or furniture", () => {
  const b = fixture();
  b.spawn_zones[0]!.x = b.width;
  expect(buildingIssue(b)?.targets).toEqual([
    { kind: "spawn_zones", id: b.spawn_zones[0]!.id },
  ]);
  const occupied = fixture();
  occupied.placed_occupants = [{ id: "person", x: 0, y: 0 }];
  expect(buildingIssue(occupied)?.targets).toEqual([
    { kind: "placed_occupants", id: "person" },
  ]);
  const area = fixture();
  area.spawn_zones = [
    { id: "area", x: 1, y: 1, width: 28, height: 18, count: 2 },
  ];
  area.obstructions = [{ id: "table", x: 4, y: 4, width: 2, height: 2 }];
  expect(buildingError(area)).toBeNull();
  expect(checkLayout(area).filter((f) => f.severity === "error")).toEqual([]);
});
it("reports global readiness errors without invented locations and safely handles malformed shape", () => {
  const b = fixture();
  b.exits = [];
  expect(checkLayout(b)).toEqual([
    { severity: "error", message: buildingError(b), targets: [] },
  ]);
  expect(buildingIssue(null)?.targets).toEqual([]);
  expect(buildingIssue({ walls: "broken" })?.message).toContain("contract");
});
it("locates the prioritized schema failure when several unrelated fields are invalid", () => {
  const b = fixture();
  b.walls[0]!.name = " ";
  b.tornado_zones = [
    {
      id: "invalid-capacity",
      x: 20,
      y: 12,
      width: 3,
      height: 3,
      max_occupants: 0,
    },
  ];
  expect(buildingIssue(b)).toMatchObject({
    message: expect.stringContaining("maximum occupants"),
    targets: [{ kind: "tornado_zones", id: "invalid-capacity" }],
  });
});
it("warns at the Rust exit-target threshold including wall thickness and numerical margin without rejecting the layout", () => {
  const b = fixture(),
    exit = b.exits[0]!,
    wall = b.walls.find((w) => w.id === exit.wall_id)!;
  const minimum = 2 * (b.agent_radius + wall.thickness / 2 + 1e-6);
  exit.width = minimum - 1e-7;
  expect(buildingError(b)).toBeNull();
  expect(checkLayout(b)).toContainEqual(
    expect.objectContaining({
      severity: "warning",
      targets: [{ kind: "exits", id: exit.id }],
    }),
  );
  exit.width = minimum;
  expect(
    checkLayout(b).some((f) => f.targets.some((t) => t.id === exit.id)),
  ).toBe(false);
});
it("treats touching angled door records as one aperture and respects step-zero closures", () => {
  const b = fixture();
  b.walls.push({
    id: "diagnostic-angle",
    start: { x: 4, y: 4 },
    end: { x: 14, y: 14 },
    thickness: 0.2,
  });
  b.doors = [
    { id: "a", wall_id: "diagnostic-angle", offset: 1, width: 0.4 },
    { id: "b", wall_id: "diagnostic-angle", offset: 1.4, width: 0.4 },
  ];
  const doorWarnings = () =>
    checkLayout(b).filter((f) => f.targets.some((t) => t.kind === "doors"));
  expect(buildingError(b)).toBeNull();
  expect(doorWarnings()).toEqual([]);
  b.opening_events = [{ step: 0, opening_id: "b", blocked: true }];
  expect(doorWarnings()).toHaveLength(1);
  expect(doorWarnings()[0]!.targets).toEqual([{ kind: "doors", id: "a" }]);
  b.opening_events = [];
  b.doors[1]!.offset = 1.5;
  expect(doorWarnings()).toHaveLength(2);
});
it("checks enabled emergency window clear width only for evacuation responses", () => {
  let b = fixture();
  b = configureWindowEscape(
    b,
    { id: "pane", wall_id: b.walls[0]!.id, offset: 1, width: 1 },
    { clear_width_metres: 0.4 },
  );
  expect(
    checkLayout(b).some((f) => f.targets.some((t) => t.kind === "windows")),
  ).toBe(true);
  b.disaster = { kind: "tornado", center: { x: 1, y: 1 }, radius: 0.3 };
  b.tornado_zones = [{ id: "shelter", x: 20, y: 12, width: 3, height: 3 }];
  expect(
    checkLayout(b).some((f) => f.targets.some((t) => t.kind === "windows")),
  ).toBe(false);
});
it("uses the real default shelter capacity and combines exact occupants with area counts only for tornado", () => {
  const b = fixture();
  b.spawn_zones = [{ id: "room", x: 4, y: 4, width: 6, height: 6, count: 55 }];
  b.placed_occupants = [{ id: "staff", x: 4, y: 17 }];
  b.disaster = { kind: "tornado", center: { x: 1, y: 1 }, radius: 0.3 };
  b.tornado_zones = [{ id: "safe", x: 20, y: 12, width: 3, height: 3 }];
  expect(buildingError(b)).toBeNull();
  const finding = checkLayout(b).find((f) =>
    f.targets.some((t) => t.kind === "tornado_zones"),
  )!;
  expect(finding.message).toContain("50 for 56 occupants (6 short)");
  expect(finding.severity).toBe("warning");
  b.tornado_zones[0]!.max_occupants = 60;
  expect(
    checkLayout(b).some((f) =>
      f.targets.some((t) => t.kind === "tornado_zones"),
    ),
  ).toBe(false);
  b.tornado_zones[0]!.max_occupants = 1;
  delete b.disaster;
  expect(
    checkLayout(b).some((f) =>
      f.targets.some((t) => t.kind === "tornado_zones"),
    ),
  ).toBe(false);
});
it.each([...buildingPresets, halloweenPreset])(
  "preserves valid preset $label and JSON through read-only checks",
  (preset) => {
    const b = structuredClone(preset.building),
      before = JSON.stringify(b);
    expect(checkLayout(b).filter((f) => f.severity === "error")).toEqual([]);
    expect(JSON.stringify(b)).toBe(before);
    expect(buildingError(JSON.parse(before))).toBeNull();
  },
);
