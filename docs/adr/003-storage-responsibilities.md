# ADR-003: Storage responsibilities

## Status

Accepted

## Decision

- PostgreSQL owns products, stock, orders, order items, idempotency responses and the outbox because these records participate in transactional invariants.
- Redis stores a short-lived product list cache and is never required for correctness.
- RabbitMQ transports durable domain events and isolates asynchronous work from the request path.
- MongoDB stores audit/event documents because the payload evolves by event type and is queried as an append-oriented operational history.

## Consequences

Each datastore has a bounded responsibility and a documented access pattern. The extra infrastructure increases local setup cost, so Compose and health checks are part of the repository contract.
