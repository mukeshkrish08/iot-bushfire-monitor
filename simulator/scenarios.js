/**
 * scenarios.js
 *
 * Pre-built sensor scenarios for the bushfire risk simulator.
 * Each scenario defines a sequence of environmental and soil readings
 * that exercise a specific classifier path.
 *
 * Values are based on the classifier thresholds:
 *   Temperature: safe <= 28 C, extreme >= 40 C
 *   Humidity:    safe >= 40%, extreme <= 15%
 *   Soil:        safe >= 30%, extreme <= 5%
 */

"use strict";

var scenarios = {

    /**
     * Normal conditions - all readings within safe ranges.
     * Expected: score ~0.0, state "normal", no GDW.
     */
    normal: {
        description: "All readings within safe ranges",
        env: {
            temperature_7: 22.5,
            humidity_6: 55,
            voltage_1: 3.55,
            analog_in_9: 29.03,
            barometer_8: 1013.2
        },
        soil: {
            water_SOIL: "35.00 %",
            Bat: "3.40 V",
            TempC_DS18B20: "18.50 C",
            conduct_SOIL: "12 uS/cm",
            temp_SOIL: "19.00 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "normal",
            ground_dryness_warning: false,
            data_quality: "complete"
        }
    },

    /**
     * Rising temperature - temperature above safe max, other variables normal.
     * Expected: moderate score, state "elevated" or "normal" depending on temp.
     */
    rising_temperature: {
        description: "Temperature 34 C (above safe, below extreme), humidity and soil normal",
        env: {
            temperature_7: 34,
            humidity_6: 50,
            voltage_1: 3.52,
            analog_in_9: 28.1,
            barometer_8: 1010.5
        },
        soil: {
            water_SOIL: "28.00 %",
            Bat: "3.38 V",
            TempC_DS18B20: "22.00 C",
            conduct_SOIL: "8 uS/cm",
            temp_SOIL: "23.00 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "normal",
            ground_dryness_warning: false,
            data_quality: "complete"
        }
    },

    /**
     * Drying soil - soil moisture at 4.15% (below 5% threshold).
     * This matches the real data from the deployment.
     * Expected: GDW fires, elevated state from soil sub-score alone.
     */
    drying_soil: {
        description: "Soil at 4.15% - matches real deployment data where GDW fired",
        env: {
            temperature_7: 21.8,
            humidity_6: 43,
            voltage_1: 3.55,
            analog_in_9: 29.03,
            barometer_8: 1016.7
        },
        soil: {
            water_SOIL: "4.15 %",
            Bat: "3.338 V",
            TempC_DS18B20: "0.00 C",
            conduct_SOIL: "2 uS/cm",
            temp_SOIL: "20.02 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "elevated",
            ground_dryness_warning: true,
            ground_dryness_reason: "soil_moisture_below_5_pct",
            data_quality: "complete"
        }
    },

    /**
     * Critical conditions - all variables at extreme levels.
     * Expected: score near 1.0, state "critical", GDW fires.
     */
    critical: {
        description: "All readings at extreme levels - worst case",
        env: {
            temperature_7: 42,
            humidity_6: 12,
            voltage_1: 3.30,
            analog_in_9: 25.0,
            barometer_8: 1005.0
        },
        soil: {
            water_SOIL: "2.50 %",
            Bat: "3.10 V",
            TempC_DS18B20: "35.00 C",
            conduct_SOIL: "1 uS/cm",
            temp_SOIL: "36.00 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "critical",
            ground_dryness_warning: true,
            data_quality: "complete"
        }
    },

    /**
     * Soil sensor offline - only environmental data available.
     * Tests the partial data path and re-normalised weighting.
     */
    soil_offline: {
        description: "Soil sensor not reporting - partial_env_only quality",
        env: {
            temperature_7: 30,
            humidity_6: 35,
            voltage_1: 3.50,
            analog_in_9: 28.5,
            barometer_8: 1012.0
        },
        soil: null,
        expected: {
            bushfire_risk_state: "normal",
            ground_dryness_warning: false,
            data_quality: "partial_env_only"
        }
    },

    /**
     * Both sensors offline - no data available.
     * Tests the no_sensor_data path.
     */
    no_sensors: {
        description: "Both sensors offline - no data available",
        env: null,
        soil: null,
        expected: {
            bushfire_risk_state: "insufficient_data",
            ground_dryness_warning: false,
            data_quality: "no_sensor_data"
        }
    },

    /**
     * Low battery warning - sensor readings normal but batteries low.
     * Tests the system health check path.
     */
    low_battery: {
        description: "Normal conditions but environment sensor battery below threshold",
        env: {
            temperature_7: 23,
            humidity_6: 50,
            voltage_1: 3.30,
            analog_in_9: 28.0,
            barometer_8: 1013.0
        },
        soil: {
            water_SOIL: "32.00 %",
            Bat: "3.40 V",
            TempC_DS18B20: "18.00 C",
            conduct_SOIL: "10 uS/cm",
            temp_SOIL: "19.00 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "normal",
            ground_dryness_warning: false,
            system_health_state: "low",
            data_quality: "complete"
        }
    },

    /**
     * GDW via sub-score path - soil at 6% (above 5% threshold) but
     * sub-score > 0.90 due to being well below the 30% safe minimum.
     * Tests the independent GDW's second trigger condition.
     */
    gdw_subscore_path: {
        description: "Soil at 6% - above 5% raw threshold but sub-score > 0.90",
        env: {
            temperature_7: 25,
            humidity_6: 50,
            voltage_1: 3.55,
            analog_in_9: 29.0,
            barometer_8: 1013.0
        },
        soil: {
            water_SOIL: "6.00 %",
            Bat: "3.40 V",
            TempC_DS18B20: "18.00 C",
            conduct_SOIL: "5 uS/cm",
            temp_SOIL: "19.00 C",
            Sensor_flag: 1,
            Interrupt_flag: 0
        },
        expected: {
            bushfire_risk_state: "elevated",
            ground_dryness_warning: true,
            ground_dryness_reason: "soil_sub_score_extreme",
            data_quality: "complete"
        }
    }
};

module.exports = scenarios;
