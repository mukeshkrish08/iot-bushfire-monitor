# Bushfire Early-Warning IoT Monitor

A real-time microclimate and ground-dryness monitoring system built on LoRaWAN sensors, designed to detect precursor conditions for bushfires. The system ingests live sensor telemetry, classifies risk through a weighted scoring algorithm, and surfaces operational dashboards with threshold-based email alerts.

**This is not a fire detector.** It monitors the environmental conditions that precede bushfires - high air temperature, low humidity, and critically dry soil - giving land managers and operations officers early warning to act before conditions escalate.

Built as part of a university IoT course, then extended with a sensor simulator, automated tests, and production-style documentation.

## Tech Stack

| Layer          | Technology                                   |
|----------------|----------------------------------------------|
| Sensors        | RAK7204 (environment), Dragino LSE01 (soil)  |
| Network        | LoRaWAN Class-A, AU915, dual-gateway         |
| Middleware     | ChirpStack + MQTT (port 8883)                |
| Processing     | Node-RED v4.1.8                              |
| Storage        | InfluxDB Cloud Serverless (Flux)             |
| Visualization  | Grafana Cloud (12 panels, 3 alert rules)     |
| Alerting       | Grafana managed contact point (email)        |

## Architecture

The system follows a standard five-layer IoT architecture adapted for environmental monitoring. Each layer has a single responsibility, and the boundaries between them are defined by protocol transitions (LoRaWAN to MQTT to HTTP).

<p align="center">
  <img src="docs/diagrams/architecture.png" alt="Five-Layer IoT Architecture" width="520">
</p>

**Why this architecture matters:** The layers are independently replaceable. Swapping the LoRaWAN sensors for Sigfox or NB-IoT devices requires changes only in the Perception and Network layers. Replacing InfluxDB with TimescaleDB affects only the Application layer's write path and the Presentation layer's queries. This is deliberate - operational IoT systems outlive individual vendor choices.

## Data Flow

The functional Node-RED pipeline comprises 11 nodes: two MQTT ingress nodes, two payload filters, three data-preparation functions, one classifier, and three InfluxDB write nodes. The flow also includes three debug nodes for development inspection.

![Node-RED implementation flow](screenshots/nodered-flow.jpg)

**A design decision worth highlighting:** the filter nodes store their latest output in Node-RED's flow context (`flow.set("latest_env")`). The classifier reads from flow context rather than receiving both payloads in a single message. This decouples the two sensor cadences - the environmental sensor reports every 20 minutes, the soil sensor every 10 minutes - and allows the classifier to run on every new reading from either sensor, always using the freshest available data from both.

## Classifier Design

The classifier is the core intellectual contribution. It translates raw sensor values into an actionable risk assessment through three stages: per-variable deviation scoring, weighted aggregation, and an independent ground-dryness safety check.

![Classifier Decision Logic](docs/diagrams/classifier-logic.png)

### Deviation Functions

Two piecewise-linear functions map sensor values to a 0.0-1.0 risk sub-score:

- **`riskAbove(value, safeMax, extremeMax)`** - Risk increases as the value rises above a safe ceiling. Used for temperature (safe: 28C, extreme: 40C).
- **`riskBelow(value, safeMin, extremeMin)`** - Risk increases as the value falls below a safe floor. Used for humidity (safe: 40%, extreme: 15%) and soil moisture (safe: 30%, extreme: 5%).

The linear form is intentional. A logistic or polynomial curve might fit empirical data better, but it would be harder to explain to a non-technical stakeholder reading a dashboard at 2 AM. These thresholds are prototype values informed by fire-weather literature, not calibrated against official fire-danger rating data.

### Weighted Aggregation

The three sub-scores are combined with weights: temperature (0.35), humidity (0.30), soil moisture (0.35). Temperature and soil carry equal weight because both are primary fire-weather drivers. Humidity is weighted slightly lower as a design judgment -- relative humidity tends to track inversely with temperature, so equal weighting would partially double-count the temperature signal. These weights are not statistically derived and would need calibration against historical fire-event data for operational use. The composite score maps to four bands:

| Score Range   | State      |
|---------------|------------|
| 0.00 - 0.24   | Normal     |
| 0.25 - 0.49   | Elevated   |
| 0.50 - 0.74   | High       |
| 0.75 - 1.00   | Critical   |

### Defence in Depth: Ground Dryness Warning

The classifier raises a **Ground Dryness Warning** independently of the composite score when either:
- Soil moisture drops below 5%, **or**
- The soil sub-score exceeds 0.90

