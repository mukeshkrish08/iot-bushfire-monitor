// Panel 2 - Bushfire Condition Score Gauge
// Drives a 0.0-1.0 gauge with four colour bands:
//   normal (< 0.25), elevated (< 0.50), high (< 0.75), critical (>= 0.75)

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "risk_status")
  |> filter(fn: (r) => r._field == "bushfire_condition_score")
  |> group()
  |> last()
