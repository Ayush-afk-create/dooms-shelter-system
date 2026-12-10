/**
 * Shelter Allocation Protocol
 *
 * Allocates users to the best available open shelters based on road-network
 * distance (via OSRM table service with Haversine fallback), shelter strength,
 * and remaining capacity.
 */

const OSRM_BASE_URL = 'https://router.project-osrm.org/table/v1/driving';
const OSRM_TIMEOUT_MS = 5000;

function deg2rad(deg) {
  return deg * (Math.PI / 180);
}

/**
 * Haversine formula to calculate great-circle distance in kilometers.
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = deg2rad(lat2 - lat1);
  const dLon = deg2rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculates a suitability score for a shelter relative to a user.
 * Balances distance (closer is better) and strength (higher is better).
 */
function calculateShelterScore(distanceKm, strength = 80) {
  const distAdjusted = Math.max(distanceKm, 0.1);
  return strength / Math.sqrt(distAdjusted);
}

/**
 * Fetches road-network distance (km) and duration (sec) matrices from OSRM.
 * Returns null if OSRM is unreachable or returns an invalid response.
 */
async function fetchOsrmMatrix(users, shelters) {
  if (users.length === 0 || shelters.length === 0) return null;

  const coords = [
    ...users.map(u => `${u.lon},${u.lat}`),
    ...shelters.map(s => `${s.lon},${s.lat}`)
  ].join(';');

  const sources = users.map((_, i) => i).join(';');
  const destinations = shelters.map((_, i) => users.length + i).join(';');
  const url = `${OSRM_BASE_URL}/${coords}?sources=${sources}&destinations=${destinations}&annotations=distance,duration`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
    if (!res.ok) return null;

    const data = await res.json();
    if (data.code !== 'Ok' || !Array.isArray(data.distances)) return null;

    return {
      distances: data.distances,
      durations: Array.isArray(data.durations) ? data.durations : null
    };
  } catch {
    return null;
  }
}

/**
 * Allocates an array of users to available open shelters.
 *
 * @param {Array<{id: string, lat: number, lon: number, count?: number}>} users
 * @param {Array<{id: string, lat: number, lon: number, max_capacity: number, current_occupancy?: number, status?: string, strength?: number}>} shelters
 * @returns {Promise<{allocations: Array, shelters: Array, routingSource: string}>}
 */
async function allocateShelters(users = [], shelters = []) {
  const availableShelters = shelters
    .filter(s => s.status === 'open' && (s.current_occupancy || 0) < s.max_capacity)
    .map(s => ({
      ...s,
      current_occupancy: s.current_occupancy || 0
    }));

  const osrmMatrix = await fetchOsrmMatrix(users, availableShelters);
  const routingSource = osrmMatrix ? 'osrm' : 'haversine';

  const allocations = users.map((user, uIdx) => {
    const groupSize = user.count || 1;

    const ranked = availableShelters
      .map((shelter, sIdx) => {
        const osrmDistMeters = osrmMatrix?.distances?.[uIdx]?.[sIdx];
        const osrmDurSec = osrmMatrix?.durations?.[uIdx]?.[sIdx];
        const usedOsrm = typeof osrmDistMeters === 'number' && Number.isFinite(osrmDistMeters);

        const distanceKm = usedOsrm
          ? osrmDistMeters / 1000
          : calculateDistance(user.lat, user.lon, shelter.lat, shelter.lon);

        const durationSec = usedOsrm && typeof osrmDurSec === 'number' ? osrmDurSec : null;
        const score = calculateShelterScore(distanceKm, shelter.strength ?? 80);

        return {
          shelter,
          distanceKm,
          durationSec,
          score,
          routingSource: usedOsrm ? 'osrm' : 'haversine'
        };
      })
      .sort((a, b) => b.score - a.score);

    for (const candidate of ranked) {
      const remaining = candidate.shelter.max_capacity - candidate.shelter.current_occupancy;
      if (remaining >= groupSize) {
        candidate.shelter.current_occupancy += groupSize;
        return {
          userId: user.id,
          shelterId: candidate.shelter.id,
          distanceKm: Number(candidate.distanceKm.toFixed(3)),
          durationSec: candidate.durationSec !== null ? Math.round(candidate.durationSec) : null,
          score: Number(candidate.score.toFixed(3)),
          routingSource: candidate.routingSource,
          stranded: false
        };
      }
    }

    return {
      userId: user.id,
      shelterId: null,
      distanceKm: null,
      durationSec: null,
      score: null,
      routingSource,
      stranded: true
    };
  });

  return {
    allocations,
    shelters: availableShelters,
    routingSource
  };
}

module.exports = {
  allocateShelters,
  calculateDistance,
  calculateShelterScore
};
