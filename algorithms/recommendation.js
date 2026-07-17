/**
 * Nepal Nirvana – Context-Aware Adaptive Recommendation System
 * Hybrid: KNN (Euclidean) + Cosine Similarity + Context + Behavior
 * Final Score = 0.4 * Similarity + 0.3 * Context + 0.3 * Behavior
 */

const difficultyMap = { Easy: 1, Moderate: 2, Hard: 3, Extreme: 4 };
const categoryMap = {
  'Trekking': 1, 'Cultural': 2, 'Adventure': 3, 'Wildlife': 4,
  'Cultural Trekking': 5, 'Helicopter Tour': 6, 'Pilgrimage': 7
};

function packageToVector(pkg) {
  const maxPrice = 150000, maxDuration = 25, maxAltitude = 6000;
  return [
    pkg.price / maxPrice,
    pkg.duration / maxDuration,
    (difficultyMap[pkg.difficulty] || 2) / 4,
    (pkg.altitude || 0) / maxAltitude,
    (pkg.rating || 3) / 5
  ];
}

function prefToVector(prefs, allPackages) {
  const maxPrice = 150000, maxDuration = 25, maxAltitude = 6000;
  const diffNum = difficultyMap[prefs.preferred_difficulty] || 2;
  const budgetMid = ((Number(prefs.budget_min) || 0) + (Number(prefs.budget_max) || maxPrice)) / 2;
  const durationMid = ((prefs.preferred_duration_min || 1) + (prefs.preferred_duration_max || 14)) / 2;
  return [
    budgetMid / maxPrice,
    durationMid / maxDuration,
    diffNum / 4,
    0.3, // neutral altitude
    0.7  // neutral rating preference
  ];
}

function euclideanDistance(v1, v2) {
  return Math.sqrt(v1.reduce((sum, val, i) => sum + Math.pow(val - v2[i], 2), 0));
}

function cosineSimilarity(v1, v2) {
  const dot = v1.reduce((sum, val, i) => sum + val * v2[i], 0);
  const mag1 = Math.sqrt(v1.reduce((sum, val) => sum + val * val, 0));
  const mag2 = Math.sqrt(v2.reduce((sum, val) => sum + val * val, 0));
  if (mag1 === 0 || mag2 === 0) return 0;
  return dot / (mag1 * mag2);
}

function contextScore(pkg, prefs) {
  // Popularity score
  const popularityScore = (pkg.rating || 0) / 5;

  // Budget compatibility
  const budgetMin = Number(prefs.budget_min) || 0;
  const budgetMax = Number(prefs.budget_max) || 150000;
  let budgetScore = 0;
  if (pkg.price >= budgetMin && pkg.price <= budgetMax) {
    budgetScore = 1;
  } else if (pkg.price < budgetMin) {
    budgetScore = 0.7;
  } else {
    budgetScore = Math.max(0, 1 - (pkg.price - budgetMax) / budgetMax);
  }

  // Seasonal relevance (simplified: Nepal trekking seasons Oct-Nov, Mar-Apr)
  const month = new Date().getMonth() + 1;
  let seasonScore = 0.5;
  if ([3, 4, 10, 11].includes(month)) {
    if (pkg.category === 'Trekking') seasonScore = 1.0;
    else seasonScore = 0.8;
  } else if ([12, 1, 2].includes(month)) {
    if (pkg.difficulty === 'Easy') seasonScore = 0.9;
    else if (pkg.difficulty === 'Moderate') seasonScore = 0.7;
    else seasonScore = 0.4;
  }

  return (popularityScore * 0.4 + budgetScore * 0.4 + seasonScore * 0.2);
}

function behaviorScore(pkg, userHistory) {
  if (!userHistory || userHistory.length === 0) return 0.5;

  // Match categories/difficulty from past bookings/views
  let score = 0;
  let count = 0;

  userHistory.forEach(item => {
    if (item.category === pkg.category) { score += 1; count++; }
    if (item.difficulty === pkg.difficulty) { score += 0.7; count++; }
    if (item.region === pkg.region) { score += 0.5; count++; }
  });

  if (count === 0) return 0.5;
  return Math.min(1, score / (userHistory.length * 2.2));
}

/**
 * Main recommendation function
 * @param {object} prefs – user_preferences row
 * @param {array} packages – all active packages from DB
 * @param {array} userHistory – past bookings/views [{category, difficulty, region}]
 * @param {number} k – number of recommendations
 */
function getRecommendations(prefs, packages, userHistory = [], k = 8) {
  if (!packages || packages.length === 0) return [];

  const userVec = prefToVector(prefs || {}, packages);

  const scored = packages.map(pkg => {
    const pkgVec = packageToVector(pkg);

    // KNN similarity (1 - normalized euclidean)
    const maxDist = Math.sqrt(pkgVec.length);
    const dist = euclideanDistance(userVec, pkgVec);
    const knnScore = 1 - (dist / maxDist);

    // Cosine similarity
    const cosScore = cosineSimilarity(userVec, pkgVec);

    // Combined similarity = avg of knn and cosine
    const similarityScore = (knnScore + cosScore) / 2;

    const ctxScore = contextScore(pkg, prefs || {});
    const behScore = behaviorScore(pkg, userHistory);

    const finalScore = (0.4 * similarityScore) + (0.3 * ctxScore) + (0.3 * behScore);

    return { ...pkg, _score: Math.round(finalScore * 100) / 100 };
  });

  scored.sort((a, b) => b._score - a._score);
  return scored.slice(0, k);
}

module.exports = { getRecommendations };
