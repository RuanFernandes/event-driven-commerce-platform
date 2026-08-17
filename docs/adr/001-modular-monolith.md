# ADR-001: Modular monolith with a separate worker

## Status

Accepted

## Context

The portfolio must show meaningful boundaries without making local setup dependent on coordinating many independently versioned services. Order creation, payment simulation and stock compensation need a single transactional boundary.

## Decision

Keep domain and application modules in one TypeScript repository and run the HTTP API and asynchronous worker as separate processes. The worker owns outbox publication and audit consumption.

## Consequences

The code stays easy to clone and test, transaction boundaries remain explicit, and the worker can scale independently. The repository does not yet demonstrate network isolation between microservices; extracting a module later is safer because the ports and event envelope are already explicit.
