# Webhook Delivery Engine — Retry, DLQ, Concurrent Fan-out

> Receive events, fan out to N subscribers concurrently, retry with exponential backoff, route failures to a Dead Letter Queue.

## Architecture

```
POST /events
     │
     ▼
┌─────────────┐     enqueue N jobs     ┌──────────────────┐
│  events     │ ───────────────────▶  │  delivery_jobs   │
│  table      │                        │  (MySQL queue)   │
└─────────────┘                        └────────┬─────────┘
                                                │ SKIP LOCKED
                                                ▼
                                       ┌──────────────────┐
                                       │  Worker Pool     │
                                       │  (concurrent)    │
                                       └────────┬─────────┘
                                                │
                              ┌─────────────────┼─────────────────┐
                              ▼                 ▼                 ▼
                         Subscriber A     Subscriber B     Subscriber C
                              │
                        (on failure)
                              ▼
                    exponential backoff
                    (max 5 attempts)
                              │
                        (still failing)
                              ▼
                    ┌──────────────────┐
                    │  dead_letter     │
                    │  queue           │
                    └──────────────────┘
```

## Quick start

```bash
cp .env.example .env.docker
# edit .env.docker so DATABASE_URL/REDIS_URL point at the docker-compose
# service names instead of localhost:
#   DATABASE_URL=mysql://root:root@mysql:3306/webhooks
#   REDIS_URL=redis://redis:6379

docker-compose up
```

The app runs on `http://localhost:8787`. Tables are created automatically on startup from `db/schema.sql`.

## Example usage

Subscribe an endpoint to an event type:

```bash
curl -X POST http://localhost:8787/subscriptions \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "user.created",
    "endpoint_url": "https://example.com/webhooks",
    "secret": "whsec_123",
    "rate_limit_per_min": 60
  }'
```

Ingest an event (fans out to every matching subscription):

```bash
curl -X POST http://localhost:8787/events \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "user.created",
    "payload": {"user_id": 42, "name": "Ada"},
    "idempotency_key": "evt-abc-123"
  }'
```

Re-posting the same `idempotency_key` returns the original event and does not enqueue new deliveries.

Check the Dead Letter Queue for deliveries that exhausted all retries:

```bash
curl http://localhost:8787/dlq
```

Manually retry a dead delivery:

```bash
curl -X POST http://localhost:8787/dlq/<dlq-entry-id>/retry
```

Check system health and queue depth:

```bash
curl http://localhost:8787/health
```

## Key design decisions

- **Why MySQL + `SKIP LOCKED` instead of Kafka/RabbitMQ**: removes a dependency, MySQL is already required, and `SKIP LOCKED` gives lock-free concurrent dequeue with zero additional infra.
- **Exponential backoff formula**: `2^attempt * 10` seconds (10s → 20s → 40s → 80s → 160s), capped at 5 attempts before a job is routed to the DLQ.
- **Idempotency**: `idempotency_key` has a `UNIQUE` constraint at the DB level, so duplicate ingestion returns the original event without re-enqueuing deliveries.
- **Delivery signing**: each request is signed with `HMAC-SHA256` over the raw payload using the subscription's `secret`, sent as `X-Webhook-Signature`, so subscribers can verify authenticity.

## Demo

End-to-end flow, verified locally against `docker-compose up`:

1. `POST /subscriptions` registers a subscriber pointing at a fake endpoint.
2. `POST /events` ingests an event and logs `event.ingested`.
3. The worker picks up the job within its 1s poll interval and logs `delivery.attempt` / `delivery.success`.
4. Pointing a subscription at an unreachable endpoint produces `delivery.failure` with an increasing `next_retry_at` (10s → 20s → 40s → 80s → 160s).
5. After 5 failed attempts the job is moved to `dead_letter_queue` and logged as `delivery.dead`.
6. `GET /dlq` lists the failed delivery; `POST /dlq/:id/retry` re-enqueues it as a fresh pending job.

_(Screen recording/GIF of this flow to be attached separately.)_
