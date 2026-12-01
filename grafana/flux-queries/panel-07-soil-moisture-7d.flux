// Panel 7 - Soil Moisture (7 days)
// Hourly aggregation over seven days for trend analysis.

from(bucket: "bushfire_risk_iot")
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "soil_readings")
  |> filter(fn: (r) => r._field == "soil_moisture_pct")
  |> filter(fn: (r) => r.device_name == "SOIL_SENSOR_01")
  |> aggregateWindow(every: 1h, fn: mean, createEmpty: false)