This is deliberate redundancy. Consider: temperature is 22C (safe), humidity is 50% (safe), soil moisture is 3% (extreme). The weighted score comes out to roughly 0.35 - "elevated" - because two of three variables are benign. But critically dry soil is dangerous regardless of the headline score. The independent warning path ensures this condition is never masked.

### Data Quality Model

A seven-state model classifies the data completeness of each classifier run. These are independent classification outcomes, not sequential stages:

| State | Meaning |
|-------|---------|
| `complete` | Both sensors reporting fresh data |
| `partial_env_only` | Only environmental sensor available |
| `partial_soil_only` | Only soil sensor available |
| `stale_env` | Environmental data older than 30 minutes |
| `stale_soil` | Soil data older than 30 minutes |
| `stale_env_and_soil` | Both sensors stale |
| `no_sensor_data` | Neither sensor has reported |

When both sensors are absent, the classifier returns state `insufficient_data` rather than `normal` -- operators must never confuse "no risk detected" with "no data available to assess".

## Data Model

The InfluxDB schema is deliberately minimal. Only fields that drive the classifier or inform operational decisions are persisted. Barometric pressure, soil temperature, and soil conductivity were measured but excluded from storage because they do not contribute to the bushfire-precursor use case.

Field naming follows InfluxData's schema design best practices: lowercase `snake_case` with unit suffixes (`temperature_c`, `humidity_pct`, `env_battery_v`). Embedding units in the field name eliminates ambiguity on dashboards and in alert rules.

<p align="center">
  <img src="docs/diagrams/data-model.png" alt="InfluxDB Measurement Schema" width="600">
</p>

#### `environment_readings`

| Column | Type | Role | Purpose |
|--------|------|------|---------|
| `_time` | timestamp | PK | Write time |
| `temperature_c` | double | field | Primary risk input |
| `humidity_pct` | double | field | Primary risk input |
| `env_battery_v` | double | field | Sensor maintenance |
| `frame_count_delta` | long | field | Network reliability |
| `gateway_count` | long | field | Spatial diversity |
| `best_rssi_dbm` | double | field | Signal quality |
| `best_snr_db` | double | field | Signal quality |
| `received_at_ms` | long | field | Freshness tracking |
| `application_name` | string | tag | ChirpStack application |
| `device_name` | string | tag | Sensor identity |
| `dev_eui` | string | tag | Device EUI |
| `zone_id` | string | tag | Deployment zone |
| `sensor_type` | string | tag | Always "environment" |

#### `soil_readings`

| Column | Type | Role | Purpose |
|--------|------|------|---------|
| `_time` | timestamp | PK | Write time |
| `soil_moisture_pct` | double | field | Primary risk input |
| `soil_battery_v` | double | field | Sensor maintenance |
| `frame_count_delta` | long | field | Network reliability |
| `gateway_count` | long | field | Spatial diversity |
| `best_rssi_dbm` | double | field | Signal quality |
| `best_snr_db` | double | field | Signal quality |
| `received_at_ms` | long | field | Freshness tracking |
| `application_name` | string | tag | ChirpStack application |
| `device_name` | string | tag | Sensor identity |
| `dev_eui` | string | tag | Device EUI |
| `zone_id` | string | tag | Deployment zone |
| `sensor_type` | string | tag | Always "soil" |
| `sensor_flag` | string | tag | Dragino sensor status flag |

#### `risk_status`

| Column | Type | Role | Purpose |
|--------|------|------|---------|
| `_time` | timestamp | PK | Evaluation time |
| `bushfire_condition_score` | double | field | Composite risk (0.0-1.0) |
| `risk_temp_score` | double | field | Temperature sub-score |
| `risk_humidity_score` | double | field | Humidity sub-score |
| `risk_soil_score` | double | field | Soil moisture sub-score |
| `ground_dryness_warning_value` | long | field | GDW flag (0 or 1) |
| `system_health_score` | long | field | Health flag (0 or 1) |
| `data_quality_score` | long | field | Quality flag (0 or 1) |
| `env_age_ms` | long | field | Env data freshness |
| `soil_age_ms` | long | field | Soil data freshness |
| `evaluated_at_ms` | long | field | Classifier run time |
| `zone_id` | string | tag | Deployment zone |
| `bushfire_risk_state` | string | tag | normal/elevated/high/critical |
| `top_risk_contributor` | string | tag | Highest-weighted variable |
| `system_health_state` | string | tag | healthy/low |
| `data_quality` | string | tag | Seven-state quality label |
| `ground_dryness_warning` | string | tag | true/false |
| `ground_dryness_reason` | string | tag | Trigger reason |
| `env_present` | string | tag | Environment data available |
| `soil_present` | string | tag | Soil data available |

