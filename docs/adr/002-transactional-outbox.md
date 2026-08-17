# ADR-002: Transactional outbox and at-least-once delivery

## Status

Accepted

## Context

Writing an order and publishing a broker message in one request creates a dual-write failure window. Publishing first can expose an order that later rolls back; publishing after commit can lose the event if the process crashes.

## Decision

Insert the domain event into `outbox_events` inside the same PostgreSQL transaction as the state change. A worker claims rows using `FOR UPDATE SKIP LOCKED`, publishes persistent RabbitMQ messages, and marks rows published. Failed attempts use exponential backoff and become `dead_letter` after five attempts.

## Consequences

The system guarantees durable intent and at-least-once delivery rather than exactly-once delivery. Consumers must be idempotent; the MongoDB audit consumer uses the event ID as its unique key. A production system should add operational replay tooling and an outbox retention policy.
