import { afterEach, describe, expect, it, vi } from "vitest";
import building from "../../../shared/examples/building.json";
import mock from "../../../shared/examples/simulation.mock.json";
import { ApiError, createApiClient } from "./api";

const client = createApiClient("http://localhost:3001/api/");
const stressRequest = {
  building,
  config: {
    max_scenarios: 10,
    block_each_exit: true,
    obstruction_candidates: [],
  },
};

function respond(body: unknown, status = 200) {
  return vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("API integration contract", () => {
  it("validates window-choice references, chronology and estimated comparisons", async () => {
    const withWindow = {
      ...building,
      windows: [
        { id: "pane", wall_id: building.walls[0]!.id, offset: 0, width: 1 },
      ],
    };
    const choice = {
      step: 0,
      agent_id: 0,
      window_id: "pane",
      reason: "estimated_faster",
      estimated_window_seconds: 5,
      estimated_exit_seconds: 20,
    };
    const analytics = {
      simulated_seconds: 0.1,
      median_evacuation_seconds: 0.1,
      total_distance_metres: 0,
      total_waiting_seconds: 0,
      agents: [
        {
          id: 0,
          distance_metres: 0,
          waiting_steps: 0,
          waiting_seconds: 0,
          elapsed_seconds: 0.1,
          evacuation_step: 1,
          evacuation_seconds: 0.1,
          exit_id: building.exits[0]!.id,
          route_found: true,
        },
        {
          id: 1,
          distance_metres: 0,
          waiting_steps: 0,
          waiting_seconds: 0,
          elapsed_seconds: 0.1,
          evacuation_step: null,
          evacuation_seconds: null,
          exit_id: null,
          route_found: false,
        },
      ],
      window_decisions: { choices: [choice], truncated: false },
    };
    const valid = { ...mock, analytics };
    respond(valid);
    await expect(client.simulate(withWindow)).resolves.toEqual(valid);
    for (const bad of [
      { ...choice, agent_id: 99 },
      { ...choice, window_id: "not-a-window" },
      { ...choice, step: 2 },
      { ...choice, estimated_window_seconds: -1 },
      { ...choice, estimated_window_seconds: 21 },
      { ...choice, estimated_exit_seconds: null },
      { ...choice, reason: "no_known_safe_exit" },
    ]) {
      respond({
        ...valid,
        analytics: {
          ...analytics,
          window_decisions: { choices: [bad], truncated: false },
        },
      });
      await expect(client.simulate(withWindow)).rejects.toMatchObject({
        code: "invalid_response",
      });
    }
    respond({
      ...valid,
      analytics: {
        ...analytics,
        window_decisions: { choices: [choice, choice], truncated: false },
      },
    });
    await expect(client.simulate(withWindow)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
  it("retrieves a reused job result without starting a legacy computation", async () => {
    const {
      status,
      total_population,
      evacuated,
      remaining,
      trapped,
      clearance_steps,
    } = mock;
    const output = {
      baseline: {
        status,
        total_population,
        evacuated,
        remaining,
        trapped,
        clearance_steps,
      },
      candidates: [],
    };
    const job = {
      id: "cached-job",
      server_id: "server",
      kind: "optimize",
      status: "completed",
      cached: true,
      error: null,
      progress: {
        evaluations_completed: 2,
        evaluations_total: 2,
        step: 1,
        step_limit: 10,
      },
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(job)))
      .mockResolvedValueOnce(new Response(JSON.stringify(output)));
    vi.stubGlobal("fetch", fetch);
    const onStatus = vi.fn();
    await expect(
      client.optimize(
        { building, max_candidates: 1 },
        undefined,
        "new-request",
        onStatus,
      ),
    ).resolves.toEqual(output);
    expect(onStatus).toHaveBeenCalledWith(job);
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://localhost:3001/api/jobs",
      "http://localhost:3001/api/jobs/cached-job/result",
    ]);
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({
      id: "new-request",
      request: { kind: "optimize", request: { building, max_candidates: 1 } },
    });
  });
  it("sends the same cancellation identity and signal for batch work and a keepalive Stop", async () => {
    const controller = new AbortController();
    const {
      status,
      total_population,
      evacuated,
      remaining,
      trapped,
      clearance_steps,
    } = mock;
    respond({
      baseline: {
        status,
        total_population,
        evacuated,
        remaining,
        trapped,
        clearance_steps,
      },
      candidates: [],
    });
    await client.optimize(
      { building, max_candidates: 1 },
      controller.signal,
      "run-123",
    );
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("/optimize"),
      expect.objectContaining({
        signal: controller.signal,
        headers: expect.objectContaining({ "X-Computation-Id": "run-123" }),
      }),
    );
    respond({ status: "cancelling" });
    await expect(client.cancelComputation("run-123")).resolves.toEqual({
      status: "cancelling",
    });
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("/computations/run-123/cancel"),
      expect.objectContaining({ method: "POST", keepalive: true }),
    );
    respond({ status: "completed" });
    await expect(client.cancelComputation("run-123")).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
  it("accepts recorded window diagnostics and rejects approaching IDs duplicated in the queue", async () => {
    const withWindow = {
      ...building,
      windows: [
        { id: "pane", wall_id: building.walls[0]!.id, offset: 0, width: 1 },
      ],
    };
    const state = {
      window_id: "pane",
      state: "intact",
      preparation_ready_step: null,
      queue_agent_ids: [] as number[],
      traversing_agent_id: null,
      traversal_earliest_finish_step: null,
      approaching_agent_ids: [mock.frames[0]!.agents[0]!.id],
      unavailable_reason: "No route to the configured indoor approach.",
    };
    const response = (windowState: typeof state) => ({
      ...mock,
      frames: [
        { ...mock.frames[0]!, window_states: [windowState] },
        ...mock.frames.slice(1),
      ],
    });
    const valid = response(state);
    respond(valid);
    await expect(client.simulate(withWindow)).resolves.toEqual(valid);
    respond(
      response({ ...state, queue_agent_ids: state.approaching_agent_ids }),
    );
    await expect(client.simulate(withWindow)).rejects.toMatchObject({
      code: "invalid_response",
    });
    respond(response({ ...state, approaching_agent_ids: [4294967295] }));
    await expect(client.simulate(withWindow)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
  it("accepts optional communication events and rejects invented IDs, recipients or future times", async () => {
    const event = {
      step: 0,
      sender_id: mock.frames[0]!.agents[0]!.id,
      recipient_ids: [mock.frames[0]!.agents[1]!.id],
      opening_id: building.exits[0]!.id,
      blocked: true,
    };
    const result = { ...mock, communication_events: [event] };
    respond(result);
    await expect(client.simulate(building)).resolves.toEqual(result);
    const discovery = { ...event, event_type: "discovery", recipient_ids: [] };
    const typed = {
      ...result,
      communication_events: [discovery, { ...event, event_type: "shared" }],
    };
    respond(typed);
    await expect(client.simulate(building)).resolves.toEqual(typed);
    for (const bad of [
      { ...event, event_type: "discovery" },
      { ...event, event_type: "shared", recipient_ids: [] },
      { ...event, event_type: "invented" },
      { ...event, sender_id: 4294967295 },
      { ...event, recipient_ids: [event.sender_id] },
      { ...event, recipient_ids: [4294967295] },
      { ...event, recipient_ids: [] },
      {
        ...event,
        recipient_ids: [event.recipient_ids[0], event.recipient_ids[0]],
      },
      { ...event, opening_id: "missing-opening" },
      { ...event, step: 100000 },
    ]) {
      respond({ ...result, communication_events: [bad] });
      await expect(client.simulate(building)).rejects.toMatchObject({
        code: "invalid_response",
      });
    }
    respond({ ...result, communication_events: [event, event] });
    await expect(client.simulate(building)).rejects.toMatchObject({
      code: "invalid_response",
    });
    respond({
      ...result,
      communication_events: [
        { ...event, step: mock.frames.at(-1)!.step },
        event,
      ],
    });
    await expect(client.simulate(building)).rejects.toMatchObject({
      code: "invalid_response",
    });
    respond(mock);
    await expect(client.simulate(building)).resolves.toEqual(mock);
  });
  it("accepts explicit window route counts and rejects inconsistent totals or queue IDs", async () => {
    // Synthetic contract test data only; the API never manufactures these outcomes.
    const result = {
      ...mock,
      evacuated_by_route: {
        normal_exit: mock.evacuated - 1,
        emergency_window: 1,
      },
    };
    respond(result);
    await expect(client.simulate(building)).resolves.toEqual(result);
    respond({
      ...result,
      evacuated_by_route: { normal_exit: 0, emergency_window: 0 },
    });
    await expect(client.simulate(building)).rejects.toMatchObject({
      code: "invalid_response",
    });
    respond({
      ...result,
      frames: [
        {
          ...mock.frames[0],
          window_states: [
            {
              window_id: "pane",
              state: "opening",
              preparation_ready_step: 10,
              queue_agent_ids: [4294967295],
              traversing_agent_id: null,
              traversal_earliest_finish_step: null,
            },
          ],
        },
      ],
    });
    await expect(client.simulate(building)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
  it("reads health and normalizes the base URL", async () => {
    respond({ status: "ok", service: "exitzero" });
    await expect(client.health()).resolves.toEqual({
      status: "ok",
      service: "exitzero",
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:3001/api/health",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("uses the same-origin proxy by default", async () => {
    respond({ status: "ok", service: "exitzero" });
    await createApiClient().health();
    expect(fetch).toHaveBeenCalledWith("/api/health", expect.any(Object));
  });

  it("uses the address supplied by the desktop host", async () => {
    vi.stubGlobal("__EXITZERO_API_BASE_URL__", "http://127.0.0.1:4321/api");
    respond({ status: "ok", service: "exitzero" });
    await createApiClient().health();
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4321/api/health",
      expect.any(Object),
    );
  });

  it("rejects a health response with the wrong service", async () => {
    respond({ status: "ok", service: "another-service" });
    await expect(client.health()).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("sends snake_case building JSON and accepts a valid simulation fixture", async () => {
    respond(mock);
    await expect(client.simulate(building)).resolves.toEqual(mock);
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:3001/api/simulate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(building),
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  it("preserves structured 501 errors on all computation endpoints", async () => {
    respond(
      {
        error: { code: "not_implemented", message: "No computation has run." },
      },
      501,
    );
    for (const run of [
      () => client.simulate(building),
      () => client.stressTest(stressRequest),
      () => client.optimize({ building, max_candidates: 10 }),
    ]) {
      await expect(run()).rejects.toMatchObject({
        status: 501,
        code: "not_implemented",
        message: "No computation has run.",
      });
    }
  });

  it("preserves validation errors", async () => {
    respond(
      { error: { code: "validation_error", message: "Invalid spawn count." } },
      422,
    );
    await expect(client.simulate(building)).rejects.toMatchObject({
      status: 422,
      code: "validation_error",
    });
  });

  it("handles unstructured HTTP errors", async () => {
    respond({ unexpected: true }, 503);
    await expect(client.health()).rejects.toMatchObject({
      status: 503,
      code: "http_error",
    });
  });

  it("rejects HTML responses with a typed error", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("<html>Server error</html>", { status: 502 }),
        ),
    );
    await expect(client.health()).rejects.toMatchObject({
      status: 502,
      code: "invalid_response",
    });
  });

  it("reports network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed")),
    );
    await expect(client.health()).rejects.toBeInstanceOf(ApiError);
    await expect(client.health()).rejects.toMatchObject({
      status: 0,
      code: "network_error",
    });
  });

  it("preserves cancellation instead of reporting an offline backend", async () => {
    const controller = new AbortController();
    controller.abort();
    const error = new DOMException("Aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error));
    await expect(client.health(controller.signal)).rejects.toBe(error);
  });

  it("rejects results that falsely claim completion", async () => {
    respond({ ...mock, status: "completed" });
    await expect(client.simulate(building)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("preserves backend congestion totals and frame increments, including an empty computed map", async () => {
    const sample = { x: 2.75, y: 1.5, crowd_delay_seconds: 0.075 };
    for (const congestion_samples of [[], [sample]]) {
      const recording = {
        ...mock,
        congestion_samples,
        frames: mock.frames.map((frame, index) => ({
          ...frame,
          congestion_samples: index === 0 ? [] : congestion_samples,
        })),
      };
      respond(recording);
      await expect(client.simulate(building)).resolves.toEqual(recording);
    }
    respond(mock);
    await expect(client.simulate(building)).resolves.toEqual(mock);
  });

  it.each([
    { x: 4.01, y: 1, crowd_delay_seconds: 0.1 },
    { x: 1, y: 3.01, crowd_delay_seconds: 0.1 },
    { x: 1, y: 1, crowd_delay_seconds: -0.1 },
    { x: 1, y: 1, crowd_delay_seconds: Infinity },
    { x: NaN, y: 1, crowd_delay_seconds: 0.1 },
  ])(
    "rejects invalid congestion totals and frame source positions %#",
    async (sample) => {
      for (const invalid of [
        { ...mock, congestion_samples: [sample] },
        {
          ...mock,
          frames: mock.frames.map((frame, index) => ({
            ...frame,
            congestion_samples: index === 0 ? [] : [sample],
          })),
        },
      ]) {
        respond(invalid);
        await expect(client.simulate(building)).rejects.toMatchObject({
          code: "invalid_response",
        });
      }
    },
  );

  it("rejects inconsistent totals, traffic positions, and frames", async () => {
    for (const invalid of [
      { ...mock, evacuated: 2 },
      { ...mock, trapped: 2 },
      { ...mock, traffic_samples: [{ x: 99, y: 0, visits: 1 }] },
      { ...mock, frames: [{ step: 0, agents: [{ id: 0, x: 99, y: 0 }] }] },
      {
        ...mock,
        frames: [
          { step: 0, agents: [] },
          { step: 0, agents: [] },
        ],
      },
      {
        ...mock,
        frames: [
          {
            step: 0,
            agents: [
              { id: 0, x: 1, y: 1 },
              { id: 0, x: 2, y: 1 },
            ],
          },
        ],
      },
    ]) {
      respond(invalid);
      await expect(client.simulate(building)).rejects.toMatchObject({
        code: "invalid_response",
      });
    }
  });

  it("accepts typed stress and optimization responses", async () => {
    const baseline = {
      status: "incomplete",
      total_population: 2,
      evacuated: 1,
      remaining: 1,
      trapped: 1,
      clearance_steps: null,
    };
    const stress = {
      baseline,
      scenarios: [
        {
          scenario_id: "block-west",
          description: "West exit blocked",
          modifications: { blocked_exit_ids: ["west"], added_obstructions: [] },
          metrics: baseline,
          rank: 1,
          severity: "critical",
        },
      ],
    };
    respond(stress);
    await expect(client.stressTest(stressRequest)).resolves.toEqual(stress);
    const optimization = { baseline, candidates: [] };
    respond(optimization);
    await expect(
      client.optimize({ building, max_candidates: 10 }),
    ).resolves.toEqual(optimization);

    const original = { completed: 0, remaining_total: 1, trapped_total: 1 };
    const comparison = {
      original,
      candidate: { completed: 1, remaining_total: 0, trapped_total: 0 },
      improved: 1,
      tied: 0,
      worsened: 0,
      remaining_regressions: 0,
      trapped_regressions: 0,
      clearance_savings: null,
    };
    const paired = {
      baseline,
      candidates: [
        {
          building,
          rank: 1,
          search: comparison,
          metrics: {
            ...baseline,
            status: "completed",
            evacuated: 2,
            remaining: 0,
            trapped: 0,
            clearance_steps: 80,
          },
        },
      ],
      search: { seeds: [42], candidates_tested: 1, original },
      validation: { seeds: [43], confirmed: true, comparison },
    };
    respond(paired);
    await expect(
      client.optimize({ building, max_candidates: 10 }),
    ).resolves.toEqual(paired);
  });
});
