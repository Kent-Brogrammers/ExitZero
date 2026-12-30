use super::{geometry::Geometry, math, navigation::Navigation, simulate};
use crate::models::{
    BuildingScenario, Opening, Point, SimulationResult, SimulationStatus, SpawnZone, Wall,
};
use std::collections::BTreeMap;

fn room() -> BuildingScenario {
    BuildingScenario {
        personality_fraction: None,
        spawn_modifier_ids: None,
        agent_modifiers: vec![],
        agent_speed_variation: None,

        placed_occupants: vec![],
        pursuit: None,
        tornado_zones: vec![],
        disaster: None,
        width: 10.0,
        height: 10.0,
        walls: [
            ("north", 0.0, 0.0, 10.0, 0.0),
            ("east", 10.0, 0.0, 10.0, 10.0),
            ("south", 10.0, 10.0, 0.0, 10.0),
            ("west", 0.0, 10.0, 0.0, 0.0),
        ]
        .into_iter()
        .map(|(id, x, y, end_x, end_y)| Wall {
            name: None,
            id: id.into(),
            start: Point { x, y },
            end: Point { x: end_x, y: end_y },
            thickness: 0.2,
        })
        .collect(),
        doors: vec![],
        exits: vec![Opening {
            name: None,
            id: "north_exit".into(),
            wall_id: "north".into(),
            offset: 3.0,
            width: 4.0,
        }],
        // Diameter-sized zones pin the audited positions exactly, using the
        // production spawner without overriding IDs, seeds, or initial frames.
        spawn_zones: vec![
            pinned_zone("left", 1.0, 1.0),
            pinned_zone("right", 9.0, 1.0),
        ],
        blocked_exit_ids: vec![],
        awareness: Default::default(),
        opening_events: vec![],
        obstructions: vec![],
        stair_areas: vec![],
        windows: vec![],
        window_escape_context: None,
        agent_radius: 0.2,
        time_step_seconds: 0.1,
        seed: 42,
        max_steps: 1000,
    }
}

#[test]
fn mixed_population_step_zero_is_complete_actual_and_retained_when_sampled() {
    let mut scenario = room();
    scenario.placed_occupants = serde_json::from_value(serde_json::json!([
        {"id":"exact", "x":5.0, "y":0.4}
    ]))
    .unwrap();
    scenario.spawn_zones = vec![SpawnZone {
        x: 2.0,
        y: 3.0,
        width: 6.0,
        height: 3.0,
        count: 2,
        ..pinned_zone("area", 5.0, 5.0)
    }];
    // Three occupants force stride > 1 without a large/slow crowd fixture.
    scenario.max_steps = 100_000;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert!(
        result
            .recording_metadata
            .as_ref()
            .unwrap()
            .frame_stride_steps
            > 1
    );
    let starts = initial_positions(&result);
    assert_eq!(starts.keys().copied().collect::<Vec<_>>(), vec![0, 1, 2]);
    assert_eq!(result.frames[0].agents.len(), 3);
    assert_eq!(starts[&0], (5.0, 0.4));
    for id in [1, 2] {
        let (x, y) = starts[&id];
        assert!((2.2..=7.8).contains(&x) && (3.2..=5.8).contains(&y));
    }
    let geometry = Geometry::new(&scenario);
    for (id, &(x, y)) in &starts {
        assert!(geometry.can_stand_at(Point { x, y }));
        for (_, &(other_x, other_y)) in starts.range((id + 1)..) {
            assert!((x - other_x).hypot(y - other_y) >= 2.0 * scenario.agent_radius);
        }
    }
    assert_eq!(starts, initial_positions(&simulate(&scenario).unwrap()));
    assert!(
        result
            .frames
            .windows(2)
            .all(|pair| pair[0].step < pair[1].step)
    );
    assert_eq!(
        result.frames.last().unwrap().step,
        result.metrics.clearance_steps.unwrap()
    );
    assert!(result.frames.last().unwrap().agents.is_empty());
}

#[test]
fn step_zero_survives_immediate_termination_and_one_tick_limit() {
    use crate::models::TerminationReason;
    let mut scenario = room();
    let expected = BTreeMap::from([(0, (1.0, 1.0)), (1, (9.0, 1.0))]);
    // A body-narrow opening has no route from initialization. Disable discovery
    // so no new observation legitimately keeps the run active for another tick.
    scenario.exits[0].width = 0.3;
    scenario.awareness.sight_range_metres = 0.0;
    scenario.awareness.communication_range_metres = 0.0;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(initial_positions(&result), expected);
    assert_eq!(result.frames.len(), 1);
    assert!(matches!(
        result.termination_reason,
        Some(TerminationReason::NoActiveRoutes)
    ));
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.trapped + result.metrics.remaining, 2);
    assert_eq!(result.metrics.clearance_steps, None);

    scenario = room();
    scenario.max_steps = 1;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(initial_positions(&result), expected);
    assert_eq!(
        result.frames.iter().map(|f| f.step).collect::<Vec<_>>(),
        vec![0, 1]
    );
    assert!(matches!(
        result.termination_reason,
        Some(TerminationReason::StepLimit)
    ));
    assert_ne!(result.frames[0].agents[0].y, result.frames[1].agents[0].y);
}

#[test]
fn recordings_report_the_actual_termination_branch() {
    use crate::models::TerminationReason;
    let mut scenario = room();
    assert!(matches!(
        simulate(&scenario).unwrap().termination_reason,
        Some(TerminationReason::Completed)
    ));
    scenario.max_steps = 1;
    assert!(matches!(
        simulate(&scenario).unwrap().termination_reason,
        Some(TerminationReason::StepLimit)
    ));
    scenario.max_steps = 1000;
    scenario.blocked_exit_ids.push("north_exit".into());
    assert!(matches!(
        simulate(&scenario).unwrap().termination_reason,
        Some(TerminationReason::NoActiveRoutes)
    ));
}

#[test]
fn symmetric_agents_take_turns_through_a_single_file_interior_door() {
    for width in [0.65, 0.75, 0.9] {
        for spread in [0.21, 0.3, 0.5, 1.0] {
            for y in [4.0, 4.4, 4.65] {
                let mut scenario = room();
                scenario.exits[0].wall_id = "south".into();
                scenario.exits[0].offset = 1.0;
                scenario.exits[0].width = 1.0;
                scenario.exits.push(Opening {
                    id: "south_west".into(),
                    name: None,
                    wall_id: "south".into(),
                    offset: 7.0,
                    width: 1.0,
                });
                scenario.walls.push(Wall {
                    id: "partition".into(),
                    name: None,
                    start: Point { x: 0.0, y: 5.0 },
                    end: Point { x: 10.0, y: 5.0 },
                    thickness: 0.2,
                });
                scenario.doors.push(Opening {
                    id: "narrow".into(),
                    name: None,
                    wall_id: "partition".into(),
                    offset: 5.0 - width / 2.0,
                    width,
                });
                scenario.spawn_zones = vec![
                    pinned_zone("left", 5.0 - spread, y),
                    pinned_zone("right", 5.0 + spread, y),
                ];
                scenario.max_steps = 400;
                let result = simulate(&scenario).unwrap();
                assert_eq!(
                    result.metrics.status,
                    SimulationStatus::Completed,
                    "width={width}, spread={spread}, y={y}, final={:?}",
                    result.frames.last()
                );
                assert_collision_free(&scenario, &result);
            }
        }
    }
}

#[test]
fn converging_moves_yield_one_agent_instead_of_stopping_both() {
    let before = [Point { x: 4.5, y: 4.0 }, Point { x: 5.5, y: 4.0 }];
    let target = Point { x: 5.0, y: 4.5 };
    let mut proposed = [target, target];
    super::motion::resolve_collisions(&before, &mut proposed, &[true, true], 0.2);
    assert!(math::distance_to_point(before[0], proposed[0]) > 0.5);
    assert!(math::distance_to_point(before[1], proposed[1]) < 1e-10);
    assert!(!math::moving_circles_overlap(
        before[0],
        proposed[0],
        0.2,
        before[1],
        proposed[1],
        0.2
    ));
}

#[test]
fn expected_exit_time_follows_the_learned_detour_instead_of_straight_line_distance() {
    let mut scenario = room();
    scenario.awareness.sight_range_metres = 100.0;
    scenario.walls.push(Wall {
        id: "partition".into(),
        name: None,
        start: Point { x: 0.0, y: 5.0 },
        end: Point { x: 9.0, y: 5.0 },
        thickness: 0.2,
    });
    let mut person = super::agent::Agent::new(0, Point { x: 5.0, y: 8.0 });
    for wall in &scenario.walls {
        person.known_walls.insert(
            wall.id.clone(),
            vec![super::perception::WallSpan {
                start: 0.0,
                end: wall.length(),
            }],
        );
    }
    let mut beliefs = super::awareness::BeliefMaps::new(&scenario, &[]);
    let (map, navigation) = beliefs.for_agent(&person);
    let route = navigation.find_route(person.position, map).unwrap();
    assert!(route.waypoints.len() > 1);
    let exact = super::navigation::route_cost(
        person.position,
        &route.waypoints,
        &super::congestion::CrowdForecast::default(),
        scenario.agent_radius,
    ) / super::motion::WALKING_SPEED;
    let direct = math::distance_to_point(person.position, *route.waypoints.last().unwrap())
        / super::motion::WALKING_SPEED;
    let expected = super::expected_exit_seconds(
        &scenario,
        &[person],
        &[false],
        &[Some(route)],
        &[0],
        &mut beliefs,
    )[0];
    assert!(
        (expected - exact).abs() < 1e-9,
        "elapsed time follows the learned detour without counting routing penalties as seconds"
    );
    assert!(expected > direct + 1.0);
}

#[test]
fn recorded_plans_are_real_remaining_routes_and_live_samples_agree() {
    let mut scenario = room();
    scenario.max_steps = 4;
    let mut live = Vec::new();
    let result = super::simulate_live(&scenario, &mut |frame| {
        live.push(frame.clone());
        true
    })
    .unwrap();
    result.validate().unwrap();
    let geometry = Geometry::new(&scenario);
    for recorded in &result.frames {
        let streamed = live
            .iter()
            .find(|frame| frame.step == recorded.step)
            .unwrap();
        assert_eq!(
            serde_json::to_value(recorded).unwrap(),
            serde_json::to_value(streamed).unwrap()
        );
        for agent in &recorded.agents {
            let plan = agent.planned_path.as_ref().unwrap();
            assert!(!plan.waypoints.is_empty());
            assert!(!plan.continues);
            let mut from = Point {
                x: agent.x,
                y: agent.y,
            };
            for &to in &plan.waypoints {
                assert!(
                    recorded.step == 0 || geometry.can_move(from, to),
                    "observed route must be clear; initial routes can cross unknown walls"
                );
                from = to;
            }
            assert!(geometry.at_exit(from, "north_exit"));
        }
    }
}

#[test]
fn planned_path_snapshots_are_bounded_and_validate_legacy_absence() {
    use crate::models::AgentPlannedPath;
    let plan = AgentPlannedPath::snapshot((0..100).map(|_| Point { x: 1.0, y: 1.0 }));
    assert_eq!(plan.waypoints.len(), 16);
    assert!(plan.continues);
    let mut scenario = room();
    scenario.max_steps = 1;
    let mut result = simulate(&scenario).unwrap();
    result.frames[0].agents[0].planned_path = Some(plan);
    result.validate().unwrap();
    result.frames[0].agents[0]
        .planned_path
        .as_mut()
        .unwrap()
        .waypoints[0]
        .x = f64::NAN;
    assert!(result.validate().is_err());
    result.frames[0].agents[0].planned_path = None;
    result.validate().unwrap();
    let json = serde_json::to_value(&result).unwrap();
    assert!(json["frames"][0]["agents"][0].get("planned_path").is_none());
    let restored: SimulationResult = serde_json::from_value(json).unwrap();
    assert!(restored.frames[0].agents[0].planned_path.is_none());
}

