#!/usr/bin/env node

/**
 * simulator.js
 *
 * Runs synthetic sensor payloads through the Node-RED filter and
 * classifier functions without requiring physical hardware or a
 * running Node-RED instance.
 *
 * Usage:
 *   node simulator.js                  # run all scenarios
 *   node simulator.js drying_soil      # run a single scenario
 *   node simulator.js --list           # list available scenarios
 *
 * The simulator mocks the Node-RED runtime (flow context, msg object)
 * so that the original function-node code runs unmodified.
 */

"use strict";

var fs   = require("fs");
var path = require("path");
var scenarios = require("./scenarios");

// -----------------------------------------------------------------
// Mock Node-RED runtime
// -----------------------------------------------------------------

/**
 * Creates a mock flow context that mimics Node-RED's flow.get/flow.set.
 */
function createFlowContext() {
    var store = {};
    return {
        get: function (key) { return store[key] !== undefined ? store[key] : null; },
        set: function (key, val) { store[key] = val; },
        _store: store
    };
}

/**
 * Builds a ChirpStack-format uplink payload from scenario sensor data.
 * This matches the structure that the MQTT-in nodes receive.
 */
function buildUplink(sensorValues, sensorType) {
    if (sensorValues === null) return null;

    var isEnv = sensorType === "environment";
    return {
        deviceInfo: {
            applicationName: isEnv ? "ENV_APP" : "SOIL_APP",
            deviceName:      isEnv ? "ENV_SENSOR_SIM" : "SOIL_SENSOR_SIM",
            devEui:          "0000000000000000"
        },
        object: sensorValues,
        rxInfo: [
            { gatewayId: "sim_gateway_01", rssi: -72, snr: 9.5 },
            { gatewayId: "sim_gateway_02", rssi: -108, snr: 1.2 }
        ],
        fCnt: isEnv ? 1001 : 2001
    };
}

/**
 * Loads a Node-RED function file and executes it with a mocked
 * runtime context.  Returns the resulting msg.payload.
 */
function runFunctionNode(filePath, msg, flow) {
    var src = fs.readFileSync(filePath, "utf8");

    // Strip the JSDoc header comments for cleaner eval
    // The function files use flow.get, flow.set, msg, and return msg
    var fn = new Function("msg", "flow", "Date",
        // Inject the source and return the msg
        src + "\n; return msg;"
    );

    return fn(msg, flow, Date);
}

// -----------------------------------------------------------------
// Run scenarios
// -----------------------------------------------------------------

var functionsDir = path.join(__dirname, "..", "nodered-functions");
var envFilterPath  = path.join(functionsDir, "filter-env-payload.js");
var soilFilterPath = path.join(functionsDir, "filter-soil-payload.js");
var classifierPath = path.join(functionsDir, "classify-bushfire-condition.js");

function runScenario(name, scenario) {
    var flow = createFlowContext();

    // Step 1: Run environmental filter (if env data exists)
    if (scenario.env !== null) {
        var envUplink = buildUplink(scenario.env, "environment");
        var envMsg = { payload: envUplink };
        runFunctionNode(envFilterPath, envMsg, flow);
    }

    // Step 2: Run soil filter (if soil data exists)
    if (scenario.soil !== null) {
        var soilUplink = buildUplink(scenario.soil, "soil");
        var soilMsg = { payload: soilUplink };
        runFunctionNode(soilFilterPath, soilMsg, flow);
    }

    // Step 3: Run classifier
    var classMsg = { payload: {} };
    var result = runFunctionNode(classifierPath, classMsg, flow);

    return result.payload;
}

function formatResult(result) {
    var lines = [];
    lines.push("    score:              " + result.bushfire_condition_score);
    lines.push("    state:              " + result.bushfire_risk_state);
    lines.push("    temp sub-score:     " + result.risk_temp_score);
    lines.push("    humidity sub-score: " + result.risk_humidity_score);
    lines.push("    soil sub-score:     " + result.risk_soil_score);
    lines.push("    top contributor:    " + result.top_risk_contributor);
    lines.push("    GDW:               " + result.ground_dryness_warning +
               (result.ground_dryness_warning ? " (" + result.ground_dryness_reason + ")" : ""));
    lines.push("    data quality:       " + result.data_quality);
    lines.push("    system health:      " + result.system_health_state);
    return lines.join("\n");
}

function checkExpected(result, expected) {
    var failures = [];
    for (var key in expected) {
        if (expected.hasOwnProperty(key)) {
            if (result[key] !== expected[key]) {
                failures.push("    MISMATCH: " + key +
                    " expected=" + expected[key] +
                    " got=" + result[key]);
            }
        }
    }
    return failures;
}

// -----------------------------------------------------------------
// CLI
// -----------------------------------------------------------------

var args = process.argv.slice(2);

if (args[0] === "--list") {
    console.log("\nAvailable scenarios:\n");
    Object.keys(scenarios).forEach(function (name) {
        console.log("  " + name);
        console.log("    " + scenarios[name].description + "\n");
    });
    process.exit(0);
}

var scenarioNames = args.length > 0
    ? args.filter(function (a) { return a !== "--list"; })
    : Object.keys(scenarios);

var unknownNames = scenarioNames.filter(function (n) { return !scenarios[n]; });
if (unknownNames.length > 0) {
    console.error("Unknown scenario(s): " + unknownNames.join(", "));
    console.error("Run with --list to see available scenarios.");
    process.exit(1);
}

console.log("\n=== Bushfire Risk Simulator ===\n");

var totalPassed = 0;
var totalFailed = 0;

scenarioNames.forEach(function (name) {
    var scenario = scenarios[name];
    console.log("[" + name + "] " + scenario.description);

    try {
        var result = runScenario(name, scenario);
        console.log(formatResult(result));

        var failures = checkExpected(result, scenario.expected);
        if (failures.length === 0) {
            console.log("    result:             PASS\n");
            totalPassed++;
        } else {
            console.log(failures.join("\n"));
            console.log("    result:             FAIL\n");
            totalFailed++;
        }
    } catch (err) {
        console.log("    ERROR: " + err.message + "\n");
        totalFailed++;
    }
});

console.log("---");
console.log("Total: " + (totalPassed + totalFailed) +
    " | Passed: " + totalPassed +
    " | Failed: " + totalFailed + "\n");

process.exit(totalFailed > 0 ? 1 : 0);
