/**
 * filter-soil.test.js
 *
 * Tests for the soil moisture sensor payload filter.
 * The Dragino LSE01 is notable for encoding values as strings with
 * unit suffixes (e.g. "4.29 %", "3.338 V").  These tests verify
 * the parseNum function handles this heterogeneous format correctly.
 */

"use strict";

var fs   = require("fs");
var path = require("path");
var assert = require("assert");

var filterPath = path.join(__dirname, "..", "nodered-functions", "filter-soil-payload.js");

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
            applicationName: "SOIL_APP",
            deviceName: "SOIL_SENSOR_01",
            devEui: "0000000000000002"
        },
        object: {
            water_SOIL: "4.29 %",
            Bat: "3.338 V",
            TempC_DS18B20: "0.00 C",
            conduct_SOIL: "2 uS/cm",
            temp_SOIL: "20.02 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        rxInfo: [
            { gatewayId: "gw_primary", rssi: -108, snr: 3.5 }
        ],
        fCnt: 200
    };

    if (overrides) {
        if (overrides.object) defaults.object = Object.assign({}, defaults.object, overrides.object);
        if (overrides.rxInfo) defaults.rxInfo = overrides.rxInfo;
        if (overrides.fCnt !== undefined) defaults.fCnt = overrides.fCnt;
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
// String-with-units parsing (the core engineering challenge)
// -----------------------------------------------------------------

console.log("\n--- String-with-units parsing (Dragino LSE01 format) ---");

test("parses '4.29 %' to 4.29", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.soil_moisture_pct, 4.29);
});

test("parses '3.338 V' to 3.338", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.soil_battery_v, 3.338);
});

test("parses '35.00 %' to 35", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: "35.00 %", Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, 35);
});

test("parses '0.00 %' to 0", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: "0.00 %", Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, 0);
});

test("handles plain numeric values (not just strings)", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: 15.5, Bat: 3.4 } }));
    assert.strictEqual(r.soil_moisture_pct, 15.5);
    assert.strictEqual(r.soil_battery_v, 3.4);
});

// -----------------------------------------------------------------
// Null and missing value handling
// -----------------------------------------------------------------

console.log("\n--- Null and missing value handling ---");

test("null water_SOIL produces null soil_moisture_pct", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: null, Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, null);
});

test("missing water_SOIL produces null soil_moisture_pct", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: undefined, Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, null);
});

test("empty string produces null", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: "", Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, null);
});

test("non-numeric string produces null", function () {
    var r = runFilter(makeUplink({ object: { water_SOIL: "error", Bat: "3.40 V" } }));
    assert.strictEqual(r.soil_moisture_pct, null);
});

// -----------------------------------------------------------------
// Flow context storage
// -----------------------------------------------------------------

console.log("\n--- Flow context storage ---");

test("stores filtered payload in flow context as latest_soil", function () {
    var flow = createFlow();
    runFilter(makeUplink(), flow);
    var stored = flow._store.latest_soil;
    assert.ok(stored, "latest_soil should be stored");
    assert.strictEqual(stored.soil_moisture_pct, 4.29);
    assert.strictEqual(stored.sensor_type, "soil");
});

// -----------------------------------------------------------------
// Gateway selection (same logic as env filter)
// -----------------------------------------------------------------

console.log("\n--- Gateway selection ---");

test("selects best gateway by SNR", function () {
    var r = runFilter(makeUplink({
        rxInfo: [
            { gatewayId: "gw_1", rssi: -108, snr: 1.0 },
            { gatewayId: "gw_2", rssi: -72, snr: 8.0 }
        ]
    }));
    assert.strictEqual(r.best_snr_db, 8.0);
    assert.strictEqual(r.best_rssi_dbm, -72);
    assert.strictEqual(r.gateway_count, 2);
});

// -----------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------

console.log("\n--- Output metadata ---");

test("sensor_type is 'soil'", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.sensor_type, "soil");
});

test("sensor_flag passes through", function () {
    var r = runFilter(makeUplink());
    assert.strictEqual(r.sensor_flag, 1);
});

// -----------------------------------------------------------------
// Summary
// -----------------------------------------------------------------

console.log("\n--- Results ---");
console.log("Passed: " + passed + " | Failed: " + failed + "\n");

process.exit(failed > 0 ? 1 : 0);
