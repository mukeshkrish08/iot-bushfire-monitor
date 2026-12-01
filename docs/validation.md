# Validation

This document describes how the system was tested: what was validated, how the tests are structured, what the simulator covers, and what the real sensor deployment confirmed. It is written for a reviewer who wants to assess the confidence level of each claim in the README and blog post.

## Test Suite

60 unit tests cover the three Node-RED function nodes. Tests use Node.js's built-in `assert` module with no external dependencies (no Mocha, no Jest - the test harness is a simple script that counts passes and failures).

### Classifier Tests (32 tests)

File: `tests/classifier.test.js`

Covers all classifier paths:

- **Temperature sub-score** (`riskAbove`): boundary values at and around the 28C safe ceiling and 40C extreme ceiling, including below-safe, mid-range, at-extreme, and above-extreme inputs
- **Humidity sub-score** (`riskBelow`): boundary values at and around the 40% safe floor and 15% extreme floor
- **Soil sub-score** (`riskBelow`): boundary values at and around the 30% safe floor and 5% extreme floor
- **Weighted composite score**: verifies correct weight application (0.35/0.30/0.35) and score rounding
- **State band classification**: verifies all four bands (normal, elevated, high, critical) and the `insufficient_data` override when no sensor data is available
- **Ground Dryness Warning**: tests both trigger paths (soil < 5% and soil sub-score > 0.90), verifies the warning does not fire when conditions are safe, and verifies the reason strings
- **Data quality states**: all seven states (complete through no_sensor_data) including staleness detection at the 30-minute threshold
- **System health**: battery voltage and RSSI threshold checks for both sensor types, verifies the two-state (healthy/low) output

### Environment Filter Tests (15 tests)

File: `tests/filter-env.test.js`

- **parseNum**: bare numbers, strings with unit suffixes ("3.55 V"), null/undefined inputs, non-numeric strings, empty strings
- **Best gateway selection**: selects the gateway with highest SNR from the rxInfo array, handles single-gateway and multi-gateway cases
- **Frame-counter delta tracking**: normal sequential frames (delta = 1), missed frames (delta > 1), first message (no previous counter), and negative deltas (suppressed as null). Negative frame-counter deltas are suppressed to avoid reporting an invalid loss count during a possible counter reset or rollover. Wraparound delta reconstruction is not implemented.
- **Flow context storage**: verifies `flow.set("latest_env")` is called with the correct payload
- **Output metadata**: verifies field names, types, and presence

### Soil Filter Tests (13 tests)

File: `tests/filter-soil.test.js`

- **String-with-units parsing**: Dragino LSE01 format ("4.29 %", "3.31 V"), bare numbers, mixed formats in the same payload
- **Null and missing value handling**: null fields, undefined fields, missing object keys
- **Flow context storage**: verifies `flow.set("latest_soil")` is called correctly
- **Gateway selection**: SNR-based selection (same logic as environment filter)
- **Output metadata**: sensor type tagging, field naming conventions

### Running Tests

```bash
cd tests
npm install
npm test                   # run all 60 tests
npm run test:classifier    # 32 tests
npm run test:env           # 15 tests
npm run test:soil          # 13 tests
```

All 60 tests pass with zero failures.

## Simulator

The simulator (`simulator/simulator.js`) runs the actual Node-RED function code (not a re-implementation) against eight predefined scenarios without needing a Node-RED runtime. It mocks the Node-RED execution environment: `flow.get()`, `flow.set()`, `msg` object, and `node` context.

### Scenarios (8)

| Scenario | Purpose | Key inputs | Expected outcome |
|----------|---------|------------|------------------|
| `normal` | Baseline safe conditions | 22.5C, 55%, 32% soil | Score ~0.0, state "normal", no GDW |
| `rising_temperature` | Temperature-only risk | 34C, 50%, 28% soil | Score ~0.20, state "normal", temperature is top contributor |
| `drying_soil` | Reproduces real deployment | 21C, 42%, 4.15% soil | Elevated (~0.35), GDW fires |
| `critical` | All variables extreme | 42C, 10%, 2% soil | Score ~1.0, state "critical", GDW fires |
| `soil_offline` | Missing soil sensor | Env only, no soil | Partial data quality, classifier uses env only |
| `no_sensors` | Both sensors offline | No data | State "insufficient_data", score 0 |
| `low_battery` | Hardware degradation | Normal conditions, low env battery | Risk score 0.0, state "normal", system health "low" |
| `gdw_subscore_path` | GDW sub-score trigger | Soil at 6% (sub-score > 0.90) | GDW fires via sub-score path, not absolute threshold |

