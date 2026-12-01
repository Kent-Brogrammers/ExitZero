import {
  DEFAULT_SHELTER_CAPACITY,
  type BuildingScenario,
  type Opening,
} from "../types/simulation";
import { totalPopulation } from "../utils/population";
import { formatLength } from "../utils/units";
import { buildingIssue, type BuildingIssue, type Selection } from "./geometry";
import { openingStartsBlocked } from "./openingState";

export interface LayoutFinding extends BuildingIssue {
  severity: "error" | "warning";
}

/** Read-only drafting diagnostics. Route availability and placement still belong to Rust. */
export function checkLayout(building: BuildingScenario): LayoutFinding[] {
  const blocking = buildingIssue(building);
  // Preserve the authoritative validator's first-failure behavior. Don't inspect malformed geometry.
  if (blocking) return [{ ...blocking, severity: "error" }];
  const findings: LayoutFinding[] = [];
  const warn = (message: string, ...targets: Selection[]) =>
    findings.push({ severity: "warning", message, targets });
  const walls = new Map(building.walls.map((w) => [w.id, w]));

  for (const exit of building.exits) {
    const wall = walls.get(exit.wall_id)!;
    // Matches Geometry::opening_segment, including its numerical margin. This is
    // exit-target eligibility, not a claim that an otherwise wide exit is reachable.
    const minimum = 2 * (building.agent_radius + wall.thickness / 2 + 1e-6);
    if (exit.width < minimum)
      warn(
        `This exit is ${formatLength(exit.width, 3)} wide. The configured agent size and wall thickness require about ${formatLength(minimum, 3)} for evacuation through this exit. Widen it or review the agent size.`,
        { kind: "exits", id: exit.id },
      );
  }

  // Touching open doors/exits form a continuous aperture. Do not invent a wall
  // separator or warn about each narrow record when the joined passage is wide.
  const openingsByWall = new Map<
    string,
    { opening: Opening; door: boolean }[]
  >();
  for (const [kind, openings] of [
    ["doors", building.doors],
    ["exits", building.exits],
  ] as const)
    for (const opening of openings) {
      if (openingStartsBlocked(building, opening.id)) continue;
      const list = openingsByWall.get(opening.wall_id) ?? [];
      list.push({ opening, door: kind === "doors" });
      openingsByWall.set(opening.wall_id, list);
    }
  for (const [wallId, openings] of openingsByWall) {
    const groups: { start: number; end: number; targets: Selection[] }[] = [];
    for (const { opening, door } of openings.sort(
      (a, b) => a.opening.offset - b.opening.offset,
    )) {
      let group = groups.at(-1);
      if (!group || opening.offset > group.end + 1e-8) {
        group = {
          start: opening.offset,
          end: opening.offset + opening.width,
          targets: [],
        };
        groups.push(group);
      } else group.end = Math.max(group.end, opening.offset + opening.width);
      if (door) group.targets.push({ kind: "doors", id: opening.id });
    }
    const minimum = 2 * building.agent_radius + walls.get(wallId)!.thickness;
    for (const group of groups)
      if (group.targets.length && group.end - group.start < minimum)
        warn(
          `This open door gap is ${formatLength(group.end - group.start, 3)} wide, below the nominal ${formatLength(minimum, 3)} body and wall clearance. Widen the gap or review adjoining geometry; simulation determines actual passage.`,
          ...group.targets,
        );
  }

  if (building.disaster?.kind !== "tornado")
    for (const pane of building.windows ?? [])
      if (
        pane.emergency_escape?.enabled &&
        pane.emergency_escape.clear_width_metres < 2 * building.agent_radius
      )
        warn(
          `This emergency window's usable width is ${formatLength(pane.emergency_escape.clear_width_metres, 3)}, below the occupant diameter of ${formatLength(2 * building.agent_radius, 3)}. Window escape is unavailable at this size.`,
          { kind: "windows", id: pane.id },
        );

  if (building.disaster?.kind === "tornado") {
    const shelters = building.tornado_zones ?? [];
    const capacity = shelters.reduce(
      (sum, zone) => sum + (zone.max_occupants ?? DEFAULT_SHELTER_CAPACITY),
      0,
    );
    const population = totalPopulation(building);
    if (capacity < population)
      warn(
        `Configured shelter capacity is ${capacity} for ${population} occupants (${population - capacity} short). Add capacity or reduce occupancy. Actual usable space and routes can reduce shelter availability further.`,
        ...shelters.map((zone) => ({
          kind: "tornado_zones" as const,
          id: zone.id,
        })),
      );
  }
  return findings;
}
