import Ajv from "ajv";
import { modifierAssignmentError } from "./agentModifiers";
import { formatLength } from "../utils/units";
import { solidWallSegments } from "./openings";
import schema from "../../../shared/schemas/contracts.schema.json";
import {
  isSpawnZone,
  spawnArea,
  spawnGeometryError,
  spawnZonesOverlap,
  transformSpawn,
} from "./spawnGeometry";
import type {
  BuildingScenario,
  Opening,
  Point,
  Wall,
} from "../types/simulation";

const validateShape = new Ajv({ allErrors: true }).compile<BuildingScenario>(
  schema,
);
export type Selection = {
  kind:
    | "walls"
    | "doors"
    | "exits"
    | "windows"
    | "spawn_zones"
    | "obstructions"
    | "stair_areas"
    | "tornado_zones"
    | "placed_occupants";
  id: string;
};
export const distance = (a: Point, b: Point) =>
  Math.hypot(a.x - b.x, a.y - b.y);
export function hasRectangleSize(
  value: Point,
): value is Point & { width: number; height: number } {
  return (
    "width" in value &&
    typeof value.width === "number" &&
    "height" in value &&
    typeof value.height === "number"
  );
}
export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
export const wallLength = (wall: Pick<Wall, "start" | "end">) =>
  distance(wall.start, wall.end);

export function project(point: Point, wall: Pick<Wall, "start" | "end">) {
  const length = wallLength(wall);
  const fraction =
    length === 0
      ? 0
      : clamp(
          ((point.x - wall.start.x) * (wall.end.x - wall.start.x) +
            (point.y - wall.start.y) * (wall.end.y - wall.start.y)) /
            (length * length),
          0,
          1,
        );
  const position = {
    x: wall.start.x + fraction * (wall.end.x - wall.start.x),
    y: wall.start.y + fraction * (wall.end.y - wall.start.y),
  };
  return {
    point: position,
    offset: fraction * length,
    distance: distance(point, position),
  };
}

export function openingSegment(opening: Opening, wall: Wall): [Point, Point] {
  const length = wallLength(wall);
  const at = (offset: number) => ({
    x: wall.start.x + ((wall.end.x - wall.start.x) * offset) / length,
    y: wall.start.y + ((wall.end.y - wall.start.y) * offset) / length,
  });
  return [at(opening.offset), at(opening.offset + opening.width)];
}

interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}
const overlaps = (a: Rectangle, b: Rectangle) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

function intersects(wall: Wall, rectangle: Rectangle) {
  const padding = wall.thickness / 2;
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  let enter = 0;
  let leave = 1;
  for (const [p, q] of [
    [-dx, wall.start.x - rectangle.x + padding],
    [dx, rectangle.x + rectangle.width + padding - wall.start.x],
    [-dy, wall.start.y - rectangle.y + padding],
    [dy, rectangle.y + rectangle.height + padding - wall.start.y],
  ] as [number, number][]) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
    } else {
      const ratio = q / p;
      if (p < 0) enter = Math.max(enter, ratio);
      else leave = Math.min(leave, ratio);
      if (enter > leave) return false;
    }
  }
  return true;
}

export { intersects as wallIntersectsRectangle, overlaps as rectanglesOverlap };

/** Shared editor placement clearance; actual movement remains the Rust engine's job. */
export function occupantWallSegments(building: BuildingScenario): Wall[] {
  return building.walls.flatMap((wall) =>
    solidWallSegments(building, wall).map(([start, end]) => ({
      ...wall,
      start,
      end,
    })),
  );
}

export function occupantGeometryError(
  building: BuildingScenario,
  person: Point,
  segments = occupantWallSegments(building),
): string | null {
  const radius = building.agent_radius;
  if (
    person.x < radius ||
    person.y < radius ||
    person.x > building.width - radius ||
    person.y > building.height - radius
  )
    return "Placed occupants need their full body inside the workspace.";
  if (
    segments.some(
      (wall) => project(person, wall).distance < radius + wall.thickness / 2,
    ) ||
    building.obstructions.some(
      (object) =>
        Math.hypot(
          person.x - clamp(person.x, object.x, object.x + object.width),
          person.y - clamp(person.y, object.y, object.y + object.height),
        ) < radius,
    )
  )
    return "Placed occupants need clearance from walls, closed openings, windows and objects.";
  return null;
}