#[test]
fn unlimited_vision_immediately_changes_every_visible_witness_destination() {
    for kind in [
        crate::models::DisasterKind::Fire,
        crate::models::DisasterKind::GasLeak,
    ] {
        let mut scenario = room();
        scenario.exits.push(Opening {
            id: "south_exit".into(),
            name: None,
            wall_id: "south".into(),
            offset: 3.0,
            width: 4.0,
        });
        scenario.spawn_zones = vec![
            pinned_zone("witness", 5.0, 0.9),
            pinned_zone("hears_witness", 5.0, 2.9),
            pinned_zone("hears_relay", 5.0, 4.9),
        ];
        scenario.awareness.sight_range_metres = 0.65;
        scenario.awareness.communication_range_metres = 2.1;
        scenario.disaster = Some(crate::models::Disaster {
            kind,
            center: Point { x: 5.0, y: 0.2 },
            radius: 0.2,
            dynamics: None,
        });
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        assert_eq!(
            result.metrics.status,
            SimulationStatus::Completed,
            "{kind:?}"
        );
        let recipient = &result.frames[1].agents[1];
        assert!(
            recipient.y > 2.9,
            "the distant witness should turn away on seeing the hazard"
        );
        assert!(
            result.frames[1].agents[2].y > 4.9,
            "distance does not prevent a direct sighting"
        );
        assert!(
            result
                .analytics
                .as_ref()
                .unwrap()
                .agents
                .iter()
                .all(|a| { a.exit_id.as_deref() == Some("south_exit") && a.injury == 0.0 })
        );
        assert_collision_free(&scenario, &result);
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            serde_json::to_value(simulate(&scenario).unwrap()).unwrap()
        );
    }
}

#[test]
fn danger_avoiding_routes_allow_outward_escape_but_reject_entry_and_inward_crossings() {
    let mut scenario = room();
    scenario.disaster = Some(crate::models::Disaster {
        kind: crate::models::DisasterKind::GasLeak,
        center: Point { x: 5.0, y: 5.0 },
        radius: 1.0,
        dynamics: None,
    });
    let geometry = Geometry::new(&scenario);
    assert!(!geometry.avoids_known_danger(Point { x: 2.0, y: 5.0 }, Point { x: 8.0, y: 5.0 }));
    assert!(!geometry.avoids_known_danger(Point { x: 5.5, y: 5.0 }, Point { x: 4.0, y: 5.0 }));
    assert!(!geometry.avoids_known_danger(Point { x: 5.5, y: 5.0 }, Point { x: 2.0, y: 5.0 }));
    assert!(geometry.avoids_known_danger(Point { x: 5.0, y: 5.0 }, Point { x: 8.0, y: 5.0 }));
    assert!(geometry.avoids_known_danger(Point { x: 5.5, y: 5.0 }, Point { x: 8.0, y: 5.0 }));
}

#[test]
fn overlapping_fire_patches_allow_escape_without_reentry_into_separate_danger() {
    use crate::models::{Disaster, DisasterKind, HazardArea};
    let mut scenario = room();
    scenario.disaster = Some(Disaster {
        kind: DisasterKind::Fire,
        center: Point { x: 5.5, y: 5.0 },
        radius: 0.5,
        dynamics: None,
    });
    let mut geometry = Geometry::new(&scenario);
    geometry.hazard_areas = [
        Point { x: 5.5, y: 5.0 },
        Point { x: 4.75, y: 5.433 },
        Point { x: 4.75, y: 4.567 },
    ]
    .into_iter()
    .enumerate()
    .map(|(id, center)| HazardArea {
        id: id as u32,
        revision: 0,
        center,
        radius: 0.5,
    })
    .collect();
    let from = Point { x: 5.0, y: 5.0 };
    let clear = Point { x: 5.0, y: 2.0 };
    assert!(geometry.is_in_known_danger(from));
    assert!(geometry.avoids_known_danger(from, clear));
    assert!(!geometry.avoids_known_danger(clear, from));
    let route = Navigation::new(&scenario, &geometry)
        .find_route_avoiding_danger(from, &geometry)
        .expect("overlapping exposure must not rule out every escape direction");
    let mut previous = from;
    for point in route.waypoints {
        assert!(geometry.can_move(previous, point));
        assert!(geometry.avoids_known_danger(previous, point));
        previous = point;
    }
    assert!(!geometry.is_in_known_danger(previous));

    geometry.hazard_areas.push(HazardArea {
        id: 3,
        revision: 0,
        center: Point { x: 5.0, y: 0.8 },
        radius: 0.25,
    });
    assert!(geometry.avoids_known_danger(from, clear));
    assert!(
        !geometry.avoids_known_danger(from, Point { x: 5.0, y: 0.0 }),
        "escape cannot leave one fire and cross a separate fire"
    );
}

#[test]
fn fire_exposure_ring_keeps_an_exit_available_until_core_contact() {
    let mut scenario = room();
    scenario.disaster = Some(crate::models::Disaster {
        kind: crate::models::DisasterKind::Fire,
        center: Point { x: 5.0, y: 1.4 },
        radius: 1.0,
        dynamics: None,
    });
    let geometry = Geometry::new(&scenario);
    assert!(!geometry.opening_is_unsafe("north_exit"));
    assert!(geometry.exit_segment("north_exit").is_some());
    assert!(
        Navigation::new(&scenario, &geometry)
            .find_route(Point { x: 5.0, y: 5.0 }, &geometry)
            .is_some()
    );
    scenario.disaster.as_mut().unwrap().center.y = 1.0;
    assert!(
        Geometry::new(&scenario)
            .exit_segment("north_exit")
            .is_none()
    );
}

#[test]
fn exposed_people_seek_clear_floor_when_all_exits_are_blocked() {
    for kind in [
        crate::models::DisasterKind::Fire,
        crate::models::DisasterKind::GasLeak,
    ] {
        let mut scenario = room();
        scenario.spawn_zones = vec![pinned_zone("inside", 5.0, 5.0)];
        scenario.blocked_exit_ids = vec!["north_exit".into()];
        scenario.awareness.sight_range_metres = 30.0;
        scenario.disaster = Some(crate::models::Disaster {
            kind,
            center: Point { x: 5.0, y: 5.0 },
            radius: 1.0,
            dynamics: None,
        });
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        let last = &result.frames.last().unwrap().agents[0];
        assert!(
            !Geometry::new(&scenario).is_in_known_danger(Point {
                x: last.x,
                y: last.y
            }),
            "{kind:?}: person should leave exposure even without an evacuation route"
        );
        assert_eq!(result.metrics.evacuated, 0);
        assert_eq!(result.metrics.remaining, 1);
        assert_ne!(result.metrics.status, SimulationStatus::Completed);
        assert!(result.metrics.clearance_steps.is_none());
        assert_collision_free(&scenario, &result);
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            serde_json::to_value(simulate(&scenario).unwrap()).unwrap()
        );
    }
}

#[test]
fn escaping_fire_locally_does_not_prevent_using_an_exit_that_reopens() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("inside", 5.0, 5.0)];
    scenario.blocked_exit_ids = vec!["north_exit".into()];
    scenario.awareness.sight_range_metres = 30.0;
    scenario
        .opening_events
        .push(crate::models::OpeningStateChange {
            step: 80,
            opening_id: "north_exit".into(),
            blocked: false,
        });
    scenario.disaster = Some(crate::models::Disaster {
        kind: crate::models::DisasterKind::Fire,
        center: Point { x: 5.0, y: 5.0 },
        radius: 1.0,
        dynamics: None,
    });
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(result.metrics.evacuated, 1);
    assert_eq!(result.metrics.remaining, 0);
    for frame in &result.frames {
        let geometry = Geometry::with_blocked_openings(
            &scenario,
            &[],
            frame
                .blocked_opening_ids
                .as_ref()
                .unwrap()
                .iter()
                .cloned()
                .collect(),
        );
        for agent in &frame.agents {
            assert!(geometry.can_stand_at(Point {
                x: agent.x,
                y: agent.y
            }));
        }
    }
    // The general swept-path helper uses a fixed layout; the frame checks
    // above additionally enforce the initially closed opening until it reopens.
    scenario.blocked_exit_ids.clear();
    assert_collision_free(&scenario, &result);
}

#[test]
fn live_frames_arrive_during_physics_and_preserve_the_recording() {
    let scenario = room();
    let expected = simulate(&scenario).unwrap();
    let mut streamed = Vec::new();
    let result = super::simulate_live(&scenario, &mut |frame| {
        streamed.push(frame.clone());
        true
    })
    .unwrap();
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        serde_json::to_value(expected).unwrap()
    );
    assert_eq!(
        serde_json::to_value(streamed).unwrap(),
        serde_json::to_value(result.frames).unwrap()
    );
}

#[test]
fn an_unknown_exit_state_does_not_change_distant_crowd_guidance() {
    let mut open = room();
    open.spawn_zones = vec![
        pinned_zone("left", 4.6, 4.0),
        pinned_zone("right", 5.4, 4.0),
    ];
    open.awareness.sight_range_metres = 0.0;
    open.awareness.communication_range_metres = 0.0;
    open.max_steps = 20;
    let mut closed = open.clone();
    closed.blocked_exit_ids = vec!["north_exit".into()];
    let open_result = simulate(&open).unwrap();
    let closed_result = simulate(&closed).unwrap();
    assert_eq!(open_result.frames.len(), closed_result.frames.len());
    for (open_frame, closed_frame) in open_result.frames.iter().zip(&closed_result.frames) {
        assert!(
            open_frame.agents.iter().all(|agent| agent.y > 0.8),
            "stay outside local wall avoidance range"
        );
        assert_eq!(
            serde_json::to_value(&open_frame.agents).unwrap(),
            serde_json::to_value(&closed_frame.agents).unwrap(),
            "unknown closure changed steering at step {}",
            open_frame.step
        );
    }
}

#[test]
fn a_hidden_wall_does_not_reveal_an_unobserved_exit_closure() {
    let mut open: BuildingScenario = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../shared/examples/building.json"
    )))
    .unwrap();
    open.awareness.sight_range_metres = 0.0;
    open.awareness.communication_range_metres = 0.0;
    open.max_steps = 2;
    let mut covered = open.clone();
    covered.walls.push(Wall {
        id: "cover".into(),
        name: None,
        start: Point { x: 2.0, y: 9.0 },
        end: Point { x: 2.0, y: 12.0 },
        thickness: 0.2,
    });
    let expected = simulate(&open).unwrap();
    let actual = simulate(&covered).unwrap();
    assert_eq!(
        serde_json::to_value(&expected.frames[0].agents).unwrap(),
        serde_json::to_value(&actual.frames[0].agents).unwrap()
    );
    for (a, b) in expected.frames.iter().zip(&actual.frames) {
        assert_eq!(
            serde_json::to_value(&a.agents).unwrap(),
            serde_json::to_value(&b.agents).unwrap(),
            "hidden walls must not disclose an exit's unseen closure"
        );
    }
}