### Why three measurements instead of one?

The schema uses three measurements (`environment_readings`, `soil_readings`, `risk_status`) rather than a single wide measurement. This aligns with how the data is produced and queried:

- Environmental and soil data arrive at different cadences (20 min vs 10 min). Storing them separately avoids null-padding half the fields on every write.
- Risk status is a derived value with its own tag set (risk state, top contributor, data quality). Mixing it with raw sensor data would force every raw-data query to filter out classifier fields.
- Grafana queries are cleaner when each panel targets a single measurement.

## Alert System

Three Grafana alert rules evaluate the latest classifier output every minute:

| Alert                        | Condition                             | Trigger                |
|------------------------------|---------------------------------------|------------------------|
| Ground Dryness Warning       | `ground_dryness_warning_value > 0`    | Soil below 5%          |
| Bushfire Condition Alert     | `bushfire_condition_score > 0.50`     | Combined risk is high  |
| Sensor/Pipeline Health       | `max(system_health_score, data_quality_score) > 0`| Battery/signal/staleness issue |

All three route through a single Grafana contact point that delivers email to the operator. The ground-dryness and bushfire-condition alerts each filter to a single field and use `group() |> last()` to get the latest value. The sensor-health alert monitors two fields (`system_health_score` and `data_quality_score`) using a two-step pattern: `group(columns: ["_field"]) |> last()` to get the latest value per field, then `group() |> max()` to fire if either field is non-zero.

### Validated Result

During testing, the soil sensor recorded moisture levels of 4.15% and 4.29% in a dry-soil test container. This triggered the Ground Dryness Warning, which fired the Grafana alert and delivered an email notification to the operator - confirming the complete pipeline from sensor to inbox.

### Screenshots

| Screenshot | What it shows |
|------------|---------------|
| ![Node-RED flow](screenshots/nodered-flow.jpg) | 11 functional nodes and 3 debug nodes, with live classifier output (`bushfire_condition_score: 0.35`) |
| ![Grafana dashboard](screenshots/grafana-dashboard.jpg) | 12-panel dashboard with Ground Dryness Warning firing, soil at 4.15% |
| ![Alert rules](screenshots/alert-rules.jpg) | Three alert rules - Ground Dryness Warning (firing), Bushfire Condition (normal), Sensor Health (firing) |
| ![Alert email](screenshots/alert-email.jpg) | Gmail delivery of `[FIRING:1] Ground Dryness Warning` from Grafana contact point |

## Project Structure

```
bushfire-iot-monitor/
  nodered-functions/
    filter-env-payload.js       # Environmental sensor payload normalisation
    filter-soil-payload.js      # Soil sensor payload normalisation
    classify-bushfire-condition.js  # Risk classifier with weighted scoring
  simulator/
    simulator.js                # Runs actual filter + classifier code against scenarios
    scenarios.js                # 8 test scenarios (normal through critical)
  tests/
    classifier.test.js          # 32 tests - risk functions, GDW, data quality, health
    filter-env.test.js          # 15 tests - parseNum, gateway selection, frame counters
    filter-soil.test.js         # 13 tests - string-with-units parsing, null handling
  grafana/
    flux-queries/               # Flux queries for 8 of the 12 dashboard panels
    alert-rules/                # Flux queries for 3 alert rules
  config/
    .env.example                # Reference template listing required credentials (not auto-loaded)
  examples/
    payload-environment.json    # Sample RAK7204 uplink (sanitised)
    payload-soil.json           # Sample Dragino LSE01 uplink (sanitised)
    classifier-output.json      # Sample risk_status output (score 0.35, GDW true)
  screenshots/                  # Node-RED flow, Grafana dashboard, alerts, email
  docs/
    design-rationale.md         # Engineering decisions and trade-offs
    limitations-and-roadmap.md  # Honest gap analysis and staged improvement plan
    validation.md               # Test coverage, simulator design, deployment results
    diagrams/                   # Architecture, data flow, classifier, and schema diagrams
    blog/                       # Technical blog post
```

## Running the Simulator

The simulator runs the actual Node-RED function code (filter and classifier) against eight predefined scenarios without needing a Node-RED runtime. It mocks the flow context and message-passing environment, builds ChirpStack-format uplinks from scenario data, and validates classifier outputs against expected results.

```bash
cd simulator
npm install
node simulator.js          # run all 8 scenarios
node simulator.js --list   # list available scenarios
node simulator.js drying_soil   # run a single scenario
```

