/**
 * classifier.test.js
 *
 * Tests for the bushfire-condition classifier.
 * Covers threshold boundaries, weighted scoring, state bands,
 * the independent Ground Dryness Warning, data quality states,
 * and system health checks.
 */

"use strict";

var fs   = require("fs");
var path = require("path");
var assert = require("assert");

var classifierPath = path.join(__dirname, "..", "nodered-functions", "classify-bushfire-condition.js");

// -----------------------------------------------------------------
// Test helpers
// -----------------------------------------------------------------

function createFlow(envData, soilData) {
    var store = {};
    if (envData) store.latest_env = envData;
    if (soilData) store.latest_soil = soilData;
    return {
        get: function (key) { return store[key] !== undefined ? store[key] : null; },
        set: function (key, val) { store[key] = val; }
    };
}

function makeEnv(overrides) {
    var defaults = {
        temperature_c: 22,
        humidity_pct: 55,
        env_battery_v: 3.55,
        best_rssi_dbm: -72,
        best_snr_db: 9.5,
        received_at_ms: Date.now()
    };
    return Object.assign({}, defaults, overrides);
}

function makeSoil(overrides) {
    var defaults = {
        soil_moisture_pct: 35,
        soil_battery_v: 3.40,
        best_rssi_dbm: -95,
        best_snr_db: 3.5,
        received_at_ms: Date.now()
    };
    return Object.assign({}, defaults, overrides);
}

function runClassifier(env, soil) {
    var flow = createFlow(env, soil);
    var msg = { payload: {} };
    var src = fs.readFileSync(classifierPath, "utf8");
    var fn = new Function("msg", "flow", "Date", src + "\n; return msg;");
    return fn(msg, flow, Date).payload;
}

var passed = 0;
var failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log("  PASS: " + name);
        passed++;
    } catch (err) {
        console.log("  FAIL: " + name);
        console.log("        " + err.message);
        failed++;
    }
}

// -----------------------------------------------------------------
// riskAbove / riskBelow boundary tests (via classifier output)
// -----------------------------------------------------------------

console.log("\n--- Temperature sub-score (riskAbove: safe=28, extreme=40) ---");

test("temperature at safe max (28 C) produces sub-score 0", function () {
    var r = runClassifier(makeEnv({ temperature_c: 28 }), makeSoil());
    assert.strictEqual(r.risk_temp_score, 0);
});

test("temperature at extreme max (40 C) produces sub-score 1", function () {
    var r = runClassifier(makeEnv({ temperature_c: 40 }), makeSoil());
    assert.strictEqual(r.risk_temp_score, 1);
});

test("temperature at midpoint (34 C) produces sub-score 0.5", function () {
    var r = runClassifier(makeEnv({ temperature_c: 34 }), makeSoil());
    assert.strictEqual(r.risk_temp_score, 0.5);
});

test("temperature below safe max (20 C) produces sub-score 0", function () {
    var r = runClassifier(makeEnv({ temperature_c: 20 }), makeSoil());
    assert.strictEqual(r.risk_temp_score, 0);
});

test("temperature above extreme (45 C) is clamped to 1", function () {
    var r = runClassifier(makeEnv({ temperature_c: 45 }), makeSoil());
    assert.strictEqual(r.risk_temp_score, 1);
});

console.log("\n--- Humidity sub-score (riskBelow: safe=40, extreme=15) ---");

test("humidity at safe min (40%) produces sub-score 0", function () {
    var r = runClassifier(makeEnv({ humidity_pct: 40 }), makeSoil());
    assert.strictEqual(r.risk_humidity_score, 0);
});

test("humidity at extreme min (15%) produces sub-score 1", function () {
    var r = runClassifier(makeEnv({ humidity_pct: 15 }), makeSoil());
    assert.strictEqual(r.risk_humidity_score, 1);
});

test("humidity above safe (60%) produces sub-score 0", function () {
    var r = runClassifier(makeEnv({ humidity_pct: 60 }), makeSoil());
    assert.strictEqual(r.risk_humidity_score, 0);
});

console.log("\n--- Soil sub-score (riskBelow: safe=30, extreme=5) ---");

test("soil at safe min (30%) produces sub-score 0", function () {
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 30 }));
    assert.strictEqual(r.risk_soil_score, 0);
});

test("soil at extreme (5%) produces sub-score 1", function () {
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 5 }));
    assert.strictEqual(r.risk_soil_score, 1);
});

test("soil at 4.15% (real deployment value) produces sub-score 1", function () {
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 4.15 }));
    assert.strictEqual(r.risk_soil_score, 1);
});

// -----------------------------------------------------------------
// Weighted composite score
// -----------------------------------------------------------------

console.log("\n--- Weighted composite score ---");

test("all safe readings produce score 0", function () {
    var r = runClassifier(makeEnv(), makeSoil());
    assert.strictEqual(r.bushfire_condition_score, 0);
});

test("all extreme readings produce score 1", function () {
    var r = runClassifier(
        makeEnv({ temperature_c: 42, humidity_pct: 10 }),
        makeSoil({ soil_moisture_pct: 3 })
    );
    assert.strictEqual(r.bushfire_condition_score, 1);
});

test("real deployment scenario produces score 0.35", function () {
    // temp 21.8 (safe), humidity 43 (safe), soil 4.15% (extreme)
    var r = runClassifier(
        makeEnv({ temperature_c: 21.8, humidity_pct: 43 }),
        makeSoil({ soil_moisture_pct: 4.15 })
    );
    assert.strictEqual(r.bushfire_condition_score, 0.35);
});

