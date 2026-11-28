use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use exitzero::{
    api::router,
    models::{BuildingScenario, Point, PursuitConfig, RecordingMetadata, SimulationResult},
    simulation::simulate,
};
use serde_json::{Value, json};
use tower::ServiceExt;

fn input() -> BuildingScenario {
    let mut b: BuildingScenario =
        serde_json::from_str(include_str!("../../shared/examples/building.json")).unwrap();
    b.spawn_zones.clear();
    b.placed_occupants = [9.75, 10.35, 10.95]
        .into_iter()
        .enumerate()
        .map(|(i, y)| {
            serde_json::from_value(json!({"id":format!("person-{i}"),"x":2.6,"y":y})).unwrap()
        })
        .collect();
    b.max_steps = 2;
    b.time_step_seconds = 0.01;
    b
}

#[test]
fn recording_metadata_uses_actual_stride_in_both_engines() {
    let mut b = input();
    b.max_steps = 100_000;
    b.time_step_seconds = 0.1;
    for pursuit in [false, true] {
        b.pursuit = pursuit.then_some(PursuitConfig {
            stalker_start: Point { x: 20.0, y: 5.0 },
            stalker_speed: 0.1,
            survivor_speed: 1.3,
            capture_radius: 0.5,
            avoidance_radius: 2.0,
        });
        let result = simulate(&b).unwrap();
        result.validate().unwrap();
        assert_eq!(
            result.recording_metadata,
            Some(RecordingMetadata::current(2))
        );
        assert!(result.frames.len() >= 2);
    }
}

#[test]
fn recording_metadata_is_optional_for_legacy_results_and_strict_when_present() {
    let legacy: Value =
        serde_json::from_str(include_str!("../../shared/examples/simulation.mock.json")).unwrap();
    let result: SimulationResult = serde_json::from_value(legacy.clone()).unwrap();
    result.validate().unwrap();
    assert!(result.recording_metadata.is_none());
    assert!(
        serde_json::to_value(&result)
            .unwrap()
            .get("recording_metadata")
            .is_none()
    );
    let mut current = legacy.clone();
    current["recording_metadata"] = serde_json::to_value(RecordingMetadata::current(3)).unwrap();
    let restored: SimulationResult = serde_json::from_value(current.clone()).unwrap();
    restored.validate().unwrap();
    assert_eq!(
        restored.recording_metadata,
        Some(RecordingMetadata::current(3))
    );
    current["recording_metadata"]["version"] = json!(2);
    assert!(
        serde_json::from_value::<SimulationResult>(current)
            .unwrap()
            .validate()
            .is_err()
    );
    let mut null = legacy;
    null["recording_metadata"] = Value::Null;
    assert!(serde_json::from_value::<SimulationResult>(null).is_err());
}

async fn request(app: &Router, path: &str, payload: Option<Value>) -> Vec<u8> {
    let request = match payload {
        Some(value) => Request::post(path)
            .header("content-type", "application/json")
            .body(Body::from(value.to_string()))
            .unwrap(),
        None => Request::get(path).body(Body::empty()).unwrap(),
    };
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    to_bytes(response.into_body(), 2_000_000)
        .await
        .unwrap()
        .to_vec()
}

#[tokio::test]
async fn recording_metadata_survives_live_completion_and_cached_jobs() {
    let app = router();
    let payload = serde_json::to_value(input()).unwrap();
    let direct: Value =
        serde_json::from_slice(&request(&app, "/api/simulate", Some(payload.clone())).await)
            .unwrap();
    assert_eq!(
        direct["recording_metadata"],
        serde_json::to_value(RecordingMetadata::current(1)).unwrap()
    );
    let live = request(&app, "/api/simulate/live", Some(payload.clone())).await;
    let complete: Value = String::from_utf8(live)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .find(|event| event["type"] == "complete")
        .unwrap();
    assert_eq!(complete["result"], direct);

    // Only fully completed simulations are reusable in the existing job cache.
    let mut cache_input = input();
    cache_input.max_steps = 500;
    cache_input.time_step_seconds = 0.1;
    let cache_payload = serde_json::to_value(cache_input).unwrap();

    let mut job: Value = serde_json::from_slice(
        &request(
            &app,
            "/api/jobs",
            Some(json!({
                "id":"metadata-first", "request":{"kind":"simulate", "building":cache_payload}
            })),
        )
        .await,
    )
    .unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while job["status"] != "completed" {
            assert_ne!(job["status"], "failed", "{job}");
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            job = serde_json::from_slice(&request(&app, "/api/jobs/metadata-first", None).await)
                .unwrap();
        }
    })
    .await
    .unwrap();
    let first: Value =
        serde_json::from_slice(&request(&app, "/api/jobs/metadata-first/result", None).await)
            .unwrap();
    assert_eq!(first["status"], "completed");
    assert_eq!(first["recording_metadata"], direct["recording_metadata"]);
    let cached: Value = serde_json::from_slice(
        &request(
            &app,
            "/api/jobs",
            Some(json!({
                "id":"metadata-second", "request":{"kind":"simulate", "building":cache_payload}
            })),
        )
        .await,
    )
    .unwrap();
    assert_eq!(cached["cached"], true);
    let cached_path = format!("/api/jobs/{}/result", cached["id"].as_str().unwrap());
    let reopened: Value = serde_json::from_slice(&request(&app, &cached_path, None).await).unwrap();
    assert_eq!(reopened, first);
}