#[test]
fn mid_run_exit_closure_is_discovered_and_agents_use_another_exit() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 5.0)];
    scenario.exits.push(Opening {
        id: "south_exit".into(),
        name: None,
        wall_id: "south".into(),
        offset: 3.0,
        width: 4.0,
    });
    scenario.opening_events = vec![crate::models::OpeningStateChange {
        step: 10,
        opening_id: "north_exit".into(),
        blocked: true,
    }];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(
        result.analytics.as_ref().unwrap().agents[0]
            .exit_id
            .as_deref(),
        Some("south_exit")
    );
    // Closure discovery must override commitment before its three-second hold
    // expires, even though turning toward the south reverses the route.
    let at_closure = &result
        .frames
        .iter()
        .find(|frame| frame.step == 10)
        .unwrap()
        .agents[0];
    let reacted = &result
        .frames
        .iter()
        .find(|frame| frame.step == 30)
        .unwrap()
        .agents[0];
    assert!(reacted.y > at_closure.y + 0.2);
    assert!(result.frames.iter().filter(|f| f.step >= 10).all(|f| {
        f.blocked_opening_ids
            .as_ref()
            .unwrap()
            .contains(&"north_exit".into())
    }));
    assert!(
        result.frames.iter().filter(|f| f.step < 10).all(|f| f
            .blocked_opening_ids
            .as_ref()
            .unwrap()
            .is_empty())
    );
    for pair in result.frames.windows(2) {
        let mask = pair[0]
            .blocked_opening_ids
            .as_ref()
            .unwrap()
            .iter()
            .cloned()
            .collect();
        let geometry = Geometry::with_blocked_openings(&scenario, &[], mask);
        for agent in &pair[0].agents {
            if let Some(next) = pair[1].agents.iter().find(|a| a.id == agent.id) {
                assert!(geometry.can_move(
                    Point {
                        x: agent.x,
                        y: agent.y
                    },
                    Point {
                        x: next.x,
                        y: next.y
                    }
                ));
            }
        }
    }
}

#[test]
fn a_future_reopening_keeps_a_run_alive_until_agents_can_discover_it() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 1.0)];
    scenario.blocked_exit_ids = vec!["north_exit".into()];
    scenario.opening_events = vec![crate::models::OpeningStateChange {
        step: 20,
        opening_id: "north_exit".into(),
        blocked: false,
    }];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert!(
        result.analytics.as_ref().unwrap().agents[0]
            .evacuation_step
            .unwrap()
            > 20
    );
}

#[test]
fn an_unseen_closed_door_is_never_traversed() {
    let mut scenario = room();
    scenario.walls.push(Wall {
        id: "partition".into(),
        name: None,
        start: Point { x: 0.0, y: 5.0 },
        end: Point { x: 10.0, y: 5.0 },
        thickness: 0.2,
    });
    scenario.doors.push(Opening {
        id: "door".into(),
        name: None,
        wall_id: "partition".into(),
        offset: 4.0,
        width: 2.0,
    });
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 0.0;
    scenario.opening_events = vec![crate::models::OpeningStateChange {
        step: 2,
        opening_id: "door".into(),
        blocked: true,
    }];
    scenario.max_steps = 100;
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.evacuated, 0);
    for frame in &result.frames {
        assert!(frame.agents[0].y >= 5.0 + scenario.agent_radius + 0.1 - 1e-8);
    }
}

#[test]
fn discovering_a_closed_door_reroutes_through_an_alternative_door() {
    let mut scenario = room();
    scenario.walls.push(Wall {
        id: "partition".into(),
        name: None,
        start: Point { x: 0.0, y: 5.0 },
        end: Point { x: 10.0, y: 5.0 },
        thickness: 0.2,
    });
    scenario.doors = vec![
        Opening {
            id: "closed".into(),
            name: None,
            wall_id: "partition".into(),
            offset: 4.0,
            width: 2.0,
        },
        Opening {
            id: "alternative".into(),
            name: None,
            wall_id: "partition".into(),
            offset: 7.5,
            width: 2.0,
        },
    ];
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 1.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.opening_events = vec![crate::models::OpeningStateChange {
        step: 0,
        opening_id: "closed".into(),
        blocked: true,
    }];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert!(
        result
            .communication_events
            .as_ref()
            .unwrap()
            .iter()
            .any(|event| event.opening_id == "closed" && event.blocked && event.step == 0),
        "the distant visible door is discovered before movement"
    );
    assert!(result.frames[1].agents[0].y < 8.0);
    assert!(result.frames.iter().any(|f| {
        f.agents
            .iter()
            .any(|a| a.x > 7.5 && (a.y - 5.0).abs() < 0.2)
    }));
}

#[test]
fn disconnecting_a_live_view_stops_the_simulation() {
    let mut steps = Vec::new();
    let result = super::simulate_live(&room(), &mut |frame| {
        steps.push(frame.step);
        frame.step == 0
    });
    assert!(matches!(result, Err(super::SimulationError::Cancelled)));
    assert_eq!(steps, vec![0, 1]);
}

fn pinned_zone(id: &str, center_x: f64, center_y: f64) -> SpawnZone {
    SpawnZone {
        modifier_groups: None,

        polygon: None,
        holes: vec![],
        name: None,
        id: id.into(),
        x: center_x - 0.2,
        y: center_y - 0.2,
        width: 0.4,
        height: 0.4,
        count: 1,
    }
}

fn initial_positions(result: &SimulationResult) -> BTreeMap<u32, (f64, f64)> {
    assert_eq!(result.frames[0].step, 0);
    result.frames[0]
        .agents
        .iter()
        .map(|agent| (agent.id, (agent.x, agent.y)))
        .collect()
}

/// Independently check minimum relative separation throughout each tick, not
/// just at frame endpoints. These small runs retain every simulation tick.
fn assert_collision_free(scenario: &BuildingScenario, result: &SimulationResult) {
    result.validate().unwrap();
    let geometry = Geometry::new(scenario);
    for frame in &result.frames {
        for (index, agent) in frame.agents.iter().enumerate() {
            assert!(geometry.can_stand_at(Point {
                x: agent.x,
                y: agent.y
            }));
            for other in frame.agents.iter().skip(index + 1) {
                assert!(
                    (agent.x - other.x).hypot(agent.y - other.y) + 1e-9
                        >= 2.0 * scenario.agent_radius
                );
            }
        }
    }
    for frames in result.frames.windows(2) {
        assert_eq!(frames[1].step, frames[0].step + 1);
        // Actual final arrival segments are audited inside the engine.
        let paths: Vec<_> = frames[0]
            .agents
            .iter()
            .filter_map(|start| {
                let end = frames[1].agents.iter().find(|end| start.id == end.id)?;
                Some((
                    Point {
                        x: start.x,
                        y: start.y,
                    },
                    Point { x: end.x, y: end.y },
                ))
            })
            .collect();
        for (i, (start, end)) in paths.iter().enumerate() {
            assert!(geometry.can_move(*start, *end));
            assert!(
                (start.x - end.x).hypot(start.y - end.y) <= 1.3 * scenario.time_step_seconds + 1e-9
            );
            for (other_start, other_end) in paths.iter().skip(i + 1) {
                let x = start.x - other_start.x;
                let y = start.y - other_start.y;
                let dx = end.x - other_end.x - x;
                let dy = end.y - other_end.y - y;
                let length_squared = dx * dx + dy * dy;
                let t = if length_squared == 0.0 {
                    0.0
                } else {
                    (-(x * dx + y * dy) / length_squared).clamp(0.0, 1.0)
                };
                assert!((x + t * dx).hypot(y + t * dy) + 1e-9 >= 2.0 * scenario.agent_radius);
            }
        }
    }
}

#[test]
fn wide_exit_offers_distinct_body_clear_arrival_positions() {
    let scenario = room();
    let geometry = Geometry::new(&scenario);
    let navigation = Navigation::new(&scenario, &geometry);
    let from_left = Point { x: 1.0, y: 1.0 };
    let from_right = Point { x: 9.0, y: 1.0 };
    let left = navigation.find_route(from_left, &geometry).unwrap();
    let right = navigation.find_route(from_right, &geometry).unwrap();
    let left_target = *left.waypoints.last().unwrap();
    let right_target = *right.waypoints.last().unwrap();
    assert_eq!(left.exit_id, right.exit_id);
    assert!(math::distance_to_point(left_target, right_target) > 3.0);
    for (mut from, route) in [(from_left, left), (from_right, right)] {
        let target = *route.waypoints.last().unwrap();
        for to in route.waypoints {
            assert!(geometry.can_move(from, to));
            from = to;
        }
        assert!(target.x >= 3.0 + scenario.agent_radius);
        assert!(target.x <= 7.0 - scenario.agent_radius);
        assert_eq!(target.y, 0.0);
    }
}

#[test]
fn partially_obstructed_exit_has_safe_intervals_at_any_wall_angle() {
    for angle in [
        0.0_f64,
        std::f64::consts::FRAC_PI_4,
        std::f64::consts::FRAC_PI_2,
        std::f64::consts::PI,
    ] {
        let mut scenario = room();
        scenario.walls.push(Wall {
            id: "partition".into(),
            name: None,
            start: Point { x: 5.0, y: 0.0 },
            end: Point { x: 5.0, y: 3.0 },
            thickness: 0.2,
        });
        let transform = |p: Point| Point {
            x: 15.0 + (p.x - 5.0) * angle.cos() - (p.y - 5.0) * angle.sin(),
            y: 15.0 + (p.x - 5.0) * angle.sin() + (p.y - 5.0) * angle.cos(),
        };
        scenario.width = 30.0;
        scenario.height = 30.0;
        for wall in &mut scenario.walls {
            wall.start = transform(wall.start);
            wall.end = transform(wall.end);
        }
        let left = transform(Point { x: 3.5, y: 3.0 });
        let right = transform(Point { x: 6.5, y: 3.0 });
        scenario.spawn_zones = vec![
            pinned_zone("left", left.x, left.y),
            pinned_zone("right", right.x, right.y),
        ];
        let geometry = Geometry::new(&scenario);
        assert!(!geometry.opening_is_blocked("north_exit"));
        let intervals = geometry.exit_segments("north_exit");
        assert_eq!(intervals.len(), 2);
        assert!(!geometry.at_exit(transform(Point { x: 5.0, y: 0.0 }), "north_exit"));
        let navigation = Navigation::new(&scenario, &geometry);
        for (from, (a, b)) in [left, right].into_iter().zip(&intervals) {
            let route = navigation.find_route(from, &geometry).unwrap();
            let target = *route.waypoints.last().unwrap();
            assert!(math::distance_to_segment(target, *a, *b) < 1e-8);
            let mut previous = from;
            for next in route.waypoints {
                assert!(geometry.can_move(previous, next));
                previous = next;
            }
        }
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        assert_eq!(result.metrics.status, SimulationStatus::Completed);
        assert_eq!(result.metrics.evacuated, 2);
        assert!(
            result
                .frames
                .iter()
                .flat_map(|frame| &frame.agents)
                .all(|agent| {
                    geometry.can_stand_at(Point {
                        x: agent.x,
                        y: agent.y,
                    })
                })
        );
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            serde_json::to_value(simulate(&scenario).unwrap()).unwrap()
        );
    }
}

#[test]
fn partial_exit_rejects_disabled_sealed_and_body_narrow_passages() {
    for mode in ["disabled", "sealed", "narrow"] {
        let mut scenario = room();
        scenario.walls.push(Wall {
            id: "partition".into(),
            name: None,
            start: Point { x: 5.0, y: 0.0 },
            end: Point { x: 5.0, y: 3.0 },
            thickness: 0.2,
        });
        match mode {
            "disabled" => scenario.blocked_exit_ids.push("north_exit".into()),
            "sealed" => {
                let wall = scenario.walls.last_mut().unwrap();
                wall.start = Point { x: 3.0, y: 0.0 };
                wall.end = Point { x: 7.0, y: 0.0 };
            }
            _ => {
                scenario.exits[0].offset = 4.4;
                scenario.exits[0].width = 1.2;
            }
        }
        let geometry = Geometry::new(&scenario);
        assert!(geometry.exit_segments("north_exit").is_empty(), "{mode}");
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        assert_eq!(result.metrics.evacuated, 0, "{mode}");
        assert_eq!(result.metrics.remaining, 2);
        assert_eq!(result.metrics.clearance_steps, None);
    }
}

