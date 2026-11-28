use serde::{Deserialize, Serialize};

/// Identity captured by the computing core, retained unchanged by saved/cached results.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecordingMetadata {
    pub version: u32,
    pub engine_package_version: String,
    #[serde(deserialize_with = "deserialize_revision")]
    pub engine_revision: Option<String>,
    pub model_version: String,
    pub contract_version: u32,
    pub frame_stride_steps: u32,
}

fn deserialize_revision<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer)
}

fn full_revision(value: &str) -> bool {
    matches!(value.len(), 40 | 64)
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn version_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".+-".contains(&b))
}

impl RecordingMetadata {
    pub fn current(frame_stride_steps: u32) -> Self {
        Self {
            version: 1,
            engine_package_version: env!("CARGO_PKG_VERSION").into(),
            // Only a build-time stamp identifies the binary. Runtime variables,
            // the browser checkout, and current server state cannot rewrite it.
            engine_revision: option_env!("EXITZERO_BUILD_REVISION")
                .filter(|value| full_revision(value))
                .map(str::to_owned),
            model_version: "continuous-2d-v1".into(),
            contract_version: 1,
            frame_stride_steps,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1
            || !version_identifier(&self.engine_package_version)
            || !version_identifier(&self.model_version)
            || self
                .engine_revision
                .as_deref()
                .is_some_and(|value| !full_revision(value))
            || self.contract_version != 1
            || !(1..=100_000).contains(&self.frame_stride_steps)
        {
            return Err("invalid or unsupported recording metadata".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_metadata_captures_the_core_build_and_actual_stride() {
        let metadata = RecordingMetadata::current(7);
        metadata.validate().unwrap();
        assert_eq!(metadata.engine_package_version, env!("CARGO_PKG_VERSION"));
        assert_eq!(metadata.frame_stride_steps, 7);
        assert_eq!(
            metadata.engine_revision.as_deref(),
            option_env!("EXITZERO_BUILD_REVISION").filter(|value| full_revision(value))
        );
        let encoded = serde_json::to_value(&metadata).unwrap();
        assert!(encoded.get("engine_revision").is_some());
        let restored: RecordingMetadata = serde_json::from_value(encoded).unwrap();
        assert_eq!(restored, metadata);
        let mut incomplete = serde_json::to_value(&metadata).unwrap();
        incomplete
            .as_object_mut()
            .unwrap()
            .remove("engine_revision");
        assert!(serde_json::from_value::<RecordingMetadata>(incomplete).is_err());
    }

    #[test]
    fn recording_metadata_does_not_accept_short_or_dirty_revision_hints() {
        for value in [
            "",
            "191114f",
            "main",
            "dirty",
            &"g".repeat(40),
            &format!("{}-dirty", "a".repeat(40)),
        ] {
            assert!(!full_revision(value));
        }
        assert!(full_revision(&"a".repeat(40)));
        assert!(full_revision(&"0".repeat(64)));
        let mut metadata = RecordingMetadata::current(1);
        metadata.engine_revision = Some("191114f".into());
        assert!(metadata.validate().is_err());
        metadata.engine_revision = None;
        metadata.version = 2;
        assert!(metadata.validate().is_err());
        metadata.version = 1;
        metadata.contract_version = 2;
        assert!(metadata.validate().is_err());
        metadata.contract_version = 1;
        metadata.frame_stride_steps = 0;
        assert!(metadata.validate().is_err());
    }
}
