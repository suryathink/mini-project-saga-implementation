# Mini Project with Saga Implementation

A ticket-booking backend split into three microservices that coordinate through RabbitMQ using the **choreography-based Saga pattern**. Each service does its local work and publishes an event; on failure, compensating events roll the booking back instead of relying on a distributed transaction.

## Services

| Service | Port | Responsibility |
| --- | --- | --- |
| `booking-service` | 3000 | HTTP API. Creates a `PENDING` ticket in MongoDB, starts the saga, and finalizes the ticket as `CONFIRMED` or `CANCELLED`. |
| `payments-service` | 3001 | Consumes payment requests, processes the payment, and either forwards to notification or triggers compensation. |
| `notification-service` | 3002 | Sends the booking notification and reports success, or triggers compensation if sending fails. |

Stack: Node.js, TypeScript, [Hono](https://hono.dev), RabbitMQ (`amqplib`), MongoDB (`mongoose`).

## Saga flow

```
                    POST /book/:id
                          │
                          ▼
                 ┌─────────────────┐   ticket saved as PENDING
                 │ booking-service │
                 └────────┬────────┘
                          │ paymentQueue
                          ▼
                 ┌──────────────────┐
                 │ payments-service │
                 └───┬──────────┬───┘
         payment OK  │          │  payment failed
   notificationQueue │          │  booking.compensationQueue ──► ticket CANCELLED
                     ▼
            ┌──────────────────────┐
            │ notification-service │
            └───┬──────────────┬───┘
     sent OK    │              │  send failed
 book.successQueue             │  payments.compensationQueue
        │                      ▼
        ▼               payments-service (refund)
 ticket CONFIRMED              │ booking.compensationQueue
                               ▼
                        ticket CANCELLED
```

### Queues

| Queue | Producer | Consumer | Meaning |
| --- | --- | --- | --- |
| `paymentQueue` | booking | payments | Charge for a new booking |
| `notificationQueue` | payments | notification | Payment succeeded, notify the user |
| `book.successQueue` | notification | booking | Saga complete, confirm the ticket |
| `payments.compensationQueue` | notification | payments | Undo the payment (refund) |
| `booking.compensationQueue` | payments | booking | Undo the booking (cancel the ticket) |

## Running locally

Prerequisites: Node.js 18+, MongoDB on `localhost:27017`, RabbitMQ on `localhost:5672`.

Start the infrastructure with Docker if you don't have it installed:

```bash
docker run -d --name mongo -p 27017:27017 mongo
docker run -d --name rabbitmq -p 5672:5672 -p 15672:15672 rabbitmq:3-management
```

Start `booking-service` first (it declares most of the queues), then `payments-service`, then `notification-service`, each in its own terminal:

```bash
cd booking-service && npm install && npm run dev
cd payments-service && npm install && npm run dev
cd notification-service && npm install && npm run dev
```

## API

**Create a booking**

```bash
curl -X POST http://localhost:3000/book/123 \
  -H "Content-Type: application/json" \
  -d '{"name": "Surya"}'
```

Returns `202 Accepted`. The booking is processed asynchronously.

**Check booking status**

```bash
curl http://localhost:3000/book-status/123
```

Returns `{ "bookingId": "123", "status": "PENDING" | "CONFIRMED" | "CANCELLED" }`.

## Notes

- The payment outcome is simulated and controlled by the `PAYMENT_SUCCESS` environment variable in `payments-service`:
  - `PAYMENT_SUCCESS=true`: payment succeeds and the booking ends up `CONFIRMED`.
  - unset or any other value: payment fails, the compensation path runs, and the booking ends up `CANCELLED`.

  Set it in `payments-service/.env` (copy `.env.example`), which `npm run dev` and `npm start` load automatically, or pass it inline, e.g. `PAYMENT_SUCCESS=true npm run dev`.
- Notification sending is simulated; plug in an email/SMS provider in `notification-service/src/index.ts`.
- Possible next steps: dead-letter queues, retries with idempotency keys, and moving connection strings into environment variables.