#[test]
fn partial_exit_intervals_merge_blockers_and_respect_obstructions() {
    let mut scenario = room();
    for (id, x) in [("partition", 5.0), ("overlap", 5.3)] {
        scenario.walls.push(Wall {
            id: id.into(),
            name: None,
            start: Point { x, y: 0.0 },
            end: Point { x, y: 2.0 },
            thickness: 0.2,
        });
    }
    scenario.obstructions.push(crate::models::Obstruction {
        id: "blocked-left".into(),
        name: None,
        x: 3.0,
        y: 0.0,
        width: 1.5,
        height: 1.0,
    });
    let geometry = Geometry::new(&scenario);
    let intervals = geometry.exit_segments("north_exit");
    assert_eq!(intervals.len(), 1);
    let (start, end) = intervals[0];
    assert!(start.x > 5.6 && end.x < 6.7);
    for t in [0.0, 0.25, 0.5, 0.75, 1.0] {
        assert!(geometry.can_stand_at(math::interpolate(start, end, t)));
    }
    let navigation = Navigation::new(&scenario, &geometry);
    let from = Point { x: 1.0, y: 1.0 };
    let route = navigation.find_route(from, &geometry).unwrap();
    assert!(geometry.at_exit(*route.waypoints.last().unwrap(), "north_exit"));
    let mut previous = from;
    for next in route.waypoints {
        assert!(geometry.can_move(previous, next));
        previous = next;
    }
}

#[test]
fn partial_exit_intervals_include_exact_rounded_cap_clearance() {
    let mut scenario = room();
    scenario.walls.push(Wall {
        id: "nearby-cap".into(),
        name: None,
        start: Point { x: 5.0, y: 0.2 },
        end: Point { x: 5.0, y: 2.0 },
        thickness: 0.2,
    });
    let geometry = Geometry::new(&scenario);
    let intervals = geometry.exit_segments("north_exit");
    assert_eq!(intervals.len(), 2);
    let margin = ((scenario.agent_radius + 0.1 + 1e-6).powi(2) - 0.2_f64.powi(2)).sqrt();
    assert!((intervals[0].1.x - (5.0 - margin)).abs() < 1e-8);
    assert!((intervals[1].0.x - (5.0 + margin)).abs() < 1e-8);
    for (a, b) in intervals {
        assert!(geometry.can_move(a, b));
    }
}

#[test]
fn audited_two_occupant_wide_exit_evacuates_without_recovery_stall() {
    let scenario = room();
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(result.metrics.evacuated, 2);
    assert_eq!(result.metrics.remaining, 0);
    assert!(result.metrics.clearance_steps.is_some());
    assert_eq!(
        initial_positions(&result),
        BTreeMap::from([(0, (1.0, 1.0)), (1, (9.0, 1.0))])
    );
    assert!(
        result
            .analytics
            .as_ref()
            .unwrap()
            .agents
            .iter()
            .all(|agent| agent.route_found)
    );
    let mut single = scenario.clone();
    single.spawn_zones.pop();
    let single_steps = simulate(&single).unwrap().metrics.clearance_steps.unwrap();
    // Yielding should add only the ticks needed to clear the body-sized exit
    // region, rather than requiring a two-second stuck-recovery cycle.
    let yield_steps =
        ((2.0 * scenario.agent_radius) / (1.3 * scenario.time_step_seconds)).ceil() as u32;
    let acceleration_steps = (super::motion::WALKING_SPEED
        / (super::motion::ACCELERATION * scenario.time_step_seconds))
        .ceil() as u32;
    assert!(
        result.metrics.clearance_steps.unwrap()
            <= single_steps + yield_steps + acceleration_steps + 2,
        "crowd {:?}, single {single_steps}",
        result.metrics.clearance_steps
    );
    assert_collision_free(&scenario, &result);
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        serde_json::to_value(simulate(&scenario).unwrap()).unwrap()
    );
}

#[test]
fn inset_exit_keeps_waiting_agents_inside_the_room() {
    let mut scenario = room();
    scenario.width = 14.0;
    scenario.height = 14.0;
    for wall in &mut scenario.walls {
        wall.start.x += 2.0;
        wall.start.y += 2.0;
        wall.end.x += 2.0;
        wall.end.y += 2.0;
    }
    scenario.spawn_zones = vec![SpawnZone {
        modifier_groups: None,

        polygon: None,
        holes: vec![],
        name: None,
        id: "crowd".into(),
        x: 3.0,
        y: 4.0,
        width: 8.0,
        height: 6.0,
        count: 24,
    }];
    scenario.max_steps = 600;
    for angle in [0.0_f64, std::f64::consts::FRAC_PI_4, std::f64::consts::PI] {
        let mut rotated = scenario.clone();
        if angle != 0.0 {
            rotated.width = 16.0;
            rotated.height = 16.0;
            for wall in &mut rotated.walls {
                for point in [&mut wall.start, &mut wall.end] {
                    let (x, y) = (point.x - 7.0, point.y - 7.0);
                    point.x = 8.0 + x * angle.cos() - y * angle.sin();
                    point.y = 8.0 + x * angle.sin() + y * angle.cos();
                }
            }
            // An axis-aligned spawn area wholly inside the rotated room.
            rotated.spawn_zones[0].x = 6.0;
            rotated.spawn_zones[0].y = 6.0;
            rotated.spawn_zones[0].width = 4.0;
            rotated.spawn_zones[0].height = 4.0;
        }
        let wall = &rotated.walls[0];
        let (start, end) = (wall.start, wall.end);
        for seed in 0..4 {
            rotated.seed = seed;
            let result = simulate(&rotated).unwrap();
            for frame in &result.frames {
                for agent in &frame.agents {
                    let side = ((end.x - start.x) * (agent.y - start.y)
                        - (end.y - start.y) * (agent.x - start.x))
                        / 10.0;
                    assert!(
                        side >= -1e-9,
                        "angle {angle}, seed {seed}, step {}, agent {} escaped by {} m",
                        frame.step,
                        agent.id,
                        -side
                    );
                }
            }
            assert_eq!(result.metrics.status, SimulationStatus::Completed);
            assert_collision_free(&rotated, &result);
        }
    }
}

#[test]
fn blocked_exit_remains_solid_with_stable_initial_positions() {
    let scenario = room();
    let baseline = simulate(&scenario).unwrap();
    let mut blocked = scenario.clone();
    blocked.blocked_exit_ids.push("north_exit".into());
    let result = simulate(&blocked).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Incomplete);
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.remaining, 2);
    assert_eq!(result.metrics.clearance_steps, None);
    assert_eq!(initial_positions(&baseline), initial_positions(&result));
    let geometry = Geometry::new(&blocked);
    assert!(!geometry.can_move(Point { x: 5.0, y: 1.0 }, Point { x: 5.0, y: 0.0 }));
}

#[test]
fn nominal_openings_require_body_and_rounded_jamb_clearance() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("center", 3.35, 1.0)];
    scenario.exits[0].width = 0.7;
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_collision_free(&scenario, &result);
    scenario.exits[0].width = 0.5;
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.clearance_steps, None);
    scenario.exits[0].width = 0.39;
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.clearance_steps, None);
}

#[test]
fn obstruction_detour_respects_solid_walls_and_body_clearance() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("south_spawn", 5.0, 8.0)];
    scenario.obstructions.push(crate::models::Obstruction {
        name: None,
        id: "barrier".into(),
        x: 4.0,
        y: 1.5,
        width: 2.0,
        height: 3.0,
    });
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert!(
        result
            .frames
            .iter()
            .flat_map(|frame| &frame.agents)
            .any(|agent| agent.x < 3.8 || agent.x > 6.2)
    );
    assert_collision_free(&scenario, &result);
}

#[test]
fn diagonal_exit_targets_respect_wall_geometry() {
    let mut scenario = room();
    scenario.walls.push(Wall {
        name: None,
        id: "diagonal".into(),
        start: Point { x: 0.0, y: 0.0 },
        end: Point { x: 10.0, y: 10.0 },
        thickness: 0.2,
    });
    scenario.exits[0] = Opening {
        name: None,
        id: "diagonal_exit".into(),
        wall_id: "diagonal".into(),
        offset: 7.0,
        width: 2.0,
    };
    scenario.spawn_zones = vec![pinned_zone("southwest", 2.0, 6.0)];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_collision_free(&scenario, &result);
}

#[test]
fn sample_opening_changes_preserve_spawning_by_id() {
    let scenario: BuildingScenario = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../shared/examples/building.json"
    )))
    .unwrap();
    let baseline = simulate(&scenario).unwrap();
    let mut changed = scenario.clone();
    changed.exits[0].width += 0.5;
    let widened = simulate(&changed).unwrap();
    assert_eq!(baseline.metrics.status, SimulationStatus::Completed);
    assert_eq!(widened.metrics.status, SimulationStatus::Completed);
    assert_eq!(initial_positions(&baseline), initial_positions(&widened));
}

#[test]
fn unobstructed_motion_accelerates_and_turns_gradually() {
    use super::motion::{ACCELERATION, Motion, WALKING_SPEED};
    let mut motion = Motion::new();
    let mut position = Point { x: 0.0, y: 0.0 };
    let dt = 0.1;
    for tick in 0..25 {
        let target = if tick < 10 {
            Point { x: 100.0, y: 0.0 }
        } else {
            Point {
                x: position.x,
                y: 100.0,
            }
        };
        let before_velocity = motion.velocity();
        let preferred = motion.preferred_velocity(
            position,
            target,
            dt,
            0.2,
            &[],
            &Geometry::new(&room()).velocity_limits(position, dt),
        );
        let proposed = motion.propose(
            position,
            preferred,
            dt,
            0.2,
            &[],
            Geometry::new(&room()).velocity_limits(position, dt),
        );
        motion.accepted(position, proposed, dt);
        let velocity = motion.velocity();
        assert!(math::distance_to_point(before_velocity, velocity) <= ACCELERATION * dt + 1e-9);
        assert!(velocity.x.hypot(velocity.y) <= WALKING_SPEED + 1e-9);
        position = proposed;
    }
    assert!(motion.velocity().y > 1.0);
}

#[test]
fn head_on_walkers_pass_smoothly_without_crossing_bodies() {
    use super::motion::{Motion, Neighbor};
    let scenario = room();
    let geometry = Geometry::new(&scenario);
    let mut positions = [Point { x: 2.0, y: 5.0 }, Point { x: 8.0, y: 5.0 }];
    let targets = [positions[1], positions[0]];
    let mut controllers = [Motion::new(), Motion::new()];
    let mut stopped_ticks = 0;
    let mut lateral_excursion = 0.0_f64;
    let dt = 0.1;
    for _tick in 0..120 {
        let before = positions;
        let velocities = [controllers[0].velocity(), controllers[1].velocity()];
        let intents: Vec<_> = (0..2)
            .map(|i| {
                let neighbor = Neighbor {
                    position: before[1 - i],
                    velocity: velocities[1 - i],
                    responsibility: 0.5,
                    horizon: 1.5,
                };
                controllers[i].preferred_velocity(
                    before[i],
                    targets[i],
                    dt,
                    0.2,
                    &[neighbor],
                    &geometry.velocity_limits(before[i], dt),
                )
            })
            .collect();
        let mut proposed = before;
        for i in 0..2 {
            let j = 1 - i;
            let neighbor = Neighbor {
                position: before[j],
                velocity: intents[j],
                responsibility: if math::distance_to_point(before[j], targets[j]) > math::EPSILON {
                    0.5
                } else {
                    1.0
                },
                horizon: 1.5,
            };
            proposed[i] = controllers[i].propose(
                before[i],
                intents[i],
                dt,
                0.2,
                &[neighbor],
                geometry.velocity_limits(before[i], dt),
            );
            if math::distance_to_point(proposed[i], targets[i]) < 1e-8 {
                proposed[i] = targets[i];
            }
            assert!(geometry.can_move(before[i], proposed[i]));
        }
        super::motion::resolve_collisions(&before, &mut proposed, &[true; 2], 0.2);
        for i in 0..2 {
            if math::distance_to_point(before[i], targets[i]) > math::EPSILON
                && math::distance_to_point(before[i], proposed[i]) <= math::EPSILON
            {
                stopped_ticks += 1;
            }
            controllers[i].accepted(before[i], proposed[i], dt);
            positions[i] = proposed[i];
            lateral_excursion = lateral_excursion.max((positions[i].y - 5.0).abs());
        }
        // Independent minimum separation during the simultaneous tick.
        let x = before[0].x - before[1].x;
        let y = before[0].y - before[1].y;
        let dx = positions[0].x - positions[1].x - x;
        let dy = positions[0].y - positions[1].y - y;
        let square = dx * dx + dy * dy;
        let t = if square == 0.0 {
            0.0
        } else {
            (-(x * dx + y * dy) / square).clamp(0.0, 1.0)
        };
        assert!((x + t * dx).hypot(y + t * dy) + 1e-9 >= 0.4);
        if (0..2).all(|i| math::distance_to_point(positions[i], targets[i]) <= math::EPSILON) {
            break;
        }
    }
    assert!(
        lateral_excursion > 0.2,
        "walkers should steer around each other"
    );
    assert!(
        stopped_ticks <= 2,
        "unexpected stop-start ticks: {stopped_ticks}"
    );
    for i in 0..2 {
        assert!(
            math::distance_to_point(positions[i], targets[i]) <= math::EPSILON,
            "walker {i} did not reach its target"
        );
    }
}

