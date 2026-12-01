// Panel 1 - Bushfire Risk State
// Returns the latest risk state label and composite score.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "risk_status")
  |> filter(fn: (r) => r._field == "bushfire_condition_score")
  |> last()
  |> keep(columns: ["_time", "_value", "bushfire_risk_state"])
