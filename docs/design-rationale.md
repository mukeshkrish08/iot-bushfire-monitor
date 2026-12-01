# Design Rationale

This document records the significant engineering decisions behind the bushfire precursor monitoring system, the alternatives considered, and why each choice was made. It is written for a reviewer who wants to understand the trade-offs, not just the outcomes.

## Stakeholder and Requirements Context

The system was built for a university IoT course with the constraint of real hardware, real data, and a deployable end-to-end pipeline. The notional stakeholder is a rural land manager or council operations officer who needs continuous, local microclimate monitoring - not a district-level weather forecast.

Requirements that shaped the design:

- **Real-time ingestion** of live sensor telemetry (not batch or polled)
- **Actionable risk output** that a non-technical operator can interpret at 2 AM
- **Defence in depth** - no single-variable extreme should be hidden by benign averages
- **Explicit data quality** - "no data" must never look like "no risk"
- **Independently replaceable layers** - the system should outlive any individual vendor

## Sensor Selection

### RAK7204 (environment) and Dragino LSE01 (soil moisture)

**Why these sensors:** Both are Class-A LoRaWAN devices with multi-year battery life, pre-certified for the AU915 frequency plan, and available at under $100 AUD each. The RAK7204 provides temperature, humidity, barometric pressure, and battery voltage in a single unit. The Dragino LSE01 is a dedicated soil moisture probe designed for outdoor burial.

**What was excluded:** The RAK7204 also measures barometric pressure. The Dragino LSE01 also reports soil temperature and soil conductivity. All three were deliberately excluded from the InfluxDB schema because they do not contribute to the bushfire-precursor use case. Storing measured-but-unused fields wastes write capacity and adds noise to dashboards. If a future extension (e.g. frost monitoring) needs pressure, the field can be added to the filter node and schema without changing the sensor hardware.

**Alternative considered:** An all-in-one weather station (e.g. Davis Vantage Pro2) would add wind speed and rainfall. It was rejected because it uses proprietary radio protocols (not LoRaWAN), costs 10x more, and would have made the architecture a single-vendor dependency rather than a composable stack.

## Architecture Decisions

### Five-Layer Separation

The system follows the standard five-layer IoT architecture (perception, network, middleware, application, presentation) with protocol transitions as layer boundaries: LoRaWAN between perception and network, MQTT between network and application, HTTP/Flux between application and presentation.

**Why it matters:** Each layer can be replaced independently. Swapping LoRaWAN sensors for Sigfox or NB-IoT devices requires changes only in layers 1 and 2. Replacing InfluxDB with TimescaleDB affects only the application layer's write path and the presentation layer's queries. This is not theoretical - operational IoT systems routinely outlive individual vendor choices, and the architecture was designed to reflect that.

### MQTT on Port 8883

ChirpStack publishes decoded uplinks to an MQTT broker. The system subscribes to `application/{APP_UUID}/device/+/event/up` on port 8883 (the standard MQTT-over-TLS port).

**Why port 8883:** Port 8883 is the IANA-registered port for MQTT with TLS. The university's ChirpStack instance was configured on this port. Note: the Node-RED broker configuration is not included in this repository (it was configured through Node-RED's UI, not via exportable files), so the TLS setup cannot be independently verified from the archive alone. A production deployment should use verified TLS with certificate pinning.

### Flow Context for Sensor Decoupling

The two filter nodes (`filter-env-payload.js` and `filter-soil-payload.js`) store their latest output in Node-RED's flow context via `flow.set("latest_env")` and `flow.set("latest_soil")`. The classifier reads from flow context rather than receiving both payloads in a single message.

**Why this matters:** The environmental sensor reports every 20 minutes. The soil sensor reports every 10 minutes. Without decoupling, the classifier could only run when both sensors report simultaneously - which they never do. With flow context, the classifier runs on every new reading from either sensor, always using the freshest available data from both. The trade-off is that flow context is in-memory and lost on Node-RED restart, but this is acceptable for a monitoring system that recovers state within one sensor reporting cycle.

**Alternative considered:** A join node with a timeout. This was rejected because join nodes add complexity (what timeout? what happens on timeout with no match?) and still require choosing which sensor's arrival triggers the classifier. Flow context is simpler and more transparent.

## Classifier Design Decisions

### Linear Deviation Functions