export interface BuildingIssue {
  message: string;
  targets: Selection[];
}
const issue = (message: string, ...targets: Selection[]): BuildingIssue => ({
  message,
  targets,
});
const elementKinds = [
  "walls",
  "doors",
  "exits",
  "windows",
  "spawn_zones",
  "placed_occupants",
  "obstructions",
  "stair_areas",
  "tornado_zones",
] as const;

function schemaTargets(value: unknown, field?: string): Selection[] {
  if (!value || typeof value !== "object") return [];
  for (const error of validateShape.errors ?? []) {
    if (field && !error.instancePath.endsWith(`/${field}`)) continue;
    const [, kind, index] = error.instancePath.split("/");
    if (
      !elementKinds.includes(kind as (typeof elementKinds)[number]) ||
      !/^\d+$/.test(index ?? "")
    )
      continue;
    const items = (value as Record<string, unknown>)[kind!];
    const item: unknown = Array.isArray(items) ? items[Number(index)] : null;
    if (
      item &&
      typeof item === "object" &&
      "id" in item &&
      typeof item.id === "string"
    )
      return [{ kind: kind as Selection["kind"], id: item.id }];
  }
  return [];
}

/** Same first-failure validation used by editing and requests, with optional object locations. */
export function buildingIssue(
  value: unknown,
  requireReady = true,
): BuildingIssue | null {
  if (!validateShape(value)) {
    if (
      validateShape.errors?.some((error) =>
        error.instancePath.endsWith("/max_occupants"),
      )
    )
      return issue(
        "Tornado shelter maximum occupants must be a whole number between 1 and 10,000.",
        ...schemaTargets(value, "max_occupants"),
      );
    if (
      validateShape.errors?.some((error) =>
        error.instancePath.endsWith("/name"),
      )
    )
      return issue(
        "Object names must be nonblank strings of at most 80 characters.",
        ...schemaTargets(value, "name"),
      );
    return issue(
      "Layout JSON does not match the continuous-geometry contract. Check required fields and numeric ranges.",
      ...schemaTargets(value),
    );
  }
  const b = value;
  const modifierError = modifierAssignmentError(b);
  if (modifierError) return issue(modifierError);
  if (
    requireReady &&
    (!b.exits.length || (!b.spawn_zones.length && !b.placed_occupants?.length))
  )
    return issue(
      "Add at least one exit and occupants from a spawn zone or exact placement before running a simulation.",
    );
  const ids = new Map<string, Selection>();
  for (const kind of elementKinds)
    for (const element of b[kind] ?? []) {
      const selection = { kind, id: element.id };
      const previous = ids.get(element.id);
      if (previous)
        return issue(
          "Every layout element needs a unique ID.",
          previous,
          selection,
        );
      ids.set(element.id, selection);
    }
  const inside = (p: Point) =>
    p.x >= 0 && p.y >= 0 && p.x <= b.width && p.y <= b.height;
  for (const wall of b.walls) {
    if (!inside(wall.start) || !inside(wall.end) || wallLength(wall) < 0.1)
      return issue(
        `Walls need endpoints inside the workspace and length of at least ${formatLength(0.1, 2)}.`,
        { kind: "walls", id: wall.id },
      );
  }
  const openings = [...b.doors, ...b.exits, ...(b.windows ?? [])];
  for (let index = 0; index < openings.length; index++) {
    const o = openings[index]!;
    const target: Selection = {
      kind:
        index < b.doors.length
          ? "doors"
          : index < b.doors.length + b.exits.length
            ? "exits"
            : "windows",
      id: o.id,
    };
    const wall = b.walls.find((w) => w.id === o.wall_id);
    if (!wall || o.offset + o.width > wallLength(wall) + 1e-8)
      return issue(
        "Every door, exit or window must fit along an existing wall.",
        target,
      );
    const overlapping = openings
      .slice(0, index)
      .find(
        (other) =>
          other.wall_id === o.wall_id &&
          o.offset < other.offset + other.width - 1e-8 &&
          other.offset < o.offset + o.width - 1e-8,
      );
    if (overlapping)
      return issue(
        "Doors, exits and windows on the same wall must not overlap.",
        ids.get(overlapping.id)!,
        target,
      );
  }
  const wideWindow = b.windows?.find(
    (w) =>
      w.emergency_escape && w.emergency_escape.clear_width_metres > w.width,
  );
  if (wideWindow)
    return issue(
      "A window's usable width must fit within its nominal width.",
      ids.get(wideWindow.id)!,
    );
  const slowWindow = b.windows?.find(
    (w) =>
      w.emergency_escape &&
      [
        w.emergency_escape.preparation_seconds,
        w.emergency_escape.traversal_seconds,
      ].some((s) => Math.ceil(s / b.time_step_seconds) > 4294867295),
  );
  if (slowWindow)
    return issue(
      "Window timing must fit within 32-bit simulation ticks.",
      ids.get(slowWindow.id)!,
    );
  if (b.blocked_exit_ids.some((id) => !b.exits.some((exit) => exit.id === id)))
    return issue("Blocked exit IDs must reference existing exits.");
  const events = b.opening_events ?? [];
  const seenEvents = new Set<string>();
  for (const [index, event] of events.entries()) {
    const key = JSON.stringify([event.step, event.opening_id]);
    if (
      event.step >= b.max_steps ||
      ![...b.doors, ...b.exits].some((o) => o.id === event.opening_id) ||
      (index > 0 && events[index - 1]!.step > event.step) ||
      seenEvents.has(key)
    )
      return issue(
        "Opening events must reference existing doors or exits, in step order before the run limit, once per opening per step.",
        ...[ids.get(event.opening_id)].filter(
          (target): target is Selection =>
            !!target && (target.kind === "doors" || target.kind === "exits"),
        ),
      );
    seenEvents.add(key);
  }
  for (const kind of [
    "obstructions",
    "spawn_zones",
    "stair_areas",
    "tornado_zones",
  ] as const)
    for (const rectangle of b[kind] ?? []) {
      if (
        !inside(rectangle) ||
        !inside({
          x: rectangle.x + rectangle.width,
          y: rectangle.y + rectangle.height,
        })
      )
        return issue("Rectangles must fit inside the workspace.", {
          kind,
          id: rectangle.id,
        });
    }
  if (b.disaster && !inside(b.disaster.center))
    return issue("Place the disaster inside the workspace.");
  const narrowShelter = b.tornado_zones?.find(
    (zone) =>
      zone.width <= 2 * b.agent_radius || zone.height <= 2 * b.agent_radius,
  );
  if (narrowShelter)
    return issue(
      "Tornado zones must be wider than one occupant.",
      ids.get(narrowShelter.id)!,
    );
  if (
    requireReady &&
    b.disaster?.kind === "tornado" &&
    !b.tornado_zones?.length
  )
    return issue("Place a tornado zone before running a tornado simulation.");
  if (
    b.disaster?.dynamics?.enabled &&
    b.disaster.kind !== "tornado" &&
    b.disaster.dynamics.max_radius < b.disaster.radius
  )
    return issue("Maximum patch radius must be at least the initial radius.");
  if (requireReady && b.disaster?.kind === "tornado") {
    const danger = b.disaster;
    const exposedShelter = b.tornado_zones?.find(
      (zone) =>
        Math.hypot(
          clamp(danger.center.x, zone.x, zone.x + zone.width) - danger.center.x,
          clamp(danger.center.y, zone.y, zone.y + zone.height) -
            danger.center.y,
        ) <=
        danger.radius * 1.3 + b.agent_radius,
    );
    if (exposedShelter)
      return issue(
        "Tornado zones must be outside the tornado exposure area.",
        ids.get(exposedShelter.id)!,
      );
  }
  let population = b.placed_occupants?.length ?? 0;
  for (let index = 0; index < b.spawn_zones.length; index++) {
    const zone = b.spawn_zones[index]!;
    const polygonProblem = spawnGeometryError(zone);
    if (polygonProblem)
      return issue(polygonProblem, { kind: "spawn_zones", id: zone.id });
    if (
      zone.width < 2 * b.agent_radius ||
      zone.height < 2 * b.agent_radius ||
      zone.count * Math.PI * b.agent_radius ** 2 > spawnArea(zone)
    )
      return issue(
        "Spawn zones need enough area and width for the configured occupant discs.",
        { kind: "spawn_zones", id: zone.id },
      );
    if (
      b.spawn_zones
        .slice(0, index)
        .some((other) => spawnZonesOverlap(zone, other))
    )
      return issue("Spawn zones cannot overlap other spawn zones.", {
        kind: "spawn_zones",
        id: zone.id,
      });
    population += zone.count;
  }
  if (population > 10000)
    return issue("Total population must not exceed 10,000.");
  if (b.pursuit) {
    const p = b.pursuit;
    if (!inside(p.stalker_start))
      return issue("Place the stalker start inside the workspace.");
    if (b.disaster || population > 64)
      return issue(
        "Halloween pursuit supports up to 64 survivors without a simultaneous disaster.",
      );
    if (
      p.capture_radius < b.agent_radius * 2 ||
      p.capture_radius > b.agent_radius * 2 + 1 ||
      p.avoidance_radius < p.capture_radius
    )
      return issue(
        "Pursuit capture range must fit the agents' bodies, and avoidance range must be at least capture range.",
      );
  }
  const bodies = new Map<string, Point[]>();
  const diameter = b.agent_radius * 2;
  const segments = b.placed_occupants?.length ? occupantWallSegments(b) : [];
  for (const person of b.placed_occupants ?? []) {
    const geometryProblem = occupantGeometryError(b, person, segments);
    if (geometryProblem)
      return issue(geometryProblem, {
        kind: "placed_occupants",
        id: person.id,
      });
    const x = Math.floor(person.x / diameter),
      y = Math.floor(person.y / diameter);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        if (
          bodies
            .get(`${x + dx},${y + dy}`)
            ?.some((other) => distance(person, other) < diameter)
        )
          return issue("Placed occupants must not overlap each other.", {
            kind: "placed_occupants",
            id: person.id,
          });
    const key = `${x},${y}`;
    bodies.set(key, [...(bodies.get(key) ?? []), person]);
  }
  return null;
}

