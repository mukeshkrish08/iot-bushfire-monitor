// Panel 5 - Air Temperature (24h)
// 15-minute mean aggregation for a clean time-series line.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "environment_readings")
  |> filter(fn: (r) => r._field == "temperature_c")
  |> filter(fn: (r) => r.device_name == "ENV_SENSOR_01")
  |> aggregateWindow(every: 15m, fn: mean, createEmpty: false)