The `drying_soil` scenario is particularly important: it uses the actual sensor values recorded during the lab deployment (4.15% soil moisture at ~21C and ~42% humidity), so the simulator output can be compared directly against the real pipeline output visible in the Node-RED debug panel screenshot.

### Running the Simulator

```bash
cd simulator
npm install
node simulator.js          # run all 8 scenarios
node simulator.js --list   # list available scenarios
node simulator.js drying_soil   # run a single scenario
```

## Real Sensor Deployment

### Lab Period: 5-6 June 2026

The system was deployed during a university lab session using real hardware:

- **RAK7204** environmental sensor transmitting temperature, humidity, and battery voltage over LoRaWAN (AU915, Class-A)
- **Dragino LSE01** soil moisture sensor placed in a dry-soil test container
- **Dual LoRaWAN gateways** providing spatial diversity
- **ChirpStack** network server decoding uplinks and publishing to MQTT
- **Node-RED** processing pipeline running the filter and classifier code
- **InfluxDB Cloud** storing the time-series data
- **Grafana Cloud** displaying the 12-panel dashboard and evaluating alert rules

### What the Data Confirmed

1. **End-to-end pipeline**: Raw LoRaWAN uplinks from both sensors propagated through the full pipeline (MQTT to Node-RED to InfluxDB to Grafana) without manual intervention.

2. **Ground Dryness Warning**: The soil sensor recorded moisture levels of 4.15% and 4.29% in the dry-soil container - below the 5% threshold. This triggered the Ground Dryness Warning, which propagated through the classifier to InfluxDB, fired the Grafana alert rule, and delivered an email notification to the operator. The screenshot evidence shows the complete chain.

3. **Composite score behaviour**: With temperature at ~21-22C and humidity at ~42-60% (both safe), the composite Bushfire Condition Score sat at roughly 0.35 ("Elevated"). This confirmed the expected behaviour: the weighted average correctly reflected that two of three variables were benign, while the independent GDW path separately flagged the dangerous soil condition.

4. **Multi-gateway reception**: Both gateways received the same uplinks, and the filter node correctly selected the best-SNR gateway for each message.

5. **Data quality tracking**: When sensor cadences desynchronised, the classifier correctly transitioned through partial and stale data quality states.

### What Was Not Validated

- Extended outdoor deployment (weather exposure, temperature cycling, sensor fouling)
- Battery life under sustained operation (the lab period was ~24 hours)
- Network resilience (gateway failover, MQTT reconnection after disconnection)
- Multi-zone operation (only zone_01 was deployed)
- Alert response under high-risk conditions (temperature never exceeded safe thresholds during the lab period - only the soil dryness path was exercised with real extreme values)

## Confidence Summary

| Component | Validation method | Confidence |
|-----------|-------------------|------------|
| Deviation functions (riskAbove/riskBelow) | Unit tests (boundary values) | High |
| Weighted aggregation | Unit tests + simulator + real data | High |
| State band classification | Unit tests + real data | High |
| Ground Dryness Warning | Unit tests + simulator + real data (both trigger paths) | High |
| Data quality model | Unit tests + simulator | High (staleness tested in simulation only) |
| System health | Unit tests | Medium (not exercised with real low-battery data) |
| Payload normalisation (parseNum) | Unit tests + real sensor payloads | High |
| Gateway selection | Unit tests + real multi-gateway data | High |
| Frame-counter tracking | Unit tests (sequential, missed, negative-delta suppression) | Medium (limited real-world packet loss observed; wraparound reconstruction not implemented) |
| Grafana alert pipeline | Real deployment (GDW alert fired and emailed) | High for GDW; medium for other two alerts |
| Thresholds and weights | Literature-informed, not empirically calibrated | Low - see limitations |