Scenarios include `normal`, `rising_temperature`, `drying_soil` (reproduces the real 4.15% deployment reading), `critical`, `soil_offline`, `no_sensors`, `low_battery`, and `gdw_subscore_path`.

## Running Tests

60 unit tests cover the three Node-RED function nodes. Tests use Node.js's built-in `assert` module with no external dependencies.

```bash
cd tests
npm install
npm test                   # run all 60 tests
npm run test:classifier    # 32 tests - risk functions, GDW, data quality
npm run test:env           # 15 tests - parseNum, gateway selection, frame counters
npm run test:soil          # 13 tests - string-with-units parsing, null handling
```

## Setup and Configuration

### Prerequisites

- Node-RED >= 4.0 with `node-red-contrib-influxdb` installed
- LoRaWAN network server (ChirpStack or equivalent) with MQTT broker access
- InfluxDB Cloud account with a bucket configured (30-day retention recommended)
- Grafana Cloud account

### Configuration

1. Review `config/.env.example` for the list of required credentials (MQTT broker, InfluxDB token, Grafana endpoint). Configure these directly in each platform's connection settings - Node-RED does not load a `.env` file automatically.
2. Import the three function nodes (`nodered-functions/*.js`) into your Node-RED flow.
3. Configure two MQTT-in nodes to subscribe to your LoRaWAN application topics using the wildcard pattern `application/{APP_UUID}/device/+/event/up`.
4. Configure three InfluxDB-out nodes targeting the `bushfire_risk_iot` bucket with measurements `environment_readings`, `soil_readings`, and `risk_status`.
5. Create a Grafana data source pointing to your InfluxDB Cloud instance.
6. Import the Flux queries from `grafana/flux-queries/` into dashboard panels (8 of the 12 panel queries are included; the remaining 4 are simple stat or gauge panels configured directly in Grafana).
7. Create three alert rules using the queries in `grafana/alert-rules/`.

## Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| Linear deviation functions over polynomial/logistic | Transparency and auditability for non-technical operators |
| Independent GDW path parallel to composite score | Defence in depth - single extreme variable must not be masked |
| Seven-state data quality model | Operators must distinguish "no risk" from "no data" |
| Minimal InfluxDB schema (measured but excluded fields) | Only fields that drive decisions are worth storing and querying |
| Best-SNR gateway selection | Multi-gateway environments need deterministic signal quality reporting |
| Frame-counter delta tracking | Detects LoRaWAN packet loss without network-level tooling |
| Unit suffixes in field names | Eliminates ambiguity in dashboards and downstream queries |

## Engineering Documentation

For reviewers who want to go deeper than this README:

- **[Design Rationale](docs/design-rationale.md)** -- Every significant engineering decision, the alternatives considered, and why each choice was made
- **[Validation and Evidence](docs/validation.md)** -- Test coverage breakdown, simulator design, real deployment results, and a confidence summary
- **[Limitations and Roadmap](docs/limitations-and-roadmap.md)** -- Honest gap analysis between prototype and production, with a staged improvement plan
- **[Technical Blog Post](docs/blog/building-a-bushfire-early-warning-system.md)** -- Narrative walkthrough of the architecture, classifier design, and lessons learned

## Limitations and Future Work

This is a prototype that monitors precursor conditions, not a fire detection system. Current limitations:

- **Two sensors, one zone** - operational deployment would require significantly higher sensor density across the monitored area
- **Prototype thresholds** - the 28C/40C, 40%/15%, 30%/5% breakpoints are informed by fire-weather literature but not calibrated against official AFDRS data
- **No wind or rain data** - wind speed is the most powerful fire-spread factor; rainfall governs soil moisture recovery
- **Lab validation only** - the soil sensor operated in a dry-soil test container, not an outdoor field deployment

### Planned extensions

- **Wind speed and rainfall sensors** to move toward McArthur Forest Fire Danger Index calculation (FFDI also requires drought factor and curing index, which depend on Bureau of Meteorology data feeds)
- **PM2.5 particulate sensor** as an additional early-warning input (smoke detection supplements but does not replace precursor monitoring - by the time PM2.5 spikes, ignition may have already occurred)
- **LSTM time-series forecasting** for 12-24 hour risk prediction (requires substantial historical data collection and careful validation against known fire events before operational use)
- **Edge ML (TinyML)** for on-device anomaly detection - would require upgrading to more capable edge hardware (the current RAK7204 and Dragino LSE01 lack the memory and compute for on-device inference)
- **Cloud migration** (AWS IoT Core or Azure IoT Hub) to replace the laptop-hosted Node-RED instance
- **Integration with AFDRS and state Rural Fire Service APIs** for synoptic-to-local correlation

## License

MIT
