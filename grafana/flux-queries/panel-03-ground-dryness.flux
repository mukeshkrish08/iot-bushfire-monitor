// Panel 3 - Ground Dryness Warning
// Binary indicator: 0 = no warning, 1 = warning active.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "risk_status")
  |> filter(fn: (r) => r._field == "ground_dryness_warning_value")
  |> group()
  |> last()
