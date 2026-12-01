# I Built a Bushfire Early-Warning System with LoRaWAN Sensors and Here's What I Learned

Australia's 2019-2020 Black Summer burned over 17 million hectares and caused hundreds of deaths from smoke-related illness alone. The country responded by overhauling its fire danger rating system for the first time in 50 years. But the new system - like its predecessor - operates at the district level, covering tens to hundreds of kilometres. It cannot tell a property owner whether *their* land is drying out.

I wanted to find out whether a handful of cheap LoRaWAN sensors, some open-source middleware, and a cloud dashboard could fill that gap - not by detecting fires, but by monitoring the precursor conditions that make fires possible.

This post walks through the architecture, the classifier algorithm, and what I learned from real sensor data.

## The Problem: Synoptic Forecasts Don't Cover Your Back Fence

The Australian Fire Danger Rating System (AFDRS) is a significant improvement over the old McArthur system. It incorporates fuel type, fuel moisture, soil moisture deficit, and more weather variables. But it issues warnings at the fire-weather district level. If you're a council operations officer or a rural landholder, the forecast might say "High" for your district while your specific property is sitting at critical soil moisture after three weeks without rain.

What's needed is local, continuous monitoring of three key precursors: air temperature, humidity, and soil moisture. LoRaWAN - a low-power wide-area network protocol - is built for exactly this kind of deployment: battery-powered sensors communicating over kilometres to a central gateway.

## Architecture: Five Layers, Each Independently Replaceable

The system follows a standard five-layer IoT architecture:

1. **Perception**: Two LoRaWAN Class-A sensors - a RAK7204 for temperature/humidity and a Dragino LSE01 for soil moisture - transmitting on Australia's AU915 frequency plan.
2. **Network**: Dual LoRaWAN gateways providing spatial diversity (the same uplink received by two gateways at different signal qualities).
3. **Middleware**: ChirpStack network server decoding LoRaWAN payloads and publishing to an MQTT broker on port 8883. The broker connection was configured through Node-RED's interface, and its TLS configuration is not independently verifiable from the repository artefacts.
4. **Application**: Node-RED subscribing to MQTT topics, normalising payloads, running the classifier, and writing to InfluxDB Cloud.
5. **Presentation**: Grafana Cloud dashboard with 12 panels and 3 threshold-based alert rules that send email notifications.

The key design principle: **every layer is independently replaceable.** Swapping the sensors from LoRaWAN to NB-IoT changes only layers 1 and 2. Replacing InfluxDB with TimescaleDB changes only the write path and the query layer. This isn't just academic cleanliness - operational IoT systems outlive individual vendor decisions, and I wanted the architecture to reflect that.

## The Interesting Part: Designing the Classifier

The raw sensor values (temperature in Celsius, humidity in percent, soil moisture in percent) don't mean anything to an operator staring at a dashboard. The classifier's job is to turn those numbers into something actionable.

### Step 1: Per-Variable Deviation Scoring

Two piecewise-linear functions map each sensor value to a 0.0-1.0 risk sub-score:

- `riskAbove(temp, 28, 40)` - Temperature risk is zero at 28C and below, rises linearly, and maxes out at 40C.
- `riskBelow(humidity, 40, 15)` - Humidity risk is zero at 40% and above, rises as humidity drops, maxes out at 15%.
- `riskBelow(soil, 30, 5)` - Soil moisture risk is zero at 30% and above, maxes out at 5%.

Why linear? Because at 2 AM, when an operator is reading the dashboard, they need to understand why the system is alerting. A logistic or polynomial curve might fit empirical data better, but it's a black box to anyone who isn't a data scientist. Linear scoring is fully transparent: "temperature is 34C, which is halfway between the safe ceiling of 28C and the extreme ceiling of 40C, so the temperature risk is 0.50."

### Step 2: Weighted Aggregation

The three sub-scores are combined: temperature (0.35), humidity (0.30), soil moisture (0.35). The composite score maps to four bands: Normal (< 0.25), Elevated (< 0.50), High (< 0.75), Critical (>= 0.75).

