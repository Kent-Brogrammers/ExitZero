/** Static illustrative effects; omitted multiplier fields resolve to 1, delay to 0. */
export interface AgentModifierParameters {
  speed_multiplier: number;
  acceleration_multiplier: number;
  reaction_delay_seconds: number;
  hazard_cost_multiplier: number;
  crowd_cost_multiplier: number;
  reassessment_interval_multiplier: number;
  route_switch_threshold_multiplier: number;
  avoidance_priority_multiplier: number;
}
export interface AgentModifier extends Partial<AgentModifierParameters> {
  requires_emergency_discovery?: boolean;
  id: string;
  name: string;
}
export interface AgentModifierGroup {
  count: number;
  modifier_ids: string[];
}
export interface AgentModifierAssignment {
  id: number;
  source_id: string;
  source_ordinal: number | null;
  modifier_ids: string[];
  resolved: AgentModifierParameters;
  speed_variation_multiplier: number;
  uninjured_speed_metres_per_second: number;
  reaction_steps: number;
}
export interface AgentModifierRecording {
  model_version: "static-modifiers-v1";
  definitions: AgentModifier[];
  agents: AgentModifierAssignment[];
}

// Shared JSON names stay snake_case. Review contract changes with the team.
/** Continuous world coordinates in metres. */
export interface Point {
  x: number;
  y: number;
}
export interface Wall {
  id: string;
  /** Display metadata only; references always use id. */
  name?: string;
  start: Point;
  end: Point;
  thickness: number;
}
export interface Opening {
  id: string;
  /** Display metadata only; references always use id. */
  name?: string;
  wall_id: string;
  offset: number;
  width: number;
}
/** Solid glazing unless explicitly configured and serviced by the Rust engine. */
export interface WindowOpening extends Opening {
  emergency_escape?: {
    enabled: boolean;
    preparation: "open" | "break";
    clear_width_metres: number;
    clear_height_metres: number;
    preparation_seconds: number;
    traversal_seconds: number;
    exterior_side: -1 | 1;
    exterior_available: boolean;
  };
}
export interface WindowEscapeContext {
  floor_elevation_metres: number;
  all_agents_can_traverse: boolean;
  required_clear_height_metres: number;
}
export interface WindowFrameState {
  window_id: string;
  state: "intact" | "opening" | "breaking" | "open" | "broken";
  preparation_ready_step: number | null;
  queue_agent_ids: number[];
  traversing_agent_id: number | null;
  traversal_earliest_finish_step: number | null;
  unavailable_reason?: string;
  approaching_agent_ids?: number[];
}
export interface EscapeRoute {
  kind: "normal_exit" | "emergency_window";
  opening_id: string;
}
export interface Obstruction {
  id: string;
  /** Display metadata only; references always use id. */
  name?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SpawnZone extends Obstruction {
  modifier_groups?: AgentModifierGroup[];
  count: number;
  /** Optional simple polygon; rectangle fields are its exact bounding box. */
  polygon?: Point[];
  holes?: Point[][];
}
export const DEFAULT_SHELTER_CAPACITY = 50;
export interface TornadoZone extends Obstruction {
  /** Maximum admitted occupants; omitted limits default to 50 for older layouts. */
  max_occupants?: number;
}
/** Exact starting centre in metres. Array order assigns recorded IDs before area spawns. */
export interface PlacedOccupant extends Point {
  modifier_ids?: string[];
  id: string;
  name?: string;
}
/** Walkable, nonblocking architectural annotation; no inter-floor transport. */
export interface StairArea extends Obstruction {
  orientation_degrees?: 0 | 90 | 180 | 270;
}
export type DisasterKind = "fire" | "gas_leak" | "tornado";
export interface Disaster {
  kind: DisasterKind;
  center: Point;
  radius: number;
  dynamics?: DisasterDynamics;
}
export interface DisasterDynamics {
  enabled: boolean;
  growth_rate: number;
  spread_interval_seconds: number;
  max_patches: number;
  max_radius: number;
  speed: number;
  turn_rate_degrees: number;
  wander_interval_seconds: number;
  shelter_clearance: number;
}
export interface HazardArea {
  id: number;
  revision: number;
  center: Point;
  radius: number;
}
export interface DisasterState {
  kind: DisasterKind;
  areas: HazardArea[];
}
export interface ShelterArrival {
  id: string;
  step: number;
  seconds: number;
}

export interface BuildingScenario {
  personality_fraction?: number;
  /** Seeded automatic choice of one allowed modifier per occupant. Empty means neutral. */
  spawn_modifier_ids?: string[];
  agent_modifiers?: AgentModifier[];
  /** Uniform seeded fractional spread; omitted means zero for old layouts. */
  agent_speed_variation?: number;
  /** Optional fictional Halloween pursuit. Not combined with disasters. */
  pursuit?: PursuitConfig;
  width: number;
  height: number;
  walls: Wall[];
  doors: Opening[];
  exits: Opening[];
  windows?: WindowOpening[];
  window_escape_context?: WindowEscapeContext;
  spawn_zones: SpawnZone[];
  placed_occupants?: PlacedOccupant[];
  blocked_exit_ids: string[];
  /** Defaults: unlimited line-of-sight vision and 3 m communication. */
  awareness?: AgentAwareness;
  opening_events?: OpeningStateChange[];
  obstructions: Obstruction[];
  stair_areas?: StairArea[];
  tornado_zones?: TornadoZone[];
  disaster?: Disaster;
  agent_radius: number;
  time_step_seconds: number;
  seed: number;
  max_steps: number;
}

export interface AgentAwareness {
  /** Legacy field: zero disables vision; positive values enable unlimited line of sight. */
  sight_range_metres: number;
  communication_range_metres: number;
}

export interface OpeningStateChange {
  step: number;
  opening_id: string;
  blocked: boolean;
}

export type SimulationStatus = "completed" | "incomplete" | "timeout";

export interface SimulationMetrics {
  status: SimulationStatus;
  total_population: number;
  evacuated: number;
  sheltered?: number;
  /** A subset of remaining, not an additional population category. */
  trapped: number;
  remaining: number;
  clearance_steps: number | null;
  evacuated_by_route?: { normal_exit: number; emergency_window: number };
}

/** Actual remaining route at this sample; capped at 16 waypoints per occupant. */
export interface AgentPlannedPath {
  waypoints: Point[];
  continues: boolean;
}

export interface AgentPosition extends Point {
  id: number;
  injury?: number;
  /** Missing in older recordings; empty waypoints mean no current plan. */
  planned_path?: AgentPlannedPath;
}

export interface AnimationFrame {
  pursuit?: PursuitFrame;
  step: number;
  agents: AgentPosition[];
  /** Backend crowd-delay increments since the preceding frame in this stream. */
  congestion_samples?: CongestionSample[];
  /** Physical state at this time; absent in older recordings. */
  blocked_opening_ids?: string[];
  window_states?: WindowFrameState[];
  sheltered?: number;
  disaster_state?: DisasterState;
}

export interface PursuitConfig {
  stalker_start: Point;
  stalker_speed: number;
  survivor_speed: number;
  capture_radius: number;
  avoidance_radius: number;
}
export interface PursuitFrame {
  /** Separate actor, excluded from survivor population and stable survivor IDs. */
  stalker: Point;
  escaped: number;
  caught: { agent_id: number; step: number; position?: Point }[];
  /** Cumulative real first sightings/warnings; absent in older recordings. */
  events?: PursuitEvent[];
}
export interface PursuitEvent {
  step: number;
  event_type: "sighting" | "warning";
  sender_id: number;
  recipient_ids: number[];
  position: Point;
}

export interface AgentStatistics {
  /** Same ID as animation frames. */
  id: number;
  /** Actual accepted travel, including detours, in metres. */
  distance_metres: number;
  /** Collision-rejected ticks; occupants without routes do not accumulate waits. */
  waiting_steps: number;
  waiting_seconds: number;
  /** Time until evacuation, or until the run ended for remaining occupants. */
  elapsed_seconds: number;
  evacuation_step: number | null;
  evacuation_seconds: number | null;
  /** Successful exit; null if this occupant did not evacuate. */
  exit_id: string | null;
  escape_route?: EscapeRoute | null;
  /** Latest route search using personal opening knowledge; false does not prove entrapment. */
  route_found: boolean;
  shelter?: ShelterArrival;
  injury?: number;
  exposure_seconds?: number;
}

export interface SimulationAnalytics {
  /** Actual window commitments and the estimates used then; absent in older recordings. */
  window_decisions?: WindowDecisionHistory;
  agents: AgentStatistics[];
  simulated_seconds: number;
  /** Evacuated occupants only; null when none evacuated. */
  median_evacuation_seconds: number | null;
  total_distance_metres: number;
  total_waiting_seconds: number;
}

export interface WindowDecision {
  step: number;
  agent_id: number;
  window_id: string;
  reason: "estimated_faster" | "no_known_safe_exit";
  estimated_window_seconds: number;
  /** Null means no usable normal-exit estimate was available, never zero travel time. */
  estimated_exit_seconds: number | null;
}

export interface WindowDecisionHistory {
  choices: WindowDecision[];
  /** Records are bounded; use only recorded comparisons if later choices were omitted. */
  truncated: boolean;
}

export interface RecordingMetadata {
  version: 1;
  engine_package_version: string;
  /** Full build-time source revision; null means the build could not be identified. */
  engine_revision: string | null;
  model_version: string;
  contract_version: number;
  /** Nominal stride; event/final frames can occur between these samples. */
  frame_stride_steps: number;
}

export interface SimulationResult extends SimulationMetrics {
  /** Missing in older recordings; never infer their identity from the current server. */
  recording_metadata?: RecordingMetadata;
  agent_modifiers?: AgentModifierRecording;
  termination_reason?:
    | "completed"
    | "step_limit"
    | "no_active_routes"
    | "movement_stagnation"
    | "all_shelters_full";
  /** Absent in older saved results and synthetic fixtures. */
  analytics?: SimulationAnalytics;
  /** Actual opening discoveries and accepted shares; absent in older recordings. */
  communication_events?: CommunicationEvent[];
  /** Personal observations, intentions and outcomes; not additional broadcasts. */
  agent_events?: AgentEvent[];
  frames: AnimationFrame[];
  /** Weighted world positions representing accumulated traffic, not density. */
  traffic_samples: TrafficSample[];
  /** Crowd-delay person-seconds over every physics tick; absent in older results. */
  congestion_samples?: CongestionSample[];
  time_step_seconds: number;
  width: number;
  height: number;
}

export interface CommunicationEvent {
  step: number;
  /** Earlier share-only recordings omitted this; treat those as shared. */
  event_type?: "discovery" | "shared";
  /** Observer for discoveries, sender for shares. IDs remain zero-based. */
  sender_id: number;
  recipient_ids: number[];
  opening_id: string;
  blocked: boolean;
}

export interface AgentEvent {
  step: number;
  agent_id: number;
  kind:
    | "heading_to_exit"
    | "hazard_discovered"
    | "hazard_spreading"
    | "rerouting"
    | "route_unavailable"
    | "window_approach"
    | "window_queue"
    | "window_opening"
    | "window_breaking"
    | "window_traversal"
    | "exposure"
    | "waiting"
    | "yielded_to_agent"
    | "evacuated"
    | "sheltered";
  subject_id?: string;
  position?: Point;
  hazard_kind?: DisasterKind;
}

/** Newline-delimited events from POST /api/simulate/live. */
export type SimulationStreamEvent =
  | { type: "initialized"; agent_modifiers: AgentModifierRecording }
  | { type: "frame"; frame: AnimationFrame }
  | ({ type: "chat" } & LiveChatBatch)
  | { type: "complete"; result: SimulationResult }
  | { type: "error"; error: { code: string; message: string } };

/** A running simulation has no outcome or known duration yet. */
export interface LiveSimulation {
  agent_modifiers?: AgentModifierRecording;
  /** Every delivered backend delay increment accumulated before React batching. */
  congestion_samples?: CongestionSample[];
  /** Recent raw observations used for transient canvas effects. */
  effect_events?: ChatEvent[];
  frame: AnimationFrame | null;
  chat?: ChatHistory;
  status?: "running" | "cancelled";
  speed?: LiveSpeedControl["speed"];
  speed_pending?: boolean;
  control_error?: string;
}

export interface LiveRunQuery {
  run_id?: string;
}

export interface LiveSpeedControl {
  speed: 1 | 2 | 4 | 8;
}

export type ChatEvent = CommunicationEvent | AgentEvent | PursuitEvent;

/** Presentation summaries; the recording retains the original observations. */
export interface ChatSummary {
  key: string;
  event: ChatEvent;
  last_step: number;
  agent_ids: number[];
  recipient_ids: number[];
}

export interface ChatHistory {
  messages: ChatSummary[];
  total: number;
}

export interface LiveChatBatch {
  communication_events: CommunicationEvent[];
  agent_events: AgentEvent[];
}

export interface StressTestConfig {
  max_scenarios: number;
  block_each_exit: boolean;
  obstruction_candidates: Obstruction[];
}

export interface StressTestRequest {
  building: BuildingScenario;
  config: StressTestConfig;
}

export interface ScenarioModifications {
  /** Additional blockers applied to the baseline. */
  blocked_exit_ids: string[];
  added_obstructions: Obstruction[];
}

export interface StressScenarioResult {
  scenario_id: string;
  description: string;
  modifications: ScenarioModifications;
  metrics: SimulationMetrics;
  /** One-based, most severe first. */
  rank: number;
  severity: "low" | "moderate" | "high" | "critical";
}

export interface StressTestResult {
  baseline: SimulationMetrics;
  scenarios: StressScenarioResult[];
}

export interface OptimizeRequest {
  building: BuildingScenario;
  max_candidates: number;
}

export interface OptimizationTrialOutcomes {
  completed: number;
  remaining_total: number;
  trapped_total: number;
}

export interface OptimizationTrialComparison {
  original: OptimizationTrialOutcomes;
  candidate: OptimizationTrialOutcomes;
  improved: number;
  tied: number;
  worsened: number;
  remaining_regressions: number;
  trapped_regressions: number;
  clearance_savings: {
    pairs: number;
    faster: number;
    min_steps: number;
    median_steps: number;
    max_steps: number;
  } | null;
}

export interface OptimizationCandidate {
  building: BuildingScenario;
  metrics: SimulationMetrics;
  rank: number;
  search?: OptimizationTrialComparison;
}

export interface OptimizationResult {
  baseline: SimulationMetrics;
  candidates: OptimizationCandidate[];
  search?: {
    seeds: number[];
    candidates_tested: number;
    original: OptimizationTrialOutcomes;
  };
  validation?: {
    seeds: number[];
    confirmed: boolean;
    comparison: OptimizationTrialComparison;
  };
}

export interface HealthResponse {
  status: "ok";
  service: "exitzero";
}

export interface ApiErrorResponse {
  error: { code: string; message: string };
}

export interface TrafficSample extends Point {
  visits: number;
}

export interface CongestionSample extends Point {
  /** Sum of seconds × speed deficit for occupants with a visibly slowed neighbour. */
  crowd_delay_seconds: number;
}
export interface ComputationCancellationResponse {
  status: "cancelling";
}

export type JobRequest =
  | { kind: "replay"; stress_job_id: string; scenario_id: string }
  | { kind: "simulate"; building: BuildingScenario }
  | { kind: "stress"; request: StressTestRequest }
  | { kind: "optimize"; request: OptimizeRequest };
export interface ScenarioReplay {
  building: BuildingScenario;
  result: SimulationResult;
  stress_job_id: string;
  scenario_id: string;
}
export interface JobSnapshot {
  context?: string;
  id: string;
  server_id: string;
  kind: JobRequest["kind"];
  status:
    "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled";
  progress: {
    evaluations_completed: number;
    evaluations_total: number;
    step: number;
    step_limit: number;
  };
  cached: boolean;
  error: string | null;
}
export interface JobList {
  server_id: string;
  jobs: JobSnapshot[];
}