#[test]
fn smooth_motion_stays_outside_emergency_zones() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("south_spawn", 5.0, 8.0)];
    let emergency = super::Emergency {
        center: Point { x: 5.0, y: 4.0 },
        radius: 1.0,
    };
    let result = super::simulate_with_emergencies(&scenario, &[emergency]).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    result.validate().unwrap();
    for frames in result.frames.windows(2) {
        for start in &frames[0].agents {
            if let Some(end) = frames[1].agents.iter().find(|end| end.id == start.id) {
                assert!(
                    math::distance_to_segment(
                        emergency.center,
                        Point {
                            x: start.x,
                            y: start.y
                        },
                        Point { x: end.x, y: end.y }
                    ) > emergency.radius + scenario.agent_radius
                );
            }
        }
    }
}

#[test]
fn crowded_open_room_keeps_flowing_across_seeds() {
    for count in [12, 24, 48] {
        for seed in 0..4 {
            let mut scenario = room();
            scenario.spawn_zones = vec![SpawnZone {
                modifier_groups: None,

                polygon: None,
                holes: vec![],
                name: None,
                id: "crowd".into(),
                x: 1.0,
                y: 2.0,
                width: 8.0,
                height: 6.0,
                count,
            }];
            scenario.seed = seed;
            scenario.max_steps = 600;
            let result = simulate(&scenario).unwrap();
            assert_eq!(
                result.metrics.status,
                SimulationStatus::Completed,
                "population {count}, seed {seed}: {:?}",
                result.metrics
            );
            assert_collision_free(&scenario, &result);
        }
    }
}

#[test]
fn avoidance_is_active_on_the_first_tick() {
    use super::motion::{Motion, Neighbor};
    let controller = Motion::new();
    let from = Point { x: 4.5, y: 5.0 };
    let neighbor = Neighbor {
        position: Point { x: 5.5, y: 5.0 },
        velocity: Point { x: -1.3, y: 0.0 },
        responsibility: 0.5,
        horizon: 1.5,
    };
    let preferred =
        controller.preferred_velocity(from, Point { x: 9.0, y: 5.0 }, 0.1, 0.2, &[neighbor], &[]);
    assert!(preferred.y > 0.0, "avoid before waiting for a stuck timer");
}

#[test]
fn starting_near_an_exit_still_accelerates_gradually() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("near_exit", 5.0, 0.4)];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(
        initial_positions(&result),
        BTreeMap::from([(0, (5.0, 0.4))])
    );
    assert!(result.frames.last().unwrap().agents.is_empty());
    let first = &result.frames[1].agents[0];
    assert!(
        (first.x - 5.0).hypot(first.y - 0.4)
            <= super::motion::ACCELERATION * scenario.time_step_seconds.powi(2) + 1e-9
    );
    assert_collision_free(&scenario, &result);
}

#[test]
fn tangent_roundoff_is_tolerated_but_real_overlap_is_rejected() {
    let left = Point { x: 4.6, y: 0.0 };
    let right = Point { x: 5.0, y: 0.0 };
    assert!(!math::moving_circles_overlap(
        left, left, 0.2, right, right, 0.2
    ));
    assert!(math::moving_circles_overlap(
        left,
        Point { x: 4.60001, y: 0.0 },
        0.2,
        right,
        right,
        0.2,
    ));
}

#[test]
fn final_safety_check_rechecks_neighbors_after_stopping_a_move() {
    let before = [
        Point { x: 0.0, y: 0.0 },
        Point { x: 0.5, y: 0.0 },
        Point { x: 1.0, y: 0.0 },
    ];
    let mut proposed = [
        Point { x: 0.2, y: 0.0 },
        Point { x: 0.7, y: 0.0 },
        before[2],
    ];
    super::motion::resolve_collisions(&before, &mut proposed, &[true; 3], 0.2);
    for i in 0..3 {
        for j in i + 1..3 {
            assert!(!math::moving_circles_overlap(
                before[i],
                proposed[i],
                0.2,
                before[j],
                proposed[j],
                0.2
            ));
        }
    }
}

#[test]
fn unseen_hazards_and_obstructions_do_not_change_distant_movement() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 0.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.max_steps = 10;
    let baseline = simulate(&scenario).unwrap();
    let emergency = super::Emergency {
        center: Point { x: 5.0, y: 4.0 },
        radius: 0.6,
    };
    let hazard_result = super::simulate_with_emergencies(&scenario, &[emergency]).unwrap();
    scenario.obstructions.push(crate::models::Obstruction {
        id: "hidden_crate".into(),
        name: None,
        x: 4.5,
        y: 3.5,
        width: 1.0,
        height: 1.0,
    });
    let obstruction_result = simulate(&scenario).unwrap();
    for result in [&hazard_result, &obstruction_result] {
        assert_eq!(result.frames.len(), baseline.frames.len());
        for (actual, expected) in result.frames.iter().zip(&baseline.frames) {
            assert_eq!(
                serde_json::to_value(&actual.agents).unwrap(),
                serde_json::to_value(&expected.agents).unwrap(),
                "a distant, unwitnessed blocker changed motion at step {}",
                actual.step
            );
        }
    }
}

#[test]
fn a_distant_visible_hazard_triggers_a_safe_detour_immediately() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 1.0;
    scenario.awareness.communication_range_metres = 0.0;
    let emergency = super::Emergency {
        center: Point { x: 5.0, y: 4.0 },
        radius: 1.0,
    };
    let result = super::simulate_with_emergencies(&scenario, &[emergency]).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_collision_free(&scenario, &result);
    for pair in result.frames.windows(2) {
        let start = &pair[0].agents[0];
        let end = pair[1]
            .agents
            .first()
            .map_or(Point { x: 5.0, y: 0.0 }, |agent| Point {
                x: agent.x,
                y: agent.y,
            });
        assert!(
            math::distance_to_segment(
                emergency.center,
                Point {
                    x: start.x,
                    y: start.y
                },
                end
            ) > emergency.radius + scenario.agent_radius
        );
    }
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        serde_json::to_value(super::simulate_with_emergencies(&scenario, &[emergency]).unwrap())
            .unwrap()
    );
}

#[test]
fn a_distant_visible_obstruction_triggers_a_safe_detour_immediately() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 0.75;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.obstructions.push(crate::models::Obstruction {
        id: "debris".into(),
        name: None,
        x: 4.0,
        y: 3.5,
        width: 2.0,
        height: 1.5,
    });
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_collision_free(&scenario, &result);
    assert!(
        result
            .frames
            .iter()
            .flat_map(|f| &f.agents)
            .any(|a| a.x < 3.8 || a.x > 6.2),
        "the discovered crate must eventually cause a detour"
    );
}

#[test]
fn exterior_knowledge_leaves_interior_walls_for_visual_discovery() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 4.0)];
    scenario.awareness.sight_range_metres = 0.75;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.exits.push(Opening {
        id: "south_exit".into(),
        name: None,
        wall_id: "south".into(),
        offset: 3.0,
        width: 4.0,
    });
    scenario.walls.extend([
        Wall {
            id: "pocket_front".into(),
            name: None,
            start: Point { x: 3.0, y: 2.0 },
            end: Point { x: 7.0, y: 2.0 },
            thickness: 0.2,
        },
        Wall {
            id: "pocket_left".into(),
            name: None,
            start: Point { x: 3.0, y: 0.0 },
            end: Point { x: 3.0, y: 2.0 },
            thickness: 0.2,
        },
        Wall {
            id: "pocket_right".into(),
            name: None,
            start: Point { x: 7.0, y: 0.0 },
            end: Point { x: 7.0, y: 2.0 },
            thickness: 0.2,
        },
    ]);
    let result = simulate(&scenario).unwrap();
    assert!(
        result.frames[1].agents[0].y > 4.0,
        "the visible enclosure rules out the north exit before movement"
    );
    assert!(
        result
            .frames
            .iter()
            .flat_map(|frame| &frame.agents)
            .all(|agent| agent.y >= 4.0),
        "do not investigate a dead end already revealed by vision"
    );
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(
        result.analytics.as_ref().unwrap().agents[0]
            .exit_id
            .as_deref(),
        Some("south_exit")
    );
    assert_collision_free(&scenario, &result);
}

fn two_exit_room() -> BuildingScenario {
    let mut scenario = room();
    scenario.exits.push(Opening {
        id: "east_exit".into(),
        name: None,
        wall_id: "east".into(),
        offset: 3.0,
        width: 4.0,
    });
    scenario
}

#[test]
fn crowd_search_uses_an_alternate_exit_and_recovers_when_the_queue_clears() {
    let scenario = two_exit_room();
    let geometry = Geometry::new(&scenario);
    let navigation = Navigation::new(&scenario, &geometry);
    let from = Point { x: 5.0, y: 3.0 };
    let queue = [Point { x: 5.0, y: 1.0 }, Point { x: 5.0, y: 2.0 }];
    assert_eq!(
        navigation.find_route(from, &geometry).unwrap().exit_id,
        "north_exit"
    );
    let detour = navigation
        .find_route_with_crowd(from, &geometry, &queue, scenario.agent_radius)
        .unwrap();
    assert_eq!(detour.exit_id, "east_exit");
    let mut start = from;
    for end in detour.waypoints {
        assert!(geometry.can_move(start, end));
        start = end;
    }
    assert_eq!(
        navigation
            .find_route_with_crowd(from, &geometry, &[], scenario.agent_radius)
            .unwrap()
            .exit_id,
        "north_exit"
    );
    // Crowds remain a soft cost when there is no alternative.
    let mut single = scenario.clone();
    single.blocked_exit_ids.push("east_exit".into());
    let geometry = Geometry::new(&single);
    assert_eq!(
        Navigation::new(&single, &geometry)
            .find_route_with_crowd(from, &geometry, &queue, single.agent_radius)
            .unwrap()
            .exit_id,
        "north_exit"
    );
}