### Step 3: The Defence-in-Depth Decision

Here's where it gets interesting. Consider this scenario:

- Temperature: 22C (safe, sub-score 0.0)
- Humidity: 50% (safe, sub-score 0.0)
- Soil moisture: 3% (critically dry, sub-score 1.0)

The weighted composite score comes out to roughly 0.35 - "Elevated". Two of three variables are benign, so the headline looks calm. But 3% soil moisture is a strong indicator of drying ground conditions - low soil moisture correlates with dry surface fuels, even though fuel moisture content depends on additional factors like fuel type and dead-fuel exposure.

The solution: a **Ground Dryness Warning** that fires independently of the composite score, triggered when soil moisture drops below 5% or when the soil sub-score exceeds 0.90. This is redundancy by design. The composite score tells you the overall picture; the independent warning catches the cases where a single extreme variable is masked by benign neighbours.

## What the Data Actually Showed

During testing, the soil sensor was placed in a dry-soil test container. It recorded moisture levels of 4.15% and 4.29% - below the 5% threshold. This triggered the Ground Dryness Warning, which propagated through the entire pipeline and delivered an email to the operator's inbox.

Meanwhile, the temperature and humidity readings were comfortably in the safe range (21-22C, 42-60%). The composite Bushfire Condition Score sat at roughly 0.35 (Elevated), well below the 0.50 threshold for the combined alert. This was exactly the scenario the independent warning path was designed for - and it worked.

## What I'd Do Differently

### Add Wind Data First

Wind speed is the most powerful fire-spread factor. Without it, the classifier is blind to the difference between a still day and a 60 km/h northerly. Adding an anemometer would bring the system closer to calculating the McArthur Forest Fire Danger Index, though FFDI also requires drought factor and fuel curing index - inputs that typically come from Bureau of Meteorology data feeds rather than local sensors alone.

### Move to Time-Series Forecasting

The current classifier is reactive - it tells you the risk *right now*. What operators actually need is a 12-24 hour forecast: "if conditions continue on this trajectory, you'll be in the High band by tomorrow afternoon." An LSTM model trained on accumulated historical data could potentially provide this, though it would require months of continuous data collection across multiple fire seasons, and careful validation against known fire events before it could be trusted operationally. The InfluxDB schema is already designed to accumulate the training data.

### Push to the Edge

Every uplink from every sensor travels the full pipeline even when conditions are normal. With more capable edge hardware (the current RAK7204 and Dragino LSE01 lack the memory for on-device inference), sensors could run anomaly detection locally and only transmit when conditions change. This would reduce bandwidth, save battery, and make the system more resilient to network outages - but it requires upgrading to MCU-class devices with enough SRAM for a lightweight ML runtime.

## Technical Takeaways

1. **Schema design is a decision, not a default.** I deliberately excluded barometric pressure, soil temperature, and soil conductivity from the InfluxDB schema even though they were measured. If a field doesn't drive a decision, it doesn't belong in the database. This kept queries fast and dashboards focused.

2. **Sensor heterogeneity is the norm.** The RAK7204 sends numbers. The Dragino LSE01 sends strings with unit suffixes ("4.29 %"). A generic ingestion pipeline would fail silently on the type mismatch. The `parseNum` helper strips units and handles both formats, and it's the kind of boring-but-critical code that makes or breaks a production system.

3. **Data quality is not optional.** The seven-state data quality model (complete, partial, stale, etc.) exists because the most dangerous state in a monitoring system is "no data displayed as normal". If a sensor goes offline, the dashboard must show that explicitly - never a stale "normal" reading.

4. **Alert design needs defence in depth.** A single composite score is not enough. Any aggregation function can mask individual extremes. Independent warning paths for critical single-variable conditions are essential.

---

The full source code, Flux queries, and architecture diagrams are in the [project repository](../../README.md).

*Tags: IoT, LoRaWAN, Node-RED, InfluxDB, Grafana, environmental monitoring, bushfire, time-series, sensor networks*
