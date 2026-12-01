// Alert 1 - Ground Dryness Warning
//
// Fires when soil moisture drops below 5% or when the soil risk
// sub-score exceeds 0.90.  Evaluation: every 1 min, pending 5 min.
// Threshold: ground_dryness_warning_value IS ABOVE 0.

from(bucket: "bushfire_risk_iot")
  |> range(start: -30m)
  |> filter(fn: (r) => r["_measurement"] == "risk_status")
  |> filter(fn: (r) => r["_field"] == "ground_dryness_warning_value")
  |> group()
  |> last()
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "ground_dryness_warning_value"])