#[test]
fn a_clearing_queue_does_not_divert_followers_to_a_distant_exit() {
    let mut scenario = two_exit_room();
    scenario.spawn_zones = vec![
        pinned_zone("observer", 5.0, 3.0),
        pinned_zone("queue_a", 5.0, 1.0),
        pinned_zone("queue_b", 5.0, 2.0),
    ];
    scenario.awareness.communication_range_metres = 0.0;
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    let observer = result.frames[0].agents[0].id;
    let stat = result
        .analytics
        .as_ref()
        .unwrap()
        .agents
        .iter()
        .find(|stat| stat.id == observer)
        .unwrap();
    assert_eq!(stat.exit_id.as_deref(), Some("north_exit"));
    assert!(
        stat.distance_metres < 4.0,
        "follow the clearing queue instead of walking to the east exit"
    );
    assert_collision_free(&scenario, &result);
}

#[test]
fn crowd_penalties_are_additive_and_small_savings_do_not_switch_routes() {
    use super::navigation::{crowd_cost, materially_better};
    let from = Point { x: 1.0, y: 2.0 };
    let middle = Point { x: 5.0, y: 2.0 };
    let to = Point { x: 9.0, y: 2.0 };
    let occupants = [middle];
    let full = crowd_cost(from, to, &occupants, 0.2);
    let split = crowd_cost(from, middle, &occupants, 0.2) + crowd_cost(middle, to, &occupants, 0.2);
    assert!((full - split).abs() < 1e-9);
    assert!(full > 0.0);
    assert!(!materially_better(9.0, 10.0, 0.2));
    assert!(materially_better(7.0, 10.0, 0.2));
}

#[test]
fn congestion_can_choose_another_door_to_the_same_exit() {
    let mut scenario = room();
    scenario.walls.push(Wall {
        id: "partition".into(),
        name: None,
        start: Point { x: 0.0, y: 5.0 },
        end: Point { x: 10.0, y: 5.0 },
        thickness: 0.2,
    });
    for (id, offset) in [("direct", 4.0), ("detour", 7.5)] {
        scenario.doors.push(Opening {
            id: id.into(),
            name: None,
            wall_id: "partition".into(),
            offset,
            width: 2.0,
        });
    }
    let geometry = Geometry::new(&scenario);
    let navigation = Navigation::new(&scenario, &geometry);
    let from = Point { x: 5.0, y: 8.0 };
    let queue = [
        Point { x: 5.0, y: 5.0 },
        Point { x: 5.0, y: 6.0 },
        Point { x: 5.0, y: 4.0 },
    ];
    let route = navigation
        .find_route_with_crowd(from, &geometry, &queue, scenario.agent_radius)
        .unwrap();
    assert_eq!(route.exit_id, "north_exit");
    assert!(
        route.waypoints.iter().any(|point| point.x > 7.5),
        "use the alternate door around the queue"
    );
    let mut start = from;
    for end in route.waypoints {
        assert!(geometry.can_move(start, end));
        start = end;
    }
}

// Audit real accepted endpoints, including the last tick before agents vanish
// from animation frames. Exit centres cannot reconstruct those final moves.
pub(super) fn assert_accepted_moves(
    scenario: &BuildingScenario,
    geometry: &Geometry<'_>,
    before: &[Point],
    after: &[Point],
    active: &[bool],
    windows: &super::windows::Windows<'_>,
) {
    for i in 0..before.len() {
        if !active[i] {
            continue;
        }
        assert!(windows.geometry(i, geometry).can_move(before[i], after[i]));
        assert!(
            math::distance_to_point(before[i], after[i]) <= 1.3 * scenario.time_step_seconds + 1e-7
        );
        for j in i + 1..before.len() {
            if !active[j] {
                continue;
            }
            let start = Point {
                x: before[i].x - before[j].x,
                y: before[i].y - before[j].y,
            };
            let end = Point {
                x: after[i].x - after[j].x,
                y: after[i].y - after[j].y,
            };
            assert!(
                math::distance_to_segment(Point { x: 0.0, y: 0.0 }, start, end) + 1e-9
                    >= 2.0 * scenario.agent_radius,
                "accepted moves overlap for agents {i} and {j}"
            );
        }
    }
}

#[test]
fn wide_exit_evacuates_people_side_by_side_at_the_same_tick() {
    let mut scenario = room();
    scenario.spawn_zones = vec![
        pinned_zone("left", 4.123, 1.0),
        pinned_zone("right", 6.271, 1.0),
    ];
    let result = simulate(&scenario).unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    let stats = &result.analytics.as_ref().unwrap().agents;
    assert_eq!(stats[0].evacuation_step, stats[1].evacuation_step);
    assert!(stats.iter().all(|agent| agent.distance_metres < 1.01));
    for frame in &result.frames {
        for agent in &frame.agents {
            let original_x = if agent.id == stats[0].id {
                4.123
            } else {
                6.271
            };
            assert!(
                (agent.x - original_x).abs() < 1e-8,
                "an uncongested approach should not converge to the centre"
            );
        }
    }
}

#[test]
fn diagonal_exit_uses_its_width_from_either_side() {
    for side in [-1.0, 1.0] {
        let mut scenario = room();
        scenario.width = 14.0;
        scenario.height = 14.0;
        scenario.walls = vec![Wall {
            id: "diagonal".into(),
            name: None,
            start: Point { x: 2.0, y: 2.0 },
            end: Point { x: 12.0, y: 12.0 },
            thickness: 0.2,
        }];
        scenario.exits = vec![Opening {
            id: "wide".into(),
            name: None,
            wall_id: "diagonal".into(),
            offset: 2.0,
            width: 8.0,
        }];
        let normal = Point {
            x: -side / 2.0_f64.sqrt(),
            y: side / 2.0_f64.sqrt(),
        };
        scenario.spawn_zones = [4.123, 7.271]
            .into_iter()
            .enumerate()
            .map(|(id, along)| {
                let c = 2.0 + along / 2.0_f64.sqrt();
                pinned_zone(&format!("person_{id}"), c + normal.x, c + normal.y)
            })
            .collect();
        let result = simulate(&scenario).unwrap();
        assert_eq!(result.metrics.status, SimulationStatus::Completed);
        let stats = &result.analytics.as_ref().unwrap().agents;
        assert_eq!(stats[0].evacuation_step, stats[1].evacuation_step);
        assert!(
            stats
                .iter()
                .all(|agent| (agent.distance_metres - 1.0).abs() < 1e-6)
        );
    }
}

#[test]
fn a_wider_exit_increases_parallel_flow() {
    let mut wide = room();
    wide.spawn_zones = vec![
        pinned_zone("a", 4.0, 2.0),
        pinned_zone("b", 5.0, 2.0),
        pinned_zone("c", 6.0, 2.0),
    ];
    let mut narrow = wide.clone();
    narrow.exits[0].offset = 4.6;
    narrow.exits[0].width = 0.8;
    let wide_result = simulate(&wide).unwrap();
    let narrow_result = simulate(&narrow).unwrap();
    assert_eq!(wide_result.metrics.status, SimulationStatus::Completed);
    assert_eq!(narrow_result.metrics.status, SimulationStatus::Completed);
    assert!(
        wide_result.metrics.clearance_steps.unwrap()
            < narrow_result.metrics.clearance_steps.unwrap()
    );
}

#[test]
fn forecasting_a_clearing_exit_keeps_the_direct_route_but_a_stuck_queue_does_not() {
    use super::congestion::CrowdMemory;
    let scenario = two_exit_room();
    let geometry = Geometry::new(&scenario);
    let navigation = Navigation::new(&scenario, &geometry);
    let from = Point { x: 5.0, y: 3.0 };
    let queue = [Point { x: 5.0, y: 0.7 }, Point { x: 5.0, y: 1.7 }];
    let mut moving_memory = CrowdMemory::default();
    let mut stuck_memory = CrowdMemory::default();
    for tick in 0..=20 {
        let remaining = 2.0 - tick as f64 * 0.1;
        let moving: Vec<_> = queue
            .iter()
            .enumerate()
            .map(|(id, p)| {
                (
                    id,
                    Point {
                        x: p.x,
                        y: p.y + remaining,
                    },
                )
            })
            .collect();
        let stuck: Vec<_> = queue.iter().copied().enumerate().collect();
        let flow = moving_memory.observe(&moving, tick, 0.1, &geometry);
        let jam = stuck_memory.observe(&stuck, tick, 0.1, &geometry);
        if tick == 20 {
            assert_eq!(
                navigation
                    .find_route_with_forecast(from, &geometry, &flow, scenario.agent_radius)
                    .unwrap()
                    .exit_id,
                "north_exit"
            );
            assert_eq!(
                navigation
                    .find_route_with_forecast(from, &geometry, &jam, scenario.agent_radius)
                    .unwrap()
                    .exit_id,
                "east_exit"
            );
        }
    }
}

#[test]
fn crowd_forecasts_stop_at_walls_and_only_clear_through_available_exits() {
    let scenario = room();
    let open = Geometry::new(&scenario);
    let from = Point { x: 5.0, y: 1.0 };
    let velocity = Point { x: 0.0, y: -1.0 };
    assert!(open.predict_occupant(from, velocity, 3.0).is_none());
    let mut closed = scenario.clone();
    closed.blocked_exit_ids.push("north_exit".into());
    let closed = Geometry::new(&closed);
    let stopped = closed.predict_occupant(from, velocity, 3.0).unwrap();
    assert!(stopped.y >= 0.3);
    assert!(closed.can_move(from, stopped));
    let from = Point { x: 8.0, y: 5.0 };
    let stopped = open
        .predict_occupant(from, Point { x: 1.0, y: 0.0 }, 3.0)
        .unwrap();
    assert!(stopped.x <= 9.7);
    assert!(open.can_move(from, stopped));
}

#[test]
fn a_thirty_person_two_exit_crowd_clears_without_repeated_route_reversals() {
    for seed in [3, 17, 42] {
        let mut scenario = room();
        scenario.seed = seed;
        scenario.awareness.sight_range_metres = 30.0;
        scenario.exits.push(Opening {
            id: "south_exit".into(),
            name: None,
            wall_id: "south".into(),
            offset: 3.0,
            width: 4.0,
        });
        scenario.spawn_zones = vec![SpawnZone {
            modifier_groups: None,

            polygon: None,
            holes: vec![],
            id: "crowd".into(),
            name: None,
            x: 3.5,
            y: 3.0,
            width: 3.0,
            height: 4.0,
            count: 30,
        }];
        let result = simulate(&scenario).unwrap();
        assert_eq!(result.metrics.status, SimulationStatus::Completed);
        assert_collision_free(&scenario, &result);
        for person in &result.frames[0].agents {
            let positions: Vec<_> = result
                .frames
                .iter()
                .filter_map(|frame| frame.agents.iter().find(|agent| agent.id == person.id))
                .collect();
            let mut previous_direction = 0.0_f64;
            let mut reversals = 0;
            // Ignore small local avoidance corrections; count sustained travel
            // of at least 0.4 m in successive one-second windows.
            for window in positions.chunks(10) {
                let travel = window.last().unwrap().y - window[0].y;
                if travel.abs() < 0.4 {
                    continue;
                }
                let direction = travel.signum();
                if previous_direction != 0.0 && previous_direction != direction {
                    reversals += 1;
                }
                previous_direction = direction;
            }
            assert!(
                reversals <= 1,
                "seed {seed}, agent {} reversed {reversals} times",
                person.id
            );
        }
    }
}