/** Drafts may omit exits and occupants; simulation requests must be ready. */
export function buildingError(
  value: unknown,
  requireReady = true,
): string | null {
  return buildingIssue(value, requireReady)?.message ?? null;
}

export function removeElement(
  building: BuildingScenario,
  selection: Selection,
): BuildingScenario {
  const next = structuredClone(building);
  switch (selection.kind) {
    case "walls":
      next.walls = next.walls.filter((v) => v.id !== selection.id);
      break;
    case "doors":
      next.doors = next.doors.filter((v) => v.id !== selection.id);
      break;
    case "exits":
      next.exits = next.exits.filter((v) => v.id !== selection.id);
      break;
    case "windows":
      next.windows = (next.windows ?? []).filter((v) => v.id !== selection.id);
      break;
    case "spawn_zones":
      next.spawn_zones = next.spawn_zones.filter((v) => v.id !== selection.id);
      break;
    case "placed_occupants":
      next.placed_occupants = (next.placed_occupants ?? []).filter(
        (v) => v.id !== selection.id,
      );
      break;
    case "tornado_zones":
      next.tornado_zones = (next.tornado_zones ?? []).filter(
        (v) => v.id !== selection.id,
      );
      break;
    case "stair_areas":
      next.stair_areas = (next.stair_areas ?? []).filter(
        (v) => v.id !== selection.id,
      );
      break;
    case "obstructions":
      next.obstructions = next.obstructions.filter(
        (v) => v.id !== selection.id,
      );
      break;
  }
  if (selection.kind === "walls") {
    next.doors = next.doors.filter((o) => o.wall_id !== selection.id);
    next.exits = next.exits.filter((o) => o.wall_id !== selection.id);
    if (next.windows)
      next.windows = next.windows.filter((o) => o.wall_id !== selection.id);
  }
  next.blocked_exit_ids = next.blocked_exit_ids.filter((id) =>
    next.exits.some((o) => o.id === id),
  );
  if (next.opening_events)
    next.opening_events = next.opening_events.filter((event) =>
      [...next.doors, ...next.exits].some((o) => o.id === event.opening_id),
    );
  return next;
}