The `riskAbove()` and `riskBelow()` functions use piecewise-linear interpolation between safe and extreme thresholds. Temperature risk is zero at 28C and below, rises linearly, and saturates at 1.0 at 40C.

**Why linear over polynomial or logistic:** A logistic curve might fit empirical fire-weather data better, but it is a black box to anyone who is not a data scientist. Linear scoring is fully transparent: "temperature is 34C, which is halfway between the safe ceiling (28C) and the extreme ceiling (40C), so the temperature risk is 0.50." This matters because the target user is an operations officer reading a dashboard during a shift, not a researcher running a model.

**Why these thresholds:** The 28C/40C, 40%/15%, and 30%/5% breakpoints are informed by fire-weather literature (Australian Bureau of Meteorology guidelines and CFA fire readiness material). They are prototype values, not calibrated against official Australian Fire Danger Rating System (AFDRS) data. This is acknowledged as a limitation - see `docs/limitations-and-roadmap.md`.

### Weight Selection (0.35 / 0.30 / 0.35)

Temperature and soil moisture carry equal weight (0.35 each) because both are primary fire-weather drivers. Humidity is slightly lower (0.30) because it correlates with temperature in most conditions - when temperature rises, relative humidity tends to fall, so the humidity signal partially duplicates the temperature signal.

**Why not equal weights:** Equal weights (0.33 each) would over-represent the correlated humidity signal. The 0.05 differential is a judgment call, not a statistically derived coefficient. In a production system, these weights would be calibrated against historical fire-event data.

### Independent Ground Dryness Warning

The Ground Dryness Warning fires independently of the composite score when soil moisture drops below 5% or the soil sub-score exceeds 0.90.

**Why this exists:** Any weighted average can mask individual extremes. A scenario with safe temperature (22C), safe humidity (50%), and critically dry soil (3%) produces a composite score of roughly 0.35 ("Elevated") - below the 0.50 alert threshold. But 3% soil moisture is a strong indicator of drying ground conditions that correlate with flammable surface fuels. The independent warning ensures this condition is never masked by benign co-variables.

**Why two trigger conditions:** The 5% absolute threshold catches the most obviously dangerous readings. The 0.90 sub-score threshold catches values just above 5% that are still operationally concerning (e.g. 6% soil moisture produces a sub-score of 0.96). The dual trigger provides redundancy within the redundancy.

### Data Quality: Seven States, Not a Boolean

The classifier assigns one of seven data quality states: `complete`, `partial_env_only`, `partial_soil_only`, `stale_env`, `stale_soil`, `stale_env_and_soil`, `no_sensor_data`.

**Why seven states instead of "good"/"bad":** An operator needs to know exactly what data is missing or stale to decide whether to trust the risk assessment. "Data quality: bad" is not actionable. "Data quality: stale_env (environmental sensor has not reported in 35 minutes)" tells the operator which sensor to investigate and how urgently.

**Why 30-minute staleness threshold:** The environmental sensor reports every 20 minutes and the soil sensor every 10 minutes. A 30-minute threshold gives each sensor at least one missed reporting cycle before data is marked stale, avoiding false staleness alerts from normal timing jitter.

**What "complete" means:** The `complete` state indicates that both sensor payloads are present in flow context and neither exceeds the 30-minute staleness threshold. It does not validate measurement accuracy -- if a sensor reports a physically implausible value (e.g. temperature of -50C), data quality still reads `complete` as long as the payload arrived recently. Measurement validation is out of scope for this prototype; it would require per-variable plausibility bounds and sensor cross-checking that belong in a production hardening phase (see `docs/limitations-and-roadmap.md`).

### Classifier Execution Model

The classifier is event-driven: it runs only when a new sensor message arrives via the MQTT ingress nodes. It is not triggered by a timer or cron schedule.

**Consequence for stale data:** If both sensors stop transmitting, the classifier stops running entirely. There is no independent mechanism to detect prolonged silence and generate an alert. The last-written `risk_status` record remains in InfluxDB with whatever scores were current at that time, and stale values continue contributing to those scores (flagged via the data quality state but not zeroed out). The Grafana alert rules evaluate every minute, but they evaluate the last-written record -- which grows staler without being updated.

**Why this is acceptable for a prototype:** Adding a watchdog timer (e.g. a Node-RED inject node firing every 5 minutes to force a classifier evaluation) would address this gap, but it was not implemented because the prototype operated in a supervised lab environment where sensor silence was immediately visible. This is acknowledged as a limitation. A production system should include a watchdog that generates an `insufficient_data` record when no new sensor data arrives within a configurable timeout.