#[test]
fn fire_closes_exits_gas_keeps_them_open_and_exposure_is_gradual() {
    use crate::models::{Disaster, DisasterKind};
    for kind in [DisasterKind::Fire, DisasterKind::GasLeak] {
        let mut scenario = two_exit_room();
        scenario.spawn_zones = vec![pinned_zone("exposed", 5.0, 1.0)];
        scenario.disaster = Some(Disaster {
            dynamics: None,
            kind,
            center: Point { x: 5.0, y: 0.5 },
            radius: 1.0,
        });
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        assert_eq!(
            result.frames[0]
                .blocked_opening_ids
                .as_ref()
                .unwrap()
                .contains(&"north_exit".into()),
            kind == DisasterKind::Fire
        );
        assert!(
            !result.frames[0]
                .blocked_opening_ids
                .as_ref()
                .unwrap()
                .contains(&"east_exit".into())
        );
        assert_eq!(result.metrics.status, SimulationStatus::Completed);
        let stat = &result.analytics.as_ref().unwrap().agents[0];
        assert_eq!(stat.exit_id.as_deref(), Some("east_exit"));
        assert!(stat.exposure_seconds > 0.0);
        assert!(
            stat.injury > 0.0 && stat.injury < 0.5,
            "injury accumulates rather than instant death"
        );
        assert!(result.frames.iter().any(|frame| {
            frame
                .agents
                .iter()
                .any(|agent| agent.injury.unwrap_or(0.0) > 0.0)
        }));
    }
}

#[test]
fn tornado_response_reaches_shelter_instead_of_counting_an_exit_evacuation() {
    use crate::models::{Disaster, DisasterKind, TornadoZone};
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 5.0)];
    scenario.disaster = Some(Disaster {
        dynamics: None,
        kind: DisasterKind::Tornado,
        center: Point { x: 9.0, y: 1.0 },
        radius: 0.5,
    });
    assert!(
        scenario.validate().is_err(),
        "a tornado requires a shelter destination"
    );
    scenario.tornado_zones = vec![TornadoZone {
        id: "safe_zone".into(),
        name: Some("Interior shelter".into()),
        max_occupants: None,
        x: 1.0,
        y: 7.0,
        width: 2.0,
        height: 2.0,
    }];
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.sheltered, 1);
    assert_eq!(result.metrics.remaining, 0);
    assert_eq!(result.frames.last().unwrap().sheltered, Some(1));
    let stat = &result.analytics.as_ref().unwrap().agents[0];
    assert!(stat.exit_id.is_none() && stat.evacuation_step.is_none());
    assert_eq!(stat.shelter.as_ref().unwrap().id, "safe_zone");
    assert!(
        result
            .analytics
            .as_ref()
            .unwrap()
            .median_evacuation_seconds
            .is_none()
    );
}

fn limited_shelters() -> BuildingScenario {
    use crate::models::{Disaster, DisasterKind, TornadoZone};
    let mut scenario = room();
    scenario.disaster = Some(Disaster {
        kind: DisasterKind::Tornado,
        center: Point { x: 9.0, y: 1.0 },
        radius: 0.5,
        dynamics: None,
    });
    scenario.spawn_zones = vec![
        pinned_zone("first", 2.0, 7.0),
        pinned_zone("second", 3.5, 7.0),
        pinned_zone("third", 4.5, 7.0),
    ];
    scenario.tornado_zones = vec![
        TornadoZone {
            id: "near".into(),
            name: None,
            x: 1.0,
            y: 6.0,
            width: 2.0,
            height: 3.0,
            max_occupants: Some(1),
        },
        TornadoZone {
            id: "far".into(),
            name: None,
            x: 7.0,
            y: 6.0,
            width: 2.0,
            height: 3.0,
            max_occupants: Some(2),
        },
    ];
    scenario
}

#[test]
fn full_shelters_force_rerouting_and_live_runs_preserve_deterministic_admissions() {
    let scenario = limited_shelters();
    let geometry = Geometry::new(&scenario);
    let navigation = Navigation::new(&scenario, &geometry);
    for zone in &scenario.spawn_zones {
        let start = Point {
            x: zone.x + 0.2,
            y: zone.y + 0.2,
        };
        assert_eq!(
            navigation.find_route(start, &geometry).unwrap().exit_id,
            "near"
        );
    }
    let result = simulate(&scenario).unwrap();
    assert_collision_free(&scenario, &result);
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert!(matches!(
        result.termination_reason,
        Some(crate::models::TerminationReason::Completed)
    ));
    assert_eq!(result.metrics.sheltered, 3);
    assert_eq!(result.metrics.evacuated, 0);
    let agents = &result.analytics.as_ref().unwrap().agents;
    for (id, count) in [("near", 1), ("far", 2)] {
        assert_eq!(
            agents
                .iter()
                .filter(|a| a.shelter.as_ref().is_some_and(|s| s.id == id))
                .count(),
            count
        );
    }
    let mut observed = Vec::new();
    let live = super::simulate_live(&scenario, &mut |frame| {
        observed.push(frame.clone());
        true
    })
    .unwrap();
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        serde_json::to_value(&live).unwrap()
    );
    assert_eq!(
        serde_json::to_value(&observed).unwrap(),
        serde_json::to_value(&result.frames).unwrap()
    );
}

#[test]
fn simultaneous_shelter_arrivals_never_overbook_and_overflow_stays_remaining() {
    let mut scenario = limited_shelters();
    scenario.tornado_zones.truncate(1);
    scenario.tornado_zones[0].width = 4.0;
    // All three people start inside the same shelter and seek admission on tick one.
    let result = simulate(&scenario).unwrap();
    assert_collision_free(&scenario, &result);
    assert_eq!(result.metrics.status, SimulationStatus::Incomplete);
    assert!(matches!(
        result.termination_reason,
        Some(crate::models::TerminationReason::AllSheltersFull)
    ));
    assert_eq!(result.frames.last().unwrap().step, 1);
    assert_eq!(result.metrics.sheltered, 1);
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.remaining, 2);
    assert_eq!(result.metrics.trapped, 0);
    assert!(result.metrics.clearance_steps.is_none());
    assert_eq!(result.frames[1].sheltered, Some(1));
    let agents = &result.analytics.as_ref().unwrap().agents;
    assert!(agents[0].shelter.is_some());
    assert!(
        agents[1..]
            .iter()
            .all(|a| a.shelter.is_none() && a.evacuation_step.is_none())
    );
    assert!(
        result
            .frames
            .iter()
            .all(|frame| frame.sheltered.unwrap_or(0) <= 1)
    );
}

#[test]
fn all_shelters_full_stops_moving_occupants_and_emits_the_final_live_frame() {
    use crate::models::TerminationReason;
    // Also check capacity exhaustion on the last allowed tick: this is not a timeout.
    for max_steps in [1, 1000] {
        let mut scenario = limited_shelters();
        scenario.max_steps = max_steps;
        scenario.tornado_zones[1].max_occupants = Some(1);
        scenario.spawn_zones = vec![
            pinned_zone("near_arrival", 2.0, 7.0),
            pinned_zone("far_arrival", 8.0, 7.0),
            pinned_zone("still_walking", 4.5, 7.0),
        ];
        let result = simulate(&scenario).unwrap();
        result.validate().unwrap();
        assert_collision_free(&scenario, &result);
        assert_eq!(result.metrics.status, SimulationStatus::Incomplete);
        assert!(matches!(
            result.termination_reason,
            Some(TerminationReason::AllSheltersFull)
        ));
        assert_eq!(result.metrics.sheltered, 2);
        assert_eq!(result.metrics.evacuated, 0);
        assert_eq!(result.metrics.remaining, 1);
        assert_eq!(result.metrics.trapped, 0);
        assert!(result.metrics.clearance_steps.is_none());
        let last = result.frames.last().unwrap();
        assert_eq!(last.step, 1);
        assert_eq!(last.sheltered, Some(2));
        assert_eq!(last.agents.len(), 1);
        let walker = &result.analytics.as_ref().unwrap().agents[2];
        assert!(walker.distance_metres > 0.0);
        assert!(walker.route_found);
        assert!(walker.shelter.is_none());
        assert_eq!(walker.elapsed_seconds, scenario.time_step_seconds);

        let mut observed = Vec::new();
        let live = super::simulate_live(&scenario, &mut |frame| {
            observed.push(frame.clone());
            true
        })
        .unwrap();
        assert_eq!(
            serde_json::to_value(&live).unwrap(),
            serde_json::to_value(&result).unwrap()
        );
        assert_eq!(
            serde_json::to_value(observed.last().unwrap()).unwrap(),
            serde_json::to_value(last).unwrap()
        );
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["termination_reason"], "all_shelters_full");
        serde_json::from_value::<SimulationResult>(json)
            .unwrap()
            .validate()
            .unwrap();
    }
}

#[test]
fn shelter_capacity_does_not_end_non_tornado_evacuation() {
    let mut scenario = limited_shelters();
    scenario.disaster = None;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(result.metrics.sheltered, 0);
    assert_eq!(result.metrics.evacuated, 3);
}

#[test]
fn legacy_shelters_use_fifty_admissions_and_custom_limits_survive_json() {
    let mut scenario = limited_shelters();
    scenario.tornado_zones[0].max_occupants = None;
    let json = serde_json::to_value(&scenario).unwrap();
    assert!(json["tornado_zones"][0].get("max_occupants").is_none());
    let restored: BuildingScenario = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(restored.tornado_zones[0].capacity(), 50);
    assert_eq!(restored.tornado_zones[1].capacity(), 2);
    restored.validate().unwrap();
    for limit in [
        serde_json::json!(0),
        serde_json::json!(-1),
        serde_json::json!(1.5),
        serde_json::json!(10001),
        serde_json::Value::Null,
        serde_json::json!("2"),
    ] {
        let mut invalid = json.clone();
        invalid["tornado_zones"][0]["max_occupants"] = limit;
        assert!(match serde_json::from_value::<BuildingScenario>(invalid) {
            Ok(building) => building.validate().is_err(),
            Err(_) => true,
        });
    }
    scenario.tornado_zones.truncate(1);
    scenario.tornado_zones[0].x = 0.5;
    scenario.tornado_zones[0].y = 4.0;
    scenario.tornado_zones[0].width = 9.0;
    scenario.tornado_zones[0].height = 5.0;
    scenario.spawn_zones = vec![SpawnZone {
        modifier_groups: None,

        polygon: None,
        holes: vec![],
        id: "crowd".into(),
        name: None,
        x: 1.0,
        y: 5.0,
        width: 8.0,
        height: 3.0,
        count: 51,
    }];
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.sheltered, 50);
    assert_eq!(result.metrics.remaining, 1);
    assert_eq!(result.metrics.status, SimulationStatus::Incomplete);
}

#[test]
fn discovered_fire_is_avoided_without_trapping_an_occupant_inside_its_footprint() {
    use crate::models::{Disaster, DisasterKind};
    let mut scenario = room();
    scenario.awareness.sight_range_metres = 30.0;
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.disaster = Some(Disaster {
        dynamics: None,
        kind: DisasterKind::Fire,
        center: Point { x: 5.0, y: 4.0 },
        radius: 1.0,
    });
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert!(
        result
            .frames
            .iter()
            .flat_map(|frame| &frame.agents)
            .any(|agent| (agent.x - 5.0).abs() > 1.8)
    );
    assert_eq!(
        result.analytics.as_ref().unwrap().agents[0].exposure_seconds,
        0.0
    );
    scenario.spawn_zones = vec![pinned_zone("inside", 5.0, 4.0)];
    let escaped = simulate(&scenario).unwrap();
    escaped.validate().unwrap();
    assert_eq!(escaped.metrics.status, SimulationStatus::Completed);
    assert!(escaped.analytics.as_ref().unwrap().agents[0].injury > 0.0);
}

#[test]
fn an_alarm_does_not_reveal_the_location_of_an_unseen_disaster() {
    use crate::models::{Disaster, DisasterKind};
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.awareness.sight_range_metres = 0.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.max_steps = 5;
    scenario.disaster = Some(Disaster {
        dynamics: Some(crate::models::DisasterDynamics {
            growth_rate: 0.2,
            spread_interval_seconds: 0.25,
            max_patches: 3,
            max_radius: 1.0,
            ..Default::default()
        }),
        kind: DisasterKind::Fire,
        center: Point { x: 2.0, y: 2.0 },
        radius: 0.3,
    });
    let left = simulate(&scenario).unwrap();
    scenario.disaster.as_mut().unwrap().center = Point { x: 8.0, y: 2.0 };
    let right = simulate(&scenario).unwrap();
    for (a, b) in left.frames.iter().zip(&right.frames) {
        assert_eq!(
            serde_json::to_value(&a.agents).unwrap(),
            serde_json::to_value(&b.agents).unwrap()
        );
    }
}

