/**
 * filter-env.test.js
 *
 * Tests for the environmental sensor payload filter.
 * Covers parseNum, gateway selection, frame-counter tracking,
 * and handling of missing or malformed fields.
 */

"use strict";

var fs   = require("fs");
var path = require("path");
var assert = require("assert");

var filterPath = path.join(__dirname, "..", "nodered-functions", "filter-env-payload.js");

// -----------------------------------------------------------------
// Test helpers
// -----------------------------------------------------------------

function createFlow() {
    var store = {};
    return {
        get: function (key) { return store[key] !== undefined ? store[key] : null; },
        set: function (key, val) { store[key] = val; },
        _store: store
    };
}

function makeUplink(overrides) {
    var defaults = {
        deviceInfo: {
            applicationName: "ENV_APP",
            deviceName: "ENV_SENSOR_01",
            devEui: "0000000000000001"
        },
        object: {
            temperature_7: 21.8,
            humidity_6: 43,
            voltage_1: 3.55,
            analog_in_9: 29.03,
            barometer_8: 1016.7
        },
        rxInfo: [
            { gatewayId: "gw_primary", rssi: -72, snr: 9.5 },
            { gatewayId: "gw_secondary", rssi: -108, snr: 1.2 }
        ],
        fCnt: 100
    };

    if (overrides) {
        if (overrides.object) defaults.object = Object.assign({}, defaults.object, overrides.object);
        if (overrides.rxInfo) defaults.rxInfo = overrides.rxInfo;
        if (overrides.fCnt !== undefined) defaults.fCnt = overrides.fCnt;
        if (overrides.deviceInfo) defaults.deviceInfo = Object.assign({}, defaults.deviceInfo, overrides.deviceInfo);
    }
    return defaults;
}

function runFilter(uplink, flow) {
    var msg = { payload: uplink };
    var src = fs.readFileSync(filterPath, "utf8");
    var fn = new Function("msg", "flow", "Date", src + "\n; return msg;");
    return fn(msg, flow || createFlow(), Date).payload;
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
// parseNum tests (exercised through the filter output)
// -----------------------------------------------------------------

console.log("\n--- parseNum via filter output ---");

test("numeric values pass through unchanged", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.temperature_c, 21.8);
    assert.strictEqual(r.humidity_pct, 43);
    assert.strictEqual(r.env_battery_v, 3.55);
});

test("null values produce null output", function () {
    var r = runFilter(makeUplink({ object: { temperature_7: null, humidity_6: 43, voltage_1: 3.55 } }));
    assert.strictEqual(r.temperature_c, null);
});

test("undefined values produce null output", function () {
    // Must explicitly set to undefined since Object.assign merges with defaults
    var r = runFilter(makeUplink({ object: { temperature_7: undefined, humidity_6: 43, voltage_1: 3.55 } }));
    assert.strictEqual(r.temperature_c, null);
});

// -----------------------------------------------------------------
// Gateway selection
// -----------------------------------------------------------------

console.log("\n--- Best gateway selection (highest SNR) ---");

test("selects gateway with highest SNR", function () {
    var r = runFilter(makeUplink({
        rxInfo: [
            { gatewayId: "gw_weak", rssi: -72, snr: 1.0 },
            { gatewayId: "gw_strong", rssi: -108, snr: 9.5 }
        ]
    }));
    assert.strictEqual(r.best_snr_db, 9.5);
    assert.strictEqual(r.best_rssi_dbm, -108);
});

test("single gateway returns that gateway", function () {
    var r = runFilter(makeUplink({
        rxInfo: [{ gatewayId: "gw_only", rssi: -95, snr: 5.0 }]
    }));
    assert.strictEqual(r.gateway_count, 1);
    assert.strictEqual(r.best_snr_db, 5.0);
});

test("empty rxInfo produces null signal values", function () {
    var r = runFilter(makeUplink({ rxInfo: [] }));
    assert.strictEqual(r.gateway_count, 0);
    assert.strictEqual(r.best_rssi_dbm, null);
    assert.strictEqual(r.best_snr_db, null);
});

test("dual-gateway reception reports correct count", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.gateway_count, 2);
});

// -----------------------------------------------------------------
// Frame-counter delta
// -----------------------------------------------------------------

console.log("\n--- Frame-counter delta tracking ---");

test("first message has null delta (no previous)", function () {
    var r = runFilter(makeUplink({ fCnt: 100 }));
    assert.strictEqual(r.frame_count_delta, null);
});

test("consecutive messages produce delta 1", function () {
    var flow = createFlow();
    runFilter(makeUplink({ fCnt: 100 }), flow);
    var r = runFilter(makeUplink({ fCnt: 101 }), flow);
    assert.strictEqual(r.frame_count_delta, 1);
});

test("missed frame produces delta > 1", function () {
    var flow = createFlow();
    runFilter(makeUplink({ fCnt: 100 }), flow);
    var r = runFilter(makeUplink({ fCnt: 105 }), flow);
    assert.strictEqual(r.frame_count_delta, 5);
});

test("counter rollover produces null delta", function () {
    var flow = createFlow();
    runFilter(makeUplink({ fCnt: 65535 }), flow);
    var r = runFilter(makeUplink({ fCnt: 0 }), flow);
    assert.strictEqual(r.frame_count_delta, null);
});

// -----------------------------------------------------------------
// Flow context storage
// -----------------------------------------------------------------

console.log("\n--- Flow context storage ---");

test("stores filtered payload in flow context", function () {
    var flow = createFlow();
    runFilter(makeUplink(), flow);
    var stored = flow._store.latest_env;
    assert.ok(stored, "latest_env should be stored");
    assert.strictEqual(stored.temperature_c, 21.8);
    assert.strictEqual(stored.sensor_type, "environment");
});

// -----------------------------------------------------------------
// Metadata fields
// -----------------------------------------------------------------

console.log("\n--- Output metadata ---");

test("zone_id defaults to zone_01", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.zone_id, "zone_01");
});

test("sensor_type is 'environment'", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.sensor_type, "environment");
});

test("received_at_ms is a recent timestamp", function () {
    var before = Date.now();
    var r = runFilter(makeUplink());
    assert.ok(r.received_at_ms >= before);
    assert.ok(r.received_at_ms <= Date.now());
});

// -----------------------------------------------------------------
// Summary
// -----------------------------------------------------------------

console.log("\n--- Results ---");
console.log("Passed: " + passed + " | Failed: " + failed + "\n");

process.exit(failed > 0 ? 1 : 0);
