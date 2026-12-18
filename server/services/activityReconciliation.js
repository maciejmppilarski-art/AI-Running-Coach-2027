const MATCH_WINDOW_MS = 2 * 60 * 1000;
const DISTANCE_TOLERANCE_MIN_M = 50;
const DISTANCE_TOLERANCE_RATIO = 0.02;

function distanceTolerance(distanceM) {
  return Math.max(DISTANCE_TOLERANCE_MIN_M, Math.abs(Number(distanceM) || 0) * DISTANCE_TOLERANCE_RATIO);
}

/**
 * Match a FIT session to existing Strava activities.
 * Only one unambiguous close match is linked automatically. Any broader
 * candidate set is sent to manual review; uncertain records never silently merge.
 */
function chooseStravaMatch(fitSession, candidates) {
  const fitStart = new Date(fitSession.startedAt).getTime();
  const possible = (candidates || []).filter(candidate => {
    const candidateStart = new Date(candidate.started_at || candidate.startedAt).getTime();
    if (!Number.isFinite(candidateStart) || Math.abs(candidateStart - fitStart) > 15 * 60 * 1000) return false;
    if (candidate.sport_type && candidate.sport_type !== fitSession.sportType) return false;
    return true;
  });

  const confident = possible.filter(candidate => {
    const candidateStart = new Date(candidate.started_at || candidate.startedAt).getTime();
    const timeClose = Math.abs(candidateStart - fitStart) <= MATCH_WINDOW_MS;
    const rawCandidateDistance = candidate.distance_m ?? candidate.distanceM;
    const candidateDistance = Number(rawCandidateDistance);
    const distanceKnown = rawCandidateDistance !== null
      && rawCandidateDistance !== undefined
      && Number.isFinite(candidateDistance)
      && Number.isFinite(fitSession.distanceM);
    const distanceClose = distanceKnown
      && Math.abs(candidateDistance - fitSession.distanceM) <= distanceTolerance(fitSession.distanceM);
    return timeClose && distanceKnown && distanceClose;
  });

  if (confident.length === 1) {
    return { status: "matched", activityId: String(confident[0].id), reason: "unique_time_and_distance_match" };
  }
  if (confident.length > 1 || possible.length > 0) {
    return { status: "needs_review", activityId: null, reason: "ambiguous_or_partial_match" };
  }
  return { status: "new", activityId: null, reason: "no_candidate_found" };
}

module.exports = { chooseStravaMatch, distanceTolerance };
