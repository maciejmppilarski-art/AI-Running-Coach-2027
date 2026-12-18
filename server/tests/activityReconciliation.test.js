const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseStravaMatch, distanceTolerance } = require("../services/activityReconciliation");

const fit = {
  startedAt: new Date("2026-12-18T08:00:00.000Z"),
  sportType: "run",
  distanceM: 10000,
};

test("links one unambiguous Strava activity with close time and distance", () => {
  const result = chooseStravaMatch(fit, [{
    id: "123", started_at: new Date("2026-12-18T08:00:45.000Z"),
    sport_type: "run", distance_m: 10040,
  }]);
  assert.equal(result.status, "matched");
  assert.equal(result.activityId, "123");
});

test("does not auto-link when multiple candidates are plausible", () => {
  const result = chooseStravaMatch(fit, [
    { id: "123", started_at: new Date("2026-12-18T08:00:30.000Z"), sport_type: "run", distance_m: 10010 },
    { id: "124", started_at: new Date("2026-12-18T08:01:00.000Z"), sport_type: "run", distance_m: 10020 },
  ]);
  assert.equal(result.status, "needs_review");
  assert.equal(result.activityId, null);
});

test("sends a time-only candidate to manual review when distance is unavailable", () => {
  const result = chooseStravaMatch(fit, [{
    id: "125", started_at: new Date("2026-12-18T08:00:30.000Z"),
    sport_type: "run", distance_m: null,
  }]);
  assert.equal(result.status, "needs_review");
  assert.equal(result.activityId, null);
});

test("does not auto-link different sports or distant activities", () => {
  const result = chooseStravaMatch(fit, [
    { id: "123", started_at: new Date("2026-12-18T08:00:20.000Z"), sport_type: "ride", distance_m: 10000 },
    { id: "124", started_at: new Date("2026-12-18T08:20:00.000Z"), sport_type: "run", distance_m: 10000 },
  ]);
  assert.equal(result.status, "new");
});

test("uses a 50 metre minimum distance tolerance", () => {
  assert.equal(distanceTolerance(1000), 50);
  assert.equal(distanceTolerance(10000), 200);
});
