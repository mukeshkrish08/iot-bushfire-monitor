/**
 * classify-bushfire-condition.js
 *
 * Node-RED function node that implements the bushfire-precursor
 * classifier.  It reads the latest environmental and soil payloads
 * from flow context, computes per-variable risk sub-scores, produces
 * a weighted composite Bushfire Condition Score (0.0 - 1.0), and
 * raises an independent Ground Dryness Warning when soil moisture
 * reaches critical levels.
 *
 * Design decisions
 * ----------------
 * - Piecewise-linear deviation functions (riskAbove / riskBelow) map
 *   each variable to [0, 1].  The linear form is intentional: it is
 *   transparent, auditable, and simple to explain to non-technical
 *   stakeholders.
 *
 * - Weights: temperature 0.35, humidity 0.30, soil moisture 0.35.
 *   Temperature and soil moisture carry equal weight because both are
 *   primary fire-weather drivers; humidity is slightly lower as it
 *   correlates with temperature.
 *
 * - The Ground Dryness Warning fires independently of the composite
 *   score.  This is defence-in-depth: a single extreme variable must
 *   not be masked by two benign ones producing a "normal" headline.
 *
 * - A seven-state data-quality model distinguishes between complete,
 *   partial, and stale data so that operators never confuse "no risk"
 *   with "no data".
 */

var env  = flow.get("latest_env")  || null;
var soil = flow.get("latest_soil") || null;

var STALE_LIMIT_MS = 30 * 60 * 1000; // 30 minutes
var now = Date.now();

// ----------------------------------------------------------------
// Deviation functions
// ----------------------------------------------------------------

/**
 * Risk increases as the value rises above a safe maximum.
 * Returns 0.0 at or below safeMax and 1.0 at or above extremeMax.
 */
function riskAbove(v, safeMax, extremeMax) {
    if (v === null || v === undefined || isNaN(v)) return null;
    if (v <= safeMax)    return 0.0;
    if (v >= extremeMax) return 1.0;
    return (v - safeMax) / (extremeMax - safeMax);
}

/**
 * Risk increases as the value falls below a safe minimum.
 * Returns 0.0 at or above safeMin and 1.0 at or below extremeMin.
 */
function riskBelow(v, safeMin, extremeMin) {
    if (v === null || v === undefined || isNaN(v)) return null;
    if (v >= safeMin)    return 0.0;
    if (v <= extremeMin) return 1.0;
    return (safeMin - v) / (safeMin - extremeMin);
}

// ----------------------------------------------------------------
// Data quality assessment (seven states)
// ----------------------------------------------------------------

var envAvailable  = (env  !== null);
var soilAvailable = (soil !== null);
var envAge  = envAvailable  ? (now - env.received_at_ms)  : null;
var soilAge = soilAvailable ? (now - soil.received_at_ms) : null;
var envStale  = envAvailable  && envAge  > STALE_LIMIT_MS;
var soilStale = soilAvailable && soilAge > STALE_LIMIT_MS;

var dataQuality = "complete";
if (!envAvailable && !soilAvailable)   dataQuality = "no_sensor_data";
else if (!envAvailable)                dataQuality = "partial_soil_only";
else if (!soilAvailable)               dataQuality = "partial_env_only";
else if (envStale && soilStale)        dataQuality = "stale_env_and_soil";
else if (envStale)                     dataQuality = "stale_env";
else if (soilStale)                    dataQuality = "stale_soil";

var dataQualityScore = (dataQuality === "complete") ? 0 : 1;

// ----------------------------------------------------------------
// Risk sub-scores
// ----------------------------------------------------------------

var t = env  ? env.temperature_c      : null;
var h = env  ? env.humidity_pct       : null;
var s = soil ? soil.soil_moisture_pct : null;

var dT = riskAbove(t, 28, 40);  // safe <= 28 C, extreme >= 40 C
var dH = riskBelow(h, 40, 15);  // safe >= 40%, extreme <= 15%
var dS = riskBelow(s, 30, 5);   // safe >= 30%, extreme <= 5%

// ----------------------------------------------------------------
// Weighted aggregation
// ----------------------------------------------------------------

var W = { temp: 0.35, humidity: 0.30, soil: 0.35 };

var parts = [], weights = [], labels = [];
if (dT !== null) { parts.push(dT); weights.push(W.temp);     labels.push("temperature"); }
if (dH !== null) { parts.push(dH); weights.push(W.humidity); labels.push("humidity"); }
if (dS !== null) { parts.push(dS); weights.push(W.soil);     labels.push("soil_moisture"); }

var weightSum = weights.reduce(function (a, b) { return a + b; }, 0);
var score = 0, topContributor = "none", topContribution = 0;

if (weightSum > 0) {
    var sum = 0;
    for (var i = 0; i < parts.length; i++) {
        var c = parts[i] * weights[i];
        sum += c;
        if (c > topContribution) { topContribution = c; topContributor = labels[i]; }
    }
    score = sum / weightSum;
}

score = Math.round(score * 1000) / 1000;

// State band classification
var state = "normal";
if (score >= 0.25) state = "elevated";
if (score >= 0.50) state = "high";
if (score >= 0.75) state = "critical";

// Override: no sensor data means we cannot assess risk
if (dataQuality === "no_sensor_data") {
    state = "insufficient_data";
}

// ----------------------------------------------------------------
// Independent Ground Dryness Warning
// ----------------------------------------------------------------

var gdw = false, reason = "none";
if (dS !== null && dS > 0.90) { gdw = true; reason = "soil_sub_score_extreme"; }
if (s  !== null && s  < 5)    { gdw = true; reason = "soil_moisture_below_5_pct"; }

// ----------------------------------------------------------------
// System health (battery + signal strength)
// ----------------------------------------------------------------

var ENV_BATT_LOW  = 3.40;   // volts
var SOIL_BATT_LOW = 3.35;   // volts
var RSSI_WEAK     = -110;   // dBm

var envBattLow   = env  && env.env_battery_v   !== null && env.env_battery_v   < ENV_BATT_LOW;
var soilBattLow  = soil && soil.soil_battery_v !== null && soil.soil_battery_v < SOIL_BATT_LOW;
var envRssiWeak  = env  && env.best_rssi_dbm   !== null && env.best_rssi_dbm   < RSSI_WEAK;
var soilRssiWeak = soil && soil.best_rssi_dbm !== null && soil.best_rssi_dbm  < RSSI_WEAK;

var systemHealthState = "healthy";
var systemHealthScore = 0;
if (envBattLow || soilBattLow || envRssiWeak || soilRssiWeak) {
    systemHealthState = "low";
    systemHealthScore = 1;
}

// ----------------------------------------------------------------
// Output
// ----------------------------------------------------------------

msg.payload = {
    zone_id:                      "zone_01",
    bushfire_condition_score:     score,
    bushfire_risk_state:          state,
    risk_temp_score:              dT,
    risk_humidity_score:          dH,
    risk_soil_score:              dS,
    top_risk_contributor:         topContributor,
    ground_dryness_warning:       gdw,
    ground_dryness_warning_value: gdw ? 1 : 0,
    ground_dryness_reason:        reason,
    data_quality:                 dataQuality,
    data_quality_score:           dataQualityScore,
    system_health_state:          systemHealthState,
    system_health_score:          systemHealthScore,
    env_present:                  envAvailable,
    soil_present:                 soilAvailable,
    env_age_ms:                   envAge,
    soil_age_ms:                  soilAge,
    evaluated_at_ms:              now
};

return msg;
