// Panel 10 - LoRaWAN Signal Quality
// RSSI and SNR trends for both sensor types, 30-minute aggregation.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) =>
       r._measurement == "environment_readings" or
       r._measurement == "soil_readings")
  |> filter(fn: (r) =>
       r._field == "best_rssi_dbm" or
       r._field == "best_snr_db")
  |> group(columns: ["_measurement", "_field"])
  |> aggregateWindow(every: 30m, fn: mean, createEmpty: false)
