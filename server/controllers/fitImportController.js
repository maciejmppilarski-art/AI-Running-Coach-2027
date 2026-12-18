const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const pool = require("../config/db");
const { parseFitBuffer } = require("../services/fitParser");
const { chooseStravaMatch } = require("../services/activityReconciliation");

const SAMPLE_COLUMNS = [
  "activity_id", "sample_index", "recorded_at", "elapsed_seconds", "distance_m",
  "speed_mps", "altitude_m", "heart_rate", "cadence", "power_watts",
  "temperature_c", "vertical_oscillation_mm", "stance_time_ms",
];
const LAP_COLUMNS = [
  "activity_id", "lap_index", "started_at", "duration_seconds", "moving_time_seconds",
  "distance_m", "avg_heart_rate", "max_heart_rate", "avg_cadence", "avg_speed_mps",
  "max_speed_mps", "avg_power_watts", "calories",
];

function safeFilename(value) {
  const name = path.basename(String(value || "activity.fit"));
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "activity.fit";
}

function buildInsertQuery(table, columns, rows, conflictClause = "DO NOTHING") {
  if (!rows.length) return null;
  const values = [];
  const tuples = rows.map(row => {
    const placeholders = row.map(value => {
      values.push(value);
      return `$${values.length}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  return {
    text: `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")} ON CONFLICT ${conflictClause}`,
    values,
  };
}

async function insertRowsInBatches(client, table, columns, rows, batchSize = 400) {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const query = buildInsertQuery(table, columns, rows.slice(offset, offset + batchSize));
    if (query) await client.query(query.text, query.values);
  }
}

async function findStravaCandidates(client, userId, session) {
  const { rows } = await client.query(
    `SELECT a.id::text, a.started_at, a.distance_m, a.sport_type
       FROM activities a
       JOIN activity_sources s ON s.activity_id = a.id
      WHERE a.user_id = $1
        AND s.source = 'strava'
        AND a.sport_type = $2
        AND a.started_at BETWEEN $3::timestamptz - INTERVAL '15 minutes'
                             AND $3::timestamptz + INTERVAL '15 minutes'
      ORDER BY a.started_at ASC`,
    [userId, session.sportType, session.startedAt]
  );
  return rows;
}

async function saveSession(client, { userId, session, fitFileId, sha256 }) {
  const candidates = await findStravaCandidates(client, userId, session);
  const match = chooseStravaMatch(session, candidates);
  let activityId;

  if (match.status === "matched") {
    activityId = match.activityId;
    await client.query(
      `UPDATE activities
          SET started_at = $1,
              duration_seconds = COALESCE($2, duration_seconds),
              moving_time_seconds = COALESCE($3, moving_time_seconds),
              distance_m = COALESCE($4, distance_m),
              elevation_gain_m = COALESCE($5, elevation_gain_m),
              avg_heart_rate = COALESCE($6, avg_heart_rate),
              max_heart_rate = COALESCE($7, max_heart_rate),
              avg_cadence = COALESCE($8, avg_cadence),
              max_cadence = COALESCE($9, max_cadence),
              avg_speed_mps = COALESCE($10, avg_speed_mps),
              max_speed_mps = COALESCE($11, max_speed_mps),
              avg_power_watts = COALESCE($12, avg_power_watts),
              normalized_power_watts = COALESCE($13, normalized_power_watts),
              calories = COALESCE($14, calories),
              updated_at = NOW()
        WHERE id = $15 AND user_id = $16`,
      [
        session.startedAt, session.durationSeconds, session.movingTimeSeconds,
        session.distanceM, session.elevationGainM, session.avgHeartRate,
        session.maxHeartRate, session.avgCadence, session.maxCadence,
        session.avgSpeedMps, session.maxSpeedMps, session.avgPowerWatts,
        session.normalizedPowerWatts, session.calories, activityId, userId,
      ]
    );
  } else {
    const activity = await client.query(
      `INSERT INTO activities (
         user_id, sport_type, started_at, duration_seconds, moving_time_seconds,
         distance_m, elevation_gain_m, avg_heart_rate, max_heart_rate, avg_cadence,
         max_cadence, avg_speed_mps, max_speed_mps, avg_power_watts,
         normalized_power_watts, calories, identity_status
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
       ) RETURNING id::text`,
      [
        userId, session.sportType, session.startedAt, session.durationSeconds,
        session.movingTimeSeconds, session.distanceM, session.elevationGainM,
        session.avgHeartRate, session.maxHeartRate, session.avgCadence,
        session.maxCadence, session.avgSpeedMps, session.maxSpeedMps,
        session.avgPowerWatts, session.normalizedPowerWatts, session.calories,
        match.status === "needs_review" ? "needs_review" : "confirmed",
      ]
    );
    activityId = activity.rows[0].id;
  }

  const externalId = `${sha256}:${session.sessionIndex}`;
  await client.query(
    `INSERT INTO activity_sources (
       user_id, activity_id, source, external_id, source_checksum,
       match_status, match_reason, raw_metadata
     ) VALUES ($1, $2, 'fit', $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (user_id, source, external_id) DO NOTHING`,
    [
      userId, activityId, externalId, sha256, match.status, match.reason,
      JSON.stringify({
        sessionIndex: session.sessionIndex,
        sportType: session.sportType,
        parser: "fit-file-parser@6.2.10",
      }),
    ]
  );

  await client.query(
    `INSERT INTO fit_file_activities (fit_file_id, activity_id, session_index)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [fitFileId, activityId, session.sessionIndex]
  );

  const sampleRows = session.samples.map(sample => [
    activityId, sample.sampleIndex, sample.recordedAt, sample.elapsedSeconds,
    sample.distanceM, sample.speedMps, sample.altitudeM, sample.heartRate,
    sample.cadence, sample.powerWatts, sample.temperatureC,
    sample.verticalOscillationMm, sample.stanceTimeMs,
  ]);
  await insertRowsInBatches(client, "activity_samples", SAMPLE_COLUMNS, sampleRows);

  const lapRows = session.laps.map(lap => [
    activityId, lap.lapIndex, lap.startedAt, lap.durationSeconds,
    lap.movingTimeSeconds, lap.distanceM, lap.avgHeartRate, lap.maxHeartRate,
    lap.avgCadence, lap.avgSpeedMps, lap.maxSpeedMps, lap.avgPowerWatts, lap.calories,
  ]);
  await insertRowsInBatches(client, "activity_laps", LAP_COLUMNS, lapRows);

  return {
    activityId,
    sessionIndex: session.sessionIndex,
    sportType: session.sportType,
    matchStatus: match.status,
    matchReason: match.reason,
    samples: sampleRows.length,
    laps: lapRows.length,
  };
}

async function uploadFit(req, res, next) {
  const userId = req.authenticatedUserId;
  const buffer = req.body;

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return res.status(400).json({ success: false, error: "Prześlij plik FIT jako application/octet-stream." });
  }

  const originalFilename = safeFilename(req.get("x-file-name"));
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  let importJobId = null;
  let storagePath = null;
  let createdStorageFile = false;

  try {
    const duplicate = await pool.query(
      "SELECT id::text FROM fit_files WHERE user_id = $1 AND sha256 = $2",
      [userId, sha256]
    );
    if (duplicate.rows.length) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        fitFileId: duplicate.rows[0].id,
        message: "Ten plik FIT został już zaimportowany.",
      });
    }

    const parsed = await parseFitBuffer(buffer);
    const storageRoot = process.env.FIT_STORAGE_DIR
      ? path.resolve(process.env.FIT_STORAGE_DIR)
      : path.resolve(process.cwd(), "server", "storage", "fit");
    const userDirectory = path.join(storageRoot, userId);
    const storageKey = path.posix.join(userId, `${sha256}.fit`);
    storagePath = path.join(userDirectory, `${sha256}.fit`);

    await fs.mkdir(userDirectory, { recursive: true });
    try {
      await fs.writeFile(storagePath, buffer, { flag: "wx", mode: 0o600 });
      createdStorageFile = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    const job = await pool.query(
      `INSERT INTO import_jobs (user_id, source, status, original_filename, source_checksum)
       VALUES ($1, 'fit', 'processing', $2, $3) RETURNING id::text`,
      [userId, originalFilename, sha256]
    );
    importJobId = job.rows[0].id;

    const client = await pool.connect();
    let fitFileId;
    let importedSessions = [];
    try {
      await client.query("BEGIN");
      const file = await client.query(
        `INSERT INTO fit_files (
           user_id, sha256, original_filename, storage_key, file_size_bytes,
           parser_name, parser_version, protocol_version, profile_version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id::text`,
        [
          userId, sha256, originalFilename, storageKey, buffer.length,
          parsed.parserName, parsed.parserVersion, parsed.protocolVersion,
          parsed.profileVersion,
        ]
      );
      fitFileId = file.rows[0].id;

      for (const session of parsed.sessions) {
        importedSessions.push(await saveSession(client, { userId, session, fitFileId, sha256 }));
      }

      const needsReview = importedSessions.some(item => item.matchStatus === "needs_review");
      await client.query(
        "UPDATE fit_files SET parse_status = $1 WHERE id = $2",
        [needsReview ? "needs_review" : "parsed", fitFileId]
      );
      await client.query(
        `UPDATE import_jobs
            SET status = $1, result = $2::jsonb, finished_at = NOW()
          WHERE id = $3`,
        [
          needsReview ? "needs_review" : "completed",
          JSON.stringify({ fitFileId, sessions: importedSessions }),
          importJobId,
        ]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    return res.status(201).json({
      success: true,
      fitFileId,
      sha256,
      sessions: importedSessions,
      reviewRequired: importedSessions.some(item => item.matchStatus === "needs_review"),
    });
  } catch (error) {
    if (importJobId) {
      await pool.query(
        "UPDATE import_jobs SET status = 'failed', error_message = $1, finished_at = NOW() WHERE id = $2",
        [String(error.message || error).slice(0, 1000), importJobId]
      ).catch(() => {});
    }
    if (createdStorageFile && storagePath) {
      await fs.unlink(storagePath).catch(() => {});
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (/FIT|sesji|CRC|header|record|file|small|empty/i.test(errorMessage)) {
      return res.status(422).json({ success: false, error: errorMessage });
    }
    return next(error);
  }
}

module.exports = { uploadFit };
