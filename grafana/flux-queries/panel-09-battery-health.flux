// Panel 9 - Sensor Battery Health
// Latest battery voltage for both environment and soil sensors.

from(bucket: "bushfire_risk_iot")
  |> range(start: -24h)
  |> filter(fn: (r) =>
       r._measurement == "environment_readings" or
       r._measurement == "soil_readings")
  |> filter(fn: (r) =>
       r._field == "env_battery_v" or
       r._field == "soil_battery_v")
  |> group(columns: ["_field"])
  |> last()
