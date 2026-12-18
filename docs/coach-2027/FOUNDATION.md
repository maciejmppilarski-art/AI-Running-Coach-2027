# Coach 2027 — foundation and FIT import contract

Status: first implementation increment, on `feature/coach-2027-foundation`.

## Goals of this increment

- Preserve the existing application and its legacy tables.
- Add a canonical multi-sport activity model.
- Accept authenticated FIT uploads.
- Preserve the original FIT file privately for future reprocessing.
- Store normalized lap and time-series metrics.
- Avoid persisting route coordinates in normalized samples by default.
- Link FIT sessions to Strava activities only when there is one strong match.

## Data flow

1. A logged-in user uploads a FIT file to `POST /api/import/fit`.
2. The endpoint enforces a 25 MB request limit and accepts a raw FIT body.
3. The server validates and parses the file with the pinned `fit-file-parser@6.2.10` package.
4. The server computes SHA-256 and checks whether this exact file was already imported for this user.
5. The original file is saved below `FIT_STORAGE_DIR` (default: `server/storage/fit`), outside the public web root, with restrictive file permissions.
6. Each FIT session becomes one canonical activity. Laps and samples are linked to that activity.
7. A FIT session is attached to an existing Strava activity only if there is exactly one candidate with a close start time, compatible sport, and distance within tolerance.
8. Ambiguous candidates create a review-required activity. They are not silently merged.
9. The import job and result are recorded in PostgreSQL.

## Canonical units

- Distance: metres.
- Duration: seconds.
- Speed: metres per second.
- Elevation: metres.
- Heart rate: beats per minute.
- Cadence: as decoded by the FIT profile (device/sport semantics retained for later refinement).
- Power: watts.
- Temperature: degrees Celsius.

## Tables added by migration 001

- `activities`: canonical activity summary.
- `activity_sources`: source identifiers and reconciliation evidence.
- `fit_files`: checksum, original name, storage key, parser versions and status.
- `fit_file_activities`: links one FIT file to one or more sessions/activities.
- `activity_laps`: lap summaries.
- `activity_samples`: time-series measurements, without GPS coordinates.
- `import_jobs`: import status and diagnostics.

The migration is additive. Do not use the legacy `server/db/schema.sql` as an upgrade script: it contains `DROP TABLE` statements.

## Reconciliation policy

A candidate must be from the same user and sport, and fall within a 15-minute search window. Automatic linking requires:

- start times no more than 120 seconds apart;
- distance difference no greater than the larger of 50 metres or 2% of the FIT distance;
- exactly one candidate satisfying those checks.

A broad/partial candidate without a unique strong match (including a candidate with no usable distance) is marked `needs_review`. A lack of candidates creates a new confirmed activity. This is intentionally conservative: a duplicate requiring review is safer than silently merging the wrong sessions.

## Privacy and security

- FIT upload requires an authenticated application session.
- The upload endpoint is not exposed as a static file route.
- The source file may contain GPS coordinates and other sensitive device data. It is stored outside the public web root and excluded from Git.
- The normalized `activity_samples` table intentionally omits latitude/longitude.
- Production deployment must set a private `FIT_STORAGE_DIR` or private object-storage adapter, restrict operator access, encrypt backups/storage, and implement retention/deletion controls.
- No sample FIT files, activity exports, tokens, or real athlete data belong in the repository.

## API contract

`POST /api/import/fit`

Headers:
- `Content-Type: application/octet-stream` (also accepts `application/fit` and `application/vnd.garmin.fit`)
- `X-File-Name: activity.fit`

Body: raw FIT bytes.

Success response contains `fitFileId`, `sha256`, parsed sessions and match status. Re-uploading the same file for the same user returns `duplicate: true`.

## Known limitations in this increment

- Legacy Strava data in `run_data` is not yet backfilled into `activities` and `activity_sources`. It therefore cannot be used for FIT-to-Strava reconciliation until that adapter/backfill is delivered.
- The current Strava importer still uses legacy environment-token logic. Per-athlete OAuth token storage/refresh and scoped API synchronization are follow-up work.
- There is no review UI or API yet for `needs_review` matches.
- FIT source files are stored on local disk in development. A production object-storage adapter is not yet implemented.
- No user-facing upload screen has been added; the endpoint can be exercised with curl or an authenticated client request.

## Next implementation increments

1. Backfill existing `run_data` into canonical activities and sources, idempotently.
2. Implement per-user Strava OAuth token persistence/refresh and incremental activity ingestion.
3. Add a reconciliation review endpoint and UI.
4. Add a FIT upload UI with explicit user feedback and import history.
5. Add database integration tests using an isolated PostgreSQL database.
6. Add retention and deletion workflows for source files and personal activity data.