export function translateElement(
  building: BuildingScenario,
  selection: Selection,
  delta: Point,
): BuildingScenario {
  const next = structuredClone(building);
  if (selection.kind === "walls") {
    const wall = next.walls.find((v) => v.id === selection.id)!;
    const dx = clamp(
      delta.x,
      -Math.min(wall.start.x, wall.end.x),
      next.width - Math.max(wall.start.x, wall.end.x),
    );
    const dy = clamp(
      delta.y,
      -Math.min(wall.start.y, wall.end.y),
      next.height - Math.max(wall.start.y, wall.end.y),
    );
    wall.start = { x: wall.start.x + dx, y: wall.start.y + dy };
    wall.end = { x: wall.end.x + dx, y: wall.end.y + dy };
  } else if (
    selection.kind === "doors" ||
    selection.kind === "exits" ||
    selection.kind === "windows"
  ) {
    const opening = (next[selection.kind] ?? []).find(
      (v) => v.id === selection.id,
    )!;
    const wall = next.walls.find((v) => v.id === opening.wall_id)!;
    const [a, b] = openingSegment(opening, wall);
    opening.offset = clamp(
      project(
        { x: (a.x + b.x) / 2 + delta.x, y: (a.y + b.y) / 2 + delta.y },
        wall,
      ).offset -
        opening.width / 2,
      0,
      wallLength(wall) - opening.width,
    );
  } else {
    const rectangle = (next[selection.kind] ?? []).find(
      (v) => v.id === selection.id,
    )!;
    const old = isSpawnZone(rectangle) ? { ...rectangle } : null;
    const margin = hasRectangleSize(rectangle) ? 0 : next.agent_radius;
    rectangle.x = clamp(
      rectangle.x + delta.x,
      margin,
      next.width - (hasRectangleSize(rectangle) ? rectangle.width : margin),
    );
    rectangle.y = clamp(
      rectangle.y + delta.y,
      margin,
      next.height - (hasRectangleSize(rectangle) ? rectangle.height : margin),
    );
    if (old && isSpawnZone(rectangle))
      Object.assign(
        rectangle,
        transformSpawn(old, (p) => ({
          x: p.x + rectangle.x - old.x,
          y: p.y + rectangle.y - old.y,
        })),
      );
  }
  return next;
}

