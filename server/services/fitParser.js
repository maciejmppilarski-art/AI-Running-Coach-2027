const FIT_MIME_TYPES = new Set([
  "application/octet-stream",
  "application/fit",
  "application/vnd.garmin.fit",
]);

const MAX_FIT_FILE_BYTES = 25 * 1024 * 1024;

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeSport(value) {
  const sport = String(value || "").toLowerCase();
  if (["run", "running", "trail_running", "treadmill_running"].some(v => sport.includes(v))) return "run";
  if (["cycling", "biking", "ride", "virtual_cycling"].some(v => sport.includes(v))) return "ride";
  if (["swimming", "swim"].some(v => sport.includes(v))) return "swim";
  if (["strength_training", "training", "fitness_equipment", "weight_training"].some(v => sport.includes(v))) return "strength";
  return "other";
}

function normalizeLap(lap, index) {
  return {
    lapIndex: index,
    startedAt: toDate(lap.start_time),
    durationSeconds: finiteNumber(lap.total_elapsed_time),
    movingTimeSeconds: finiteNumber(lap.total_timer_time),
    distanceM: finiteNumber(lap.total_distance),
    avgHeartRate: finiteNumber(lap.avg_heart_rate),
    maxHeartRate: finiteNumber(lap.max_heart_rate),
    avgCadence: finiteNumber(lap.avg_cadence),
    avgSpeedMps: finiteNumber(lap.avg_speed),
    maxSpeedMps: finiteNumber(lap.max_speed),
    avgPowerWatts: finiteNumber(lap.avg_power),
    calories: finiteNumber(lap.total_calories),
  };
}

function normalizeSample(record, index, sessionStart) {
  const recordedAt = toDate(record.timestamp);
  const elapsedSeconds = recordedAt && sessionStart
    ? Math.max(0, (recordedAt.getTime() - sessionStart.getTime()) / 1000)
    : finiteNumber(record.elapsed_time);

  return {
    sampleIndex: index,
    recordedAt,
    elapsedSeconds,
    distanceM: finiteNumber(record.distance),
    speedMps: finiteNumber(record.enhanced_speed ?? record.speed),
    altitudeM: finiteNumber(record.enhanced_altitude ?? record.altitude),
    heartRate: finiteNumber(record.heart_rate),
    cadence: finiteNumber(record.cadence),
    powerWatts: finiteNumber(record.power),
    temperatureC: finiteNumber(record.temperature),
    verticalOscillationMm: finiteNumber(record.vertical_oscillation),
    stanceTimeMs: finiteNumber(record.stance_time),
  };
}

function recordsForSession(records, session, nextSession) {
  const start = toDate(session.start_time);
  if (!start) return records;
  const end = nextSession && toDate(nextSession.start_time)
    ? toDate(nextSession.start_time)
    : new Date(start.getTime() + (finiteNumber(session.total_elapsed_time) || 0) * 1000);

  return records.filter(record => {
    const timestamp = toDate(record.timestamp);
    return timestamp && timestamp >= start && (!end || timestamp <= end);
  });
}

function normalizeParsedFit(parsed) {
  const sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  if (sessions.length === 0) {
    throw new Error("Plik FIT nie zawiera podsumowania sesji treningowej.");
  }

  const records = Array.isArray(parsed.records) ? parsed.records : [];
  const allLaps = Array.isArray(parsed.laps) ? parsed.laps : [];

  return sessions.map((session, sessionIndex) => {
    const startedAt = toDate(session.start_time);
    if (!startedAt) {
      throw new Error(`Sesja FIT nr ${sessionIndex + 1} nie zawiera prawidłowej daty rozpoczęcia.`);
    }

    const nextSession = sessions[sessionIndex + 1];
    const sessionRecords = sessions.length === 1
      ? records
      : recordsForSession(records, session, nextSession);
    const sessionLaps = sessions.length === 1
      ? allLaps
      : allLaps.filter(lap => {
          const lapStart = toDate(lap.start_time);
          const nextStart = nextSession ? toDate(nextSession.start_time) : null;
          return lapStart && lapStart >= startedAt && (!nextStart || lapStart < nextStart);
        });

    const sampleRows = sessionRecords
      .map(normalizeSample)
      .map((_, index) => normalizeSample(sessionRecords[index], index, startedAt))
      .filter(sample => sample.recordedAt || sample.elapsedSeconds !== null);

    return {
      sessionIndex,
      sportType: normalizeSport(session.sport),
      startedAt,
      durationSeconds: finiteNumber(session.total_elapsed_time),
      movingTimeSeconds: finiteNumber(session.total_timer_time),
      distanceM: finiteNumber(session.total_distance),
      elevationGainM: finiteNumber(session.total_ascent),
      avgHeartRate: finiteNumber(session.avg_heart_rate),
      maxHeartRate: finiteNumber(session.max_heart_rate),
      avgCadence: finiteNumber(session.avg_cadence),
      maxCadence: finiteNumber(session.max_cadence),
      avgSpeedMps: finiteNumber(session.avg_speed),
      maxSpeedMps: finiteNumber(session.max_speed),
      avgPowerWatts: finiteNumber(session.avg_power),
      normalizedPowerWatts: finiteNumber(session.normalized_power),
      calories: finiteNumber(session.total_calories),
      deviceName: null,
      laps: sessionLaps.map(normalizeLap),
      samples: sampleRows,
    };
  });
}

async function parseFitBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError("Oczekiwano bufora pliku FIT.");
  if (buffer.length === 0) throw new Error("Plik FIT jest pusty.");
  if (buffer.length > MAX_FIT_FILE_BYTES) throw new Error("Plik FIT przekracza limit 25 MB.");

  const FitParserModule = await import("fit-file-parser");
  const FitParser = FitParserModule.default;
  const parser = new FitParser({
    force: false,
    strict: true,
    mode: "list",
    speedUnit: "m/s",
    lengthUnit: "m",
    elapsedRecordField: true,
  });

  const parsed = await parser.parseAsync(buffer);
  return {
    protocolVersion: finiteNumber(parsed.protocolVersion),
    profileVersion: finiteNumber(parsed.profileVersion),
    sessions: normalizeParsedFit(parsed),
    parserName: "fit-file-parser",
    parserVersion: "6.2.10",
  };
}

module.exports = {
  FIT_MIME_TYPES,
  MAX_FIT_FILE_BYTES,
  finiteNumber,
  normalizeSport,
  normalizeParsedFit,
  parseFitBuffer,
};
