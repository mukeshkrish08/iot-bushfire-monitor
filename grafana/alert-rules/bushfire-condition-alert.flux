// Alert 2 - Combined Bushfire Condition Alert
//
// Fires when the weighted composite Bushfire Condition Score
// crosses the high-risk threshold of 0.50.
// Evaluation: every 1 min.
// Threshold: bushfire_condition_score IS ABOVE 0.50.

from(bucket: "bushfire_risk_iot")
  |> range(start: -30m)
  |> filter(fn: (r) => r["_measurement"] == "risk_status")
  |> filter(fn: (r) => r["_field"] == "bushfire_condition_score")
  |> group()
  |> last()
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "bushfire_condition_score"])
