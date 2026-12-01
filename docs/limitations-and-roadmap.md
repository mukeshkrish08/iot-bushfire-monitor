# Limitations and Roadmap

This document is an honest accounting of what the system does not do, what would need to change before it could be used operationally, and a staged plan for getting there. It is written for a technical reviewer or potential collaborator who wants to understand the gap between prototype and production.

## Current Limitations

### 1. Single-Zone, Two-Sensor Deployment

The system monitors one zone with one environmental sensor and one soil moisture sensor. Operational bushfire monitoring would require significantly higher sensor density with spatial interpolation between measurement points. The appropriate density depends on terrain, vegetation type, and the monitoring objective. The current architecture supports multiple zones (the classifier already tags output with `zone_id`), but the deployment has not been validated beyond a single zone.

### 2. No Wind or Rainfall Data

Wind speed is the most powerful fire-spread factor. Rainfall governs soil moisture recovery. Without either, the classifier is blind to two of the four critical fire-weather variables. This is the single largest gap between this prototype and a system that could provide operationally meaningful risk assessment.

### 3. Prototype Thresholds

The deviation function thresholds (temperature 28C/40C, humidity 40%/15%, soil moisture 30%/5%) and the classifier weights (0.35/0.30/0.35) are informed by fire-weather literature but have not been calibrated against official Australian Fire Danger Rating System (AFDRS) data or validated against historical fire events. In a production system, these values would need to be derived from regional fire-weather datasets and validated by domain experts.

### 4. Lab Validation Only

The soil sensor operated in a controlled dry-soil test container during a university lab session, not in an outdoor field deployment. The system has not been exposed to real-world conditions: rain, diurnal temperature cycles, sensor fouling, wildlife damage, extended battery drain, or multi-week continuous operation.

### 5. No Watchdog or Self-Recovery

If Node-RED crashes, there is no process supervisor to restart it. If a sensor goes permanently offline, the system will mark data as stale but has no mechanism to escalate beyond the data quality flag. There is no heartbeat monitoring of the pipeline itself - only of the sensor data flowing through it.

### 6. University-Hosted Infrastructure

The Node-RED instance ran on university-managed infrastructure. MQTT, InfluxDB Cloud, and Grafana Cloud are external services, but the processing node is not independently hosted. A production deployment would need a dedicated compute instance with uptime guarantees.

### 7. Soil Moisture Is Not Fuel Moisture

The system uses volumetric soil moisture as a proxy for ground-level drying conditions. Soil moisture correlates with the dryness of surface fuels, but fuel moisture content - the actual driver of fire ignition and spread - depends on additional factors including fuel type, fuel particle size, dead-fuel exposure time, and canopy shading. The Ground Dryness Warning should be understood as "soil conditions indicate drying" rather than "fuel is ready to ignite."

### 8. Missing Dashboard Queries

The Grafana dashboard has 12 panels, but only 8 of the Flux query files are included in this repository. The missing 4 panels (panels 04, 06, 11, 12) are simple stat or gauge visualisations that were configured directly in Grafana's UI rather than as standalone Flux files. The dashboard screenshot shows all 12 panels functioning.

## Staged Roadmap

### Stage 1: Operational Hardening (Effort: weeks)

Prerequisite work before any deployment outside a lab environment.

- Add a process supervisor (systemd unit or Docker container) for Node-RED to enable automatic restart on crash
- Implement a pipeline heartbeat: a periodic self-test message that flows through the full pipeline and alerts if it does not arrive at InfluxDB within a timeout
- Add battery depletion forecasting: extrapolate from voltage drop rate to estimate days remaining, so sensors can be replaced proactively rather than discovered offline
- Create the 4 missing Flux query files so the full dashboard is reproducible from the repository

### Stage 2: Weather Context (Effort: months)

Adding the two most critical missing variables.

- Integrate an anemometer (ultrasonic preferred for maintenance-free operation) for wind speed measurement
- Add a tipping-bucket rain gauge for rainfall measurement
- Extend the classifier with wind and rainfall inputs (this requires new deviation functions and updated weights)
- Investigate integration with Bureau of Meteorology data feeds for drought factor and fuel curing index - inputs required for McArthur Forest Fire Danger Index calculation that cannot be derived from local sensors alone

### Stage 3: Forecasting (Effort: months, requires data)

Moving from reactive assessment to predictive capability.

- Accumulate at least one full fire season (October-March in southeastern Australia) of continuous historical data
- Evaluate LSTM or transformer-based time-series models for 12-24 hour risk prediction
- Establish a validation framework: backtest forecasts against known fire events to measure prediction accuracy before any operational deployment
- Note: this stage cannot begin until Stage 2 is complete and sufficient data has been collected. Forecasting on incomplete input variables (no wind, no rain) would produce unreliable predictions

### Stage 4: Edge Processing (Effort: significant)

Reducing uplink volume and improving network resilience.

- Upgrade to MCU-class edge hardware capable of running lightweight ML inference (the current RAK7204 and Dragino LSE01 lack the memory and compute for on-device processing)
- Implement on-device anomaly detection so sensors transmit only when conditions change, reducing LoRaWAN airtime and extending battery life
- Add local buffering for network outage resilience: sensors store readings during connectivity loss and batch-upload on reconnection

### Stage 5: Integration and Scale (Effort: significant)

Connecting to official systems and scaling beyond a single property.

- Integrate with AFDRS and state Rural Fire Service APIs for synoptic-to-local correlation (compare local sensor readings against district-level forecasts)
- Migrate from university infrastructure to cloud-hosted compute (AWS IoT Core, Azure IoT Hub, or equivalent)
- Design and validate multi-zone spatial interpolation for property-scale deployments
- Establish a calibration process: use regional fire-weather datasets to derive location-specific thresholds and weights rather than the current literature-informed defaults
