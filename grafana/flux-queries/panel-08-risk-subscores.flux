// Panel 8 - Per-Variable Risk Sub-Scores
// Overlays temperature, humidity, and soil risk curves on one chart.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "risk_status")
  |> filter(fn: (r) =>
       r._field == "risk_temp_score" or
       r._field == "risk_humidity_score" or
       r._field == "risk_soil_score")
  |> group(columns: ["_field"])
  |> aggregateWindow(every: 15m, fn: mean, createEmpty: false)