**Trade-off with stale scoring:** When only one sensor goes stale, the classifier continues running (triggered by the other sensor's arrivals) and uses the last-known value from the stale sensor. This means a stale temperature reading of 38C continues contributing its full risk score even after 45 minutes. The design accepts this trade-off: for bushfire monitoring, an over-estimated risk (stale hot reading when it has cooled) is safer than dropping the sensor's contribution to zero, which would under-estimate risk. The data quality flag (`stale_env` or `stale_soil`) signals the operator that the reading may be outdated.

### System Health: Two States, Not Three

System health evaluates battery voltage and RSSI signal strength for both sensors. It outputs only two states: "healthy" (score 0) or "low" (score 1).

**Why no "critical" state:** The battery and RSSI thresholds (3.40V/3.35V for battery, -110 dBm for RSSI) are single-tier. Below threshold means the operator should investigate. A three-tier model (healthy/low/critical) would require a second threshold that is not well-established for these specific sensor models. Adding a critical tier without empirical justification would be false precision.

**Why no SNR evaluation:** SNR (signal-to-noise ratio) is used for gateway selection (best-SNR gateway) but not for system health classification. SNR varies significantly with environmental conditions (rain, foliage, multipath) and a single threshold would produce frequent false alerts. RSSI is a more stable indicator of link quality for health monitoring.

**What system health does not measure:** `system_health_state` evaluates the available battery and RSSI measurements from the most recent sensor payloads. It does not measure overall pipeline availability. This means `system_health_state` can be "healthy" while `bushfire_risk_state` is "insufficient_data" -- the former says "the last readings we received had good battery and signal," while the latter says "we have no current sensor data to classify." Data quality (`data_quality`) identifies missing or stale sensor readings. Pipeline availability and watchdog monitoring are not independently implemented in this prototype.

## Storage Decisions

### Three Measurements, Not One

The InfluxDB schema uses three measurements: `environment_readings`, `soil_readings`, and `risk_status`.

**Why not a single wide measurement:** Environmental and soil data arrive at different cadences (20 min vs 10 min). Storing them in a single measurement would null-pad half the fields on every write. Risk status is a derived value with its own tag set (risk state, top contributor, data quality). Mixing it with raw sensor data would force every raw-data query to filter out classifier fields.

**Why not more granular:** Splitting further (e.g. separate measurements for temperature and humidity) would add query complexity without meaningful benefit. The three-measurement split aligns with how the data is produced (two sensor types plus one classifier) and how it is queried (each Grafana panel typically targets a single measurement).

### Unit Suffixes in Field Names

Fields are named `temperature_c`, `humidity_pct`, `env_battery_v`, `soil_moisture_pct` - with unit suffixes embedded in the field name.

**Why:** This follows InfluxData's schema design best practices. It eliminates ambiguity on dashboards ("is that Celsius or Fahrenheit?") and in alert rules, without requiring a separate metadata layer.

## Pipeline Decisions

### Best-SNR Gateway Selection

When multiple gateways receive the same uplink, the filter node selects the gateway with the highest SNR for reporting.

**Why SNR over RSSI:** SNR accounts for the noise floor, not just signal power. In a multi-gateway environment with varying interference levels, two gateways might report similar RSSI but very different SNR. The higher-SNR reception is more reliable.

### Frame-Counter Delta Tracking

The filter node tracks the LoRaWAN frame counter (`fCnt`) between consecutive messages and reports the delta.

**Why this matters:** A delta of 1 means every frame was received. A delta > 1 means (delta - 1) frames were lost between the sensor and the network server. This provides packet-loss detection without requiring access to network-level diagnostic tools, which are often unavailable in shared LoRaWAN infrastructure.

### parseNum() for Payload Normalisation

The `parseNum()` helper strips non-numeric characters and unit suffixes from sensor values, handling both bare numbers (RAK7204) and strings with units like "4.29 %" (Dragino LSE01).

**Why a custom parser:** The two sensors use different payload formats. The RAK7204 sends numbers directly. The Dragino LSE01 sends strings with unit suffixes. A generic ingestion pipeline that assumes numeric types would fail silently on the string values, producing null readings that look like sensor failures. The parser normalises both formats into plain floats and returns null explicitly when parsing fails.
