/**
 * filter-soil-payload.js
 *
 * Node-RED function node that receives raw LoRaWAN uplinks from a
 * soil moisture sensor (Dragino LSE01) and produces a normalised,
 * canonical payload.
 *
 * The Dragino LSE01 encodes values as strings with unit suffixes
 * (e.g. "4.29 %", "3.338 V", "0.00 C").  The parseNum helper
 * strips those suffixes before converting to a float.
 */

var sensorData = msg.payload || {};
var deviceInfo = sensorData.deviceInfo || {};
var raw        = sensorData.object     || {};
var rxInfo     = Array.isArray(sensorData.rxInfo) ? sensorData.rxInfo : [];

function parseNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return isNaN(v) ? null : v;
    var cleaned = String(v).replace(/[^\d.\-]/g, "");
    if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
    var n = Number(cleaned);
    return isNaN(n) ? null : n;
}

var bestRx = rxInfo.reduce(function (best, cur) {
    if (!best) return cur;
    return (Number(cur.snr) > Number(best.snr)) ? cur : best;
}, null);

var currentFCnt  = (sensorData.fCnt !== undefined) ? Number(sensorData.fCnt) : null;
var previousFCnt = flow.get("soil_last_fcnt");
var fcntDelta    = null;

if (currentFCnt !== null && previousFCnt !== null && previousFCnt !== undefined) {
    fcntDelta = currentFCnt - previousFCnt;
    if (fcntDelta < 0) fcntDelta = null;
}
if (currentFCnt !== null) flow.set("soil_last_fcnt", currentFCnt);

msg.payload = {
    application_name:   deviceInfo.applicationName,
    device_name:        deviceInfo.deviceName,
    dev_eui:            deviceInfo.devEui,
    soil_moisture_pct:  parseNum(raw.water_SOIL),
    soil_battery_v:     parseNum(raw.Bat),
    sensor_flag:        raw.Sensor_flag,
    frame_count_delta:  fcntDelta,
    gateway_count:      rxInfo.length,
    best_rssi_dbm:      bestRx ? Number(bestRx.rssi) : null,
    best_snr_db:        bestRx ? Number(bestRx.snr)  : null,
    received_at_ms:     Date.now(),
    zone_id:            "zone_01",
    sensor_type:        "soil"
};

flow.set("latest_soil", msg.payload);
return msg;