#[test]
fn gas_exposure_has_a_wider_footprint_and_injury_limits_speed() {
    use crate::models::{Disaster, DisasterKind};
    let mut scenario = room();
    scenario.disaster = Some(Disaster {
        dynamics: None,
        kind: DisasterKind::Fire,
        center: Point { x: 5.0, y: 5.0 },
        radius: 1.0,
    });
    let point = Point { x: 6.9, y: 5.0 };
    let mut fire = super::agent::Agent::new(0, point);
    super::catastrophe::expose(&mut fire, point, point, &scenario);
    assert_eq!(fire.injury, 0.0);
    scenario.disaster.as_mut().unwrap().kind = DisasterKind::GasLeak;
    super::catastrophe::expose(&mut fire, point, point, &scenario);
    assert!(fire.injury > 0.0);
    let mut controller = super::motion::Motion::new();
    let target = Point { x: 8.0, y: 5.0 };
    let mut from = point;
    for _ in 0..20 {
        let limits = super::motion::injury_speed_limits(0.8);
        let intent = controller.preferred_velocity(from, target, 0.1, 0.2, &[], &limits);
        let to = controller.propose(from, intent, 0.1, 0.2, &[], limits);
        assert!(math::distance_to_point(from, to) <= 1.3 * (1.0 - 0.75 * 0.8) * 0.1 + 1e-9);
        controller.accepted(from, to, 0.1);
        from = to;
    }
}

#[test]
fn spreading_hazards_close_new_openings_and_record_the_changed_footprint() {
    use crate::models::{Disaster, DisasterDynamics, DisasterKind};
    let mut scenario = two_exit_room();
    scenario.disaster = Some(Disaster {
        kind: DisasterKind::Fire,
        center: Point { x: 5.0, y: 3.0 },
        radius: 0.2,
        dynamics: Some(DisasterDynamics {
            growth_rate: 1.0,
            spread_interval_seconds: 1.0,
            max_patches: 1,
            max_radius: 4.0,
            ..Default::default()
        }),
    });
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 8.0)];
    scenario.max_steps = 40;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert!(
        !result.frames[0]
            .blocked_opening_ids
            .as_ref()
            .unwrap()
            .contains(&"north_exit".into())
    );
    assert!(result.frames.iter().any(|frame| {
        frame
            .blocked_opening_ids
            .as_ref()
            .unwrap()
            .contains(&"north_exit".into())
    }));
    let first = result.frames[0].disaster_state.as_ref().unwrap().areas[0].radius;
    let last = result
        .frames
        .last()
        .unwrap()
        .disaster_state
        .as_ref()
        .unwrap()
        .areas[0]
        .radius;
    assert!(last > first);
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        serde_json::to_value(simulate(&scenario).unwrap()).unwrap()
    );
}

#[test]
fn growing_hazard_memory_only_updates_visible_or_reported_patches() {
    use super::{
        agent::Agent,
        awareness::{OpeningStates, update_knowledge},
    };
    use crate::models::{Disaster, DisasterDynamics, DisasterKind};
    let mut scenario = room();
    scenario.awareness.sight_range_metres = 1.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.disaster = Some(Disaster {
        kind: DisasterKind::Fire,
        center: Point { x: 2.0, y: 2.0 },
        radius: 0.5,
        dynamics: Some(DisasterDynamics {
            max_patches: 1,
            growth_rate: 0.1,
            max_radius: 2.0,
            ..Default::default()
        }),
    });
    scenario.walls.push(Wall {
        id: "screen".into(),
        name: None,
        start: Point { x: 5.0, y: 0.0 },
        end: Point { x: 5.0, y: 10.0 },
        thickness: 0.2,
    });
    let mut world = OpeningStates::new(&scenario);
    let mut geometry = Geometry::new(&scenario);
    let mut agents = vec![
        Agent::new(0, Point { x: 2.0, y: 3.0 }),
        Agent::new(1, Point { x: 8.0, y: 8.0 }),
    ];
    update_knowledge(
        &mut agents,
        &[false, false],
        &world,
        &geometry,
        |_, _, _, _, _| {},
    );
    assert_eq!(agents[0].known_hazards.len(), 1);
    assert!(agents[1].known_hazards.is_empty());
    let revision = agents[0].known_hazards[&0].revision;
    agents[0].position = Point { x: 7.0, y: 7.0 };
    world.apply(10, &agents, &[false, false]);
    geometry.hazard_areas = world.disaster_state().unwrap().areas.clone();
    update_knowledge(
        &mut agents,
        &[false, false],
        &world,
        &geometry,
        |_, _, _, _, _| {},
    );
    assert_eq!(
        agents[0].known_hazards[&0].revision, revision,
        "unseen spread must not refresh remembered geometry"
    );
    assert!(agents[1].known_hazards.is_empty());
    agents[0].position = Point { x: 2.0, y: 3.0 };
    update_knowledge(
        &mut agents,
        &[false, false],
        &world,
        &geometry,
        |_, _, _, _, _| {},
    );
    assert!(agents[0].known_hazards[&0].revision > revision);
}

#[test]
fn a_moving_tornado_injures_people_it_passes_between_tick_endpoints() {
    use crate::models::{Disaster, DisasterKind, DisasterState, HazardArea};
    let mut scenario = room();
    scenario.disaster = Some(Disaster {
        kind: DisasterKind::Tornado,
        center: Point { x: 2.0, y: 5.0 },
        radius: 0.5,
        dynamics: None,
    });
    let start = DisasterState::initial(scenario.disaster.unwrap());
    let end = DisasterState {
        kind: DisasterKind::Tornado,
        areas: vec![HazardArea {
            id: 0,
            revision: 1,
            center: Point { x: 8.0, y: 5.0 },
            radius: 0.5,
        }],
    };
    let position = Point { x: 5.0, y: 5.0 };
    let mut agent = super::agent::Agent::new(0, position);
    super::catastrophe::expose_between(
        &mut agent,
        position,
        position,
        &scenario,
        Some(&start),
        Some(&end),
    );
    assert!(agent.injury > 0.0 && agent.injury < 0.1);
    assert!(agent.exposure_seconds > 0.0 && agent.exposure_seconds < scenario.time_step_seconds);
    assert_eq!(agent.known_hazards[&0].revision, 1);
}

#[test]
fn a_distant_visible_exit_cover_is_discovered_before_movement() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 4.0)];
    scenario.awareness.sight_range_metres = 0.75;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.exits.push(Opening {
        id: "south_exit".into(),
        name: None,
        wall_id: "south".into(),
        offset: 3.0,
        width: 4.0,
    });
    scenario.walls.push(Wall {
        id: "exit_cover".into(),
        name: None,
        start: Point { x: 3.0, y: 0.0 },
        end: Point { x: 7.0, y: 0.0 },
        thickness: 0.2,
    });
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert!(
        result.frames[1].agents[0].y > 4.0,
        "unlimited vision reveals the covered exit before movement"
    );
    let discovery = result
        .communication_events
        .as_ref()
        .unwrap()
        .iter()
        .find(|event| {
            event.event_type == crate::models::CommunicationEventType::Discovery
                && event.opening_id == "north_exit"
                && event.blocked
        })
        .unwrap();
    assert_eq!(discovery.step, 0);
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(
        result.analytics.as_ref().unwrap().agents[0]
            .exit_id
            .as_deref(),
        Some("south_exit")
    );
    assert_collision_free(&scenario, &result);
}

#[test]
fn a_stalled_agent_actively_tries_another_exit_without_inventing_a_closure_report() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 3.0)];
    scenario.blocked_exit_ids = vec!["north_exit".into()];
    scenario.awareness.sight_range_metres = 0.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.exits.push(Opening {
        id: "south_exit".into(),
        name: None,
        wall_id: "south".into(),
        offset: 3.0,
        width: 4.0,
    });
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert!(result.frames[1].agents[0].y < 3.0);
    assert!(result.communication_events.as_ref().unwrap().is_empty());
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(
        result.analytics.as_ref().unwrap().agents[0]
            .exit_id
            .as_deref(),
        Some("south_exit")
    );
    assert_collision_free(&scenario, &result);
}

fn fire_corridor(radius: f64) -> BuildingScenario {
    serde_json::from_value(serde_json::json!({
        "width":12,"height":8,
        "walls":[
            {"id":"top","start":{"x":1,"y":3},"end":{"x":11,"y":3},"thickness":0.2},
            {"id":"bottom","start":{"x":11,"y":4.2},"end":{"x":1,"y":4.2},"thickness":0.2},
            {"id":"left","start":{"x":1,"y":4.2},"end":{"x":1,"y":3},"thickness":0.2},
            {"id":"right","start":{"x":11,"y":3},"end":{"x":11,"y":4.2},"thickness":0.2}],
        "doors":[],"exits":[{"id":"exit","wall_id":"right","offset":0.1,"width":1}],
        "placed_occupants":[{"id":"person","x":2,"y":3.6}],"spawn_zones":[],"obstructions":[],"blocked_exit_ids":[],
        "agent_radius":0.15,"time_step_seconds":0.1,"max_steps":1000,"seed":42,
        "awareness":{"sight_range_metres":20,"communication_range_metres":0},
        "disaster":{"kind":"fire","center":{"x":6,"y":3},"radius":radius}
    })).unwrap()
}

#[test]
fn agents_evacuate_through_the_fire_exposure_ring_when_the_core_has_a_clear_detour() {
    let scenario = fire_corridor(0.6);
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Completed);
    assert_eq!(result.metrics.evacuated, 1);
    assert!(result.analytics.as_ref().unwrap().agents[0].exposure_seconds > 0.0);
    let center = scenario.disaster.unwrap().center;
    for pair in result.frames.windows(2) {
        let Some(a) = pair[0].agents.first() else {
            continue;
        };
        let Some(b) = pair[1].agents.first() else {
            continue;
        };
        assert!(
            math::distance_to_segment(center, Point { x: a.x, y: a.y }, Point { x: b.x, y: b.y })
                >= 0.6 + scenario.agent_radius - 1e-6,
            "accepted motion cannot enter the burning core"
        );
    }
    assert_collision_free(&scenario, &result);
}

#[test]
fn agents_stop_when_the_burning_core_really_seals_every_route() {
    let scenario = fire_corridor(1.2);
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Incomplete);
    assert_eq!(result.metrics.evacuated, 0);
    assert_eq!(result.metrics.remaining, 1);
    assert!(
        result
            .frames
            .iter()
            .flat_map(|frame| &frame.agents)
            .all(|agent| agent.x < 4.7)
    );
}

#[test]
fn an_unresolved_exit_route_keeps_retrying_until_the_step_limit() {
    let mut scenario = room();
    scenario.spawn_zones = vec![pinned_zone("person", 5.0, 3.0)];
    scenario.blocked_exit_ids = vec!["north_exit".into()];
    scenario.awareness.sight_range_metres = 0.0;
    scenario.awareness.communication_range_metres = 0.0;
    scenario.max_steps = 300;
    let result = simulate(&scenario).unwrap();
    result.validate().unwrap();
    assert_eq!(result.metrics.status, SimulationStatus::Timeout);
    assert!(matches!(
        result.termination_reason,
        Some(crate::models::TerminationReason::StepLimit)
    ));
    assert_eq!(result.frames.last().unwrap().step, 300);
    assert_eq!(result.metrics.remaining, 1);
    assert!(result.communication_events.as_ref().unwrap().is_empty());
}
