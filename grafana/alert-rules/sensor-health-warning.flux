// Alert 3 - Sensor or Pipeline Health Warning
//
// Fires when either system_health_score or data_quality_score is
// non-zero, indicating low battery, weak signal, missing, or stale
// data.  Uses two-step grouping: first last() per field, then max()
// across fields so a single degraded indicator triggers the alert.
// Evaluation: every 1 min.
// Threshold: health_alert_value IS ABOVE 0.

from(bucket: "bushfire_risk_iot")
  |> range(start: -30m)
  |> filter(fn: (r) => r["_measurement"] == "risk_status")
  |> filter(fn: (r) =>
       r["_field"] == "system_health_score" or
       r["_field"] == "data_quality_score")
  |> group(columns: ["_field"])
  |> last()
  |> group()
  |> max(column: "_value")
  |> map(fn: (r) => ({
       _time: r._time,
       health_alert_value: r._value
     }))
  |> keep(columns: ["_time", "health_alert_value"])
