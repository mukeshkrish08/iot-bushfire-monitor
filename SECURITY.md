# Security

## Scope

This repository contains the processing logic, configuration templates, and
documentation for a **university IoT prototype**.  It is not a production fire
detection system and should not be deployed as one.

The code published here consists of:

- Node-RED function-node source (JavaScript) that runs inside a Node-RED runtime
- Flux queries for Grafana/InfluxDB dashboards and alert rules
- A local simulator and test suite (no network access required)
- Configuration templates with placeholder credentials

No backend services, APIs, or authentication endpoints are included.

## Authentication Secrets

All authentication secrets and connection strings (MQTT passwords, InfluxDB
tokens, Grafana API keys) have been replaced with placeholder values.  The
`.env.example` file documents the expected environment variables without
exposing real values.

## Infrastructure Identifiers

The following operational identifiers remain visible in the repository's
evidence images.  These are infrastructure identifiers, not authentication
secrets, and do not grant access to any system:

- **Architecture diagram** (`docs/diagrams/architecture.png`): Device names
  (`MEL_AQ_13`, `MEL_SE_01`) and gateway EUIs from the original deployment.
- **Node-RED screenshot** (`screenshots/nodered-flow.jpg`): The university
  Node-RED hostname and partial application UUIDs in the debug panel output.
- **Alert screenshots** (`screenshots/alert-rules.jpg`,
  `screenshots/alert-email.jpg`): Grafana Cloud workspace and namespace
  identifiers.

Retaining these identifiers is an intentional decision: they provide evidence
that the system ran on real university infrastructure, which is part of this
project's value as a portfolio piece.

All source code files, example payloads, simulator inputs, and test fixtures
use sanitised placeholder identifiers (e.g. `ENV_SENSOR_01`, `SOIL_APP`).

If you discover a real authentication secret that was accidentally committed,
please report it using the process below.

## Responsible Disclosure

If you find a security issue in this repository -- for example, an accidentally
committed secret or a vulnerability in the processing logic -- please report it
by opening a GitHub issue or contacting the repository owner directly.

This is a personal educational project, not a commercial product.  There is no
bug bounty programme.
