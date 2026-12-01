/**
 * filter-env-payload.js
 *
 * Node-RED function node that receives raw LoRaWAN uplinks from an
 * environmental sensor (RAK7204) and produces a normalised, canonical
 * payload with snake_case field names and unit suffixes.
 *
 * Responsibilities:
 *   - Parse heterogeneous numeric formats (bare numbers, strings with
 *     unit suffixes such as "3.55 V") into plain floats.
 *   - Select the best-quality gateway reception using highest SNR.
 *   - Track frame-counter deltas to detect missed uplinks.
 *   - Store the latest reading in flow context for the classifier.
 */

var sensorData = msg.payload || {};
var deviceInfo = sensorData.deviceInfo || {};
var raw        = sensorData.object     || {};
var rxInfo     = Array.isArray(sensorData.rxInfo) ? sensorData.rxInfo : [];

/**
 * Strip non-numeric characters (unit suffixes, whitespace) and return
 * a clean float, or null when the value is missing or unparseable.
 */
function parseNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return isNaN(v) ? null : v;
    var cleaned = String(v).replace(/[^\d.\-]/g, "");
    if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
    var n = Number(cleaned);
    return isNaN(n) ? null : n;
}

// Select the gateway with the strongest signal-to-noise ratio.
var bestRx = rxInfo.reduce(function (best, cur) {
    if (!best) return cur;
    return (Number(cur.snr) > Number(best.snr)) ? cur : best;
}, null);

// Frame-counter delta: detects missed uplinks between consecutive
// messages.  A delta > 1 means (delta - 1) frames were lost.
var currentFCnt  = (sensorData.fCnt !== undefined) ? Number(sensorData.fCnt) : null;
var previousFCnt = flow.get("env_last_fcnt");
var fcntDelta    = null;

if (currentFCnt !== null && previousFCnt !== null && previousFCnt !== undefined) {
    fcntDelta = currentFCnt - previousFCnt;
    if (fcntDelta < 0) fcntDelta = null; // counter rollover or first uplink
}
if (currentFCnt !== null) flow.set("env_last_fcnt", currentFCnt);

msg.payload = {
    application_name:  deviceInfo.applicationName,
    device_name:       deviceInfo.deviceName,
    dev_eui:           deviceInfo.devEui,
    temperature_c:     parseNum(raw.temperature_7),
    humidity_pct:      parseNum(raw.humidity_6),
    env_battery_v:     parseNum(raw.voltage_1),
    frame_count_delta: fcntDelta,
    gateway_count:     rxInfo.length,
    best_rssi_dbm:     bestRx ? Number(bestRx.rssi) : null,
    best_snr_db:       bestRx ? Number(bestRx.snr)  : null,
    received_at_ms:    Date.now(),
    zone_id:           "zone_01",
    sensor_type:       "environment"
};

flow.set("latest_env", msg.payload);
return msg;