test("top_risk_contributor correctly identifies soil moisture", function () {
    var r = runClassifier(
        makeEnv({ temperature_c: 21.8, humidity_pct: 43 }),
        makeSoil({ soil_moisture_pct: 4.15 })
    );
    assert.strictEqual(r.top_risk_contributor, "soil_moisture");
});

// -----------------------------------------------------------------
// State band classification
// -----------------------------------------------------------------

console.log("\n--- State band classification ---");

test("score 0.0 maps to 'normal'", function () {
    var r = runClassifier(makeEnv(), makeSoil());
    assert.strictEqual(r.bushfire_risk_state, "normal");
});

test("score 0.35 maps to 'elevated'", function () {
    var r = runClassifier(
        makeEnv({ temperature_c: 21.8, humidity_pct: 43 }),
        makeSoil({ soil_moisture_pct: 4.15 })
    );
    assert.strictEqual(r.bushfire_risk_state, "elevated");
});

test("score >= 0.75 maps to 'critical'", function () {
    var r = runClassifier(
        makeEnv({ temperature_c: 42, humidity_pct: 10 }),
        makeSoil({ soil_moisture_pct: 3 })
    );
    assert.strictEqual(r.bushfire_risk_state, "critical");
});

// -----------------------------------------------------------------
// Ground Dryness Warning
// -----------------------------------------------------------------

console.log("\n--- Ground Dryness Warning (defence-in-depth) ---");

test("GDW fires when soil < 5%", function () {
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 4.5 }));
    assert.strictEqual(r.ground_dryness_warning, true);
    assert.strictEqual(r.ground_dryness_reason, "soil_moisture_below_5_pct");
    assert.strictEqual(r.ground_dryness_warning_value, 1);
});

test("GDW fires when soil sub-score > 0.90", function () {
    // soil at 7.5%: sub-score = (30 - 7.5) / (30 - 5) = 0.9
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 7.5 }));
    assert.strictEqual(r.ground_dryness_warning, false);
    // soil at 7.4%: sub-score = (30 - 7.4) / (30 - 5) = 0.904
    var r2 = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 7.4 }));
    assert.strictEqual(r2.ground_dryness_warning, true);
    assert.strictEqual(r2.ground_dryness_reason, "soil_sub_score_extreme");
});

test("GDW does not fire when soil is safe", function () {
    var r = runClassifier(makeEnv(), makeSoil({ soil_moisture_pct: 35 }));
    assert.strictEqual(r.ground_dryness_warning, false);
    assert.strictEqual(r.ground_dryness_warning_value, 0);
});

test("GDW does not fire when soil data is unavailable", function () {
    var r = runClassifier(makeEnv(), null);
    assert.strictEqual(r.ground_dryness_warning, false);
});

// -----------------------------------------------------------------
// Seven-state data quality
// -----------------------------------------------------------------

console.log("\n--- Data quality states ---");

test("both sensors present and fresh = 'complete'", function () {
    var r = runClassifier(makeEnv(), makeSoil());
    assert.strictEqual(r.data_quality, "complete");
});

test("env only = 'partial_env_only'", function () {
    var r = runClassifier(makeEnv(), null);
    assert.strictEqual(r.data_quality, "partial_env_only");
});

test("soil only = 'partial_soil_only'", function () {
    var r = runClassifier(null, makeSoil());
    assert.strictEqual(r.data_quality, "partial_soil_only");
});

test("neither sensor = 'no_sensor_data'", function () {
    var r = runClassifier(null, null);
    assert.strictEqual(r.data_quality, "no_sensor_data");
    assert.strictEqual(r.bushfire_risk_state, "insufficient_data",
        "no data must not report 'normal' - operator cannot distinguish no-risk from no-data");
});

test("stale env data = 'stale_env'", function () {
    var staleTime = Date.now() - (31 * 60 * 1000); // 31 minutes ago
    var r = runClassifier(makeEnv({ received_at_ms: staleTime }), makeSoil());
    assert.strictEqual(r.data_quality, "stale_env");
});

test("stale soil data = 'stale_soil'", function () {
    var staleTime = Date.now() - (31 * 60 * 1000);
    var r = runClassifier(makeEnv(), makeSoil({ received_at_ms: staleTime }));
    assert.strictEqual(r.data_quality, "stale_soil");
});

test("both stale = 'stale_env_and_soil'", function () {
    var staleTime = Date.now() - (31 * 60 * 1000);
    var r = runClassifier(
        makeEnv({ received_at_ms: staleTime }),
        makeSoil({ received_at_ms: staleTime })
    );
    assert.strictEqual(r.data_quality, "stale_env_and_soil");
});

// -----------------------------------------------------------------
// System health
// -----------------------------------------------------------------

console.log("\n--- System health ---");

test("healthy batteries and signal = 'healthy'", function () {
    var r = runClassifier(makeEnv(), makeSoil());
    assert.strictEqual(r.system_health_state, "healthy");
    assert.strictEqual(r.system_health_score, 0);
});

test("low env battery triggers 'low' health", function () {
    var r = runClassifier(makeEnv({ env_battery_v: 3.30 }), makeSoil());
    assert.strictEqual(r.system_health_state, "low");
    assert.strictEqual(r.system_health_score, 1);
});

test("weak RSSI triggers 'low' health", function () {
    var r = runClassifier(makeEnv({ best_rssi_dbm: -115 }), makeSoil());
    assert.strictEqual(r.system_health_state, "low");
    assert.strictEqual(r.system_health_score, 1);
});

// -----------------------------------------------------------------
// Summary
// -----------------------------------------------------------------

console.log("\n--- Results ---");
console.log("Passed: " + passed + " | Failed: " + failed + "\n");

process.exit(failed > 0 ? 1 : 0);