export type CanvasCamera = {
  zoom: number;
  pan: Point;
  extent?: Pick<BuildingScenario, "width" | "height">;
};

export function canvasView(
  width: number,
  height: number,
  building: BuildingScenario,
  camera?: CanvasCamera,
  pixelRatio = 1,
) {
  const extent = camera?.extent ?? building;
  const scale =
    Math.min(width / extent.width, height / extent.height) *
    (camera?.zoom ?? 1);
  return {
    scale,
    x: (width - extent.width * scale) / 2 + (camera?.pan.x ?? 0) * pixelRatio,
    y: (height - extent.height * scale) / 2 + (camera?.pan.y ?? 0) * pixelRatio,
  };
}

/** Fit world bounds inside the visible Canvas. Viewport and right inset are CSS pixels. */
export function focusSelectionCamera(
  width: number,
  height: number,
  building: Pick<BuildingScenario, "width" | "height">,
  bounds: Rectangle,
  rightInset = 0,
): CanvasCamera | null {
  if (
    ![
      width,
      height,
      building.width,
      building.height,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      rightInset,
    ].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    building.width <= 0 ||
    building.height <= 0 ||
    bounds.width < 0 ||
    bounds.height < 0 ||
    rightInset < 0 ||
    rightInset >= width
  )
    return null;
  const visibleWidth = width - rightInset;
  const padding = Math.min(48, visibleWidth / 8, height / 8);
  const baseScale = Math.min(width / building.width, height / building.height);
  const zoom = clamp(
    Math.min(
      (visibleWidth - 2 * padding) / Math.max(1, bounds.width),
      (height - 2 * padding) / Math.max(1, bounds.height),
    ) / baseScale,
    0.1,
    20,
  );
  const scale = baseScale * zoom;
  return {
    zoom,
    extent: { width: building.width, height: building.height },
    pan: {
      x:
        -rightInset / 2 -
        (bounds.x + bounds.width / 2 - building.width / 2) * scale,
      y: -(bounds.y + bounds.height / 2 - building.height / 2) * scale,
    },
  };
}
