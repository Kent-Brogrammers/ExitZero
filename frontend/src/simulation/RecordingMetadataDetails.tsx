import type { RecordingMetadata } from "../types/simulation";

/** Display only metadata carried by this result, including results opened from disk. */
export function RecordingMetadataDetails({
  metadata,
}: {
  metadata?: RecordingMetadata;
}) {
  return (
    <section className="simulation-detail-section" aria-label="Engine identity">
      <h4>Engine identity</h4>
      {!metadata ? (
        <p className="note">
          This older recording has no engine identity. Its build and model
          version are unverified.
        </p>
      ) : (
        <>
          <dl className="playback-readout">
            <div>
              <dt>Engine version</dt>
              <dd>{metadata.engine_package_version}</dd>
            </div>
            <div>
              <dt>Build revision</dt>
              <dd className="recording-build-revision">
                <code>{metadata.engine_revision ?? "Unavailable"}</code>
              </dd>
            </div>
            <div>
              <dt>Model version</dt>
              <dd>{metadata.model_version}</dd>
            </div>
            <div>
              <dt>Contract version</dt>
              <dd>{metadata.contract_version}</dd>
            </div>
            <div>
              <dt>Frame sampling</dt>
              <dd>
                Every {metadata.frame_stride_steps} physics{" "}
                {metadata.frame_stride_steps === 1 ? "step" : "steps"}
              </dd>
            </div>
          </dl>
          <p className="note">
            {metadata.engine_revision
              ? "Identifies the engine build that produced this recording. Matching builds do not guarantee identical results across platforms."
              : "This build did not supply a source revision and remains unverified."}{" "}
            Extra event or final frames can occur between samples.
          </p>
        </>
      )}
    </section>
  );
}
