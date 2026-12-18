const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeSport, normalizeParsedFit } = require("../services/fitParser");

test("maps common FIT sports to canonical activity types", () => {
  assert.equal(normalizeSport("running"), "run");
  assert.equal(normalizeSport("cycling"), "ride");
  assert.equal(normalizeSport("swimming"), "swim");
  assert.equal(normalizeSport("strength_training"), "strength");
  assert.equal(normalizeSport("unknown"), "other");
});

test("normalizes a session without persisting GPS coordinates", () => {
  const parsed = {
    protocolVersion: 2,
    profileVersion: 2100,
    sessions: [{
      start_time: new Date("2026-12-18T08:00:00.000Z"),
      sport: "running",
      total_elapsed_time: 3600,
      total_timer_time: 3500,
      total_distance: 10000,
      avg_heart_rate: 145,
      avg_speed: 2.85,
    }],
    records: [{
      timestamp: new Date("2026-12-18T08:00:01.000Z"),
      distance: 3,
      speed: 3,
      heart_rate: 120,
      cadence: 80,
      position_lat: 123456,
      position_long: 654321,
    }],
    laps: [],
  };

  const [session] = normalizeParsedFit(parsed);
  assert.equal(session.sportType, "run");
  assert.equal(session.distanceM, 10000);
  assert.equal(session.durationSeconds, 3600);
  assert.equal(session.samples.length, 1);
  assert.equal(session.samples[0].heartRate, 120);
  assert.equal(Object.hasOwn(session.samples[0], "position_lat"), false);
  assert.equal(Object.hasOwn(session.samples[0], "position_long"), false);
});

test("rejects a FIT file without sessions", () => {
  assert.throws(() => normalizeParsedFit({ records: [], sessions: [] }), /nie zawiera podsumowania/);
});
