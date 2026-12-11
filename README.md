# Mini Project with Saga Implementation

A small ticket-booking backend that shows how to use the **Saga pattern** to keep data consistent across several microservices, without one big database transaction.

If you have never heard of a "saga" before, start at [The problem](#the-problem). Every term is explained along the way, and there is a [glossary](#glossary) at the end.

---

## Table of contents

1. [The problem](#the-problem)
2. [The solution: the Saga pattern](#the-solution-the-saga-pattern)
3. [Two types of saga: orchestration vs choreography](#two-types-of-saga-orchestration-vs-choreography)
4. [How this project is built](#how-this-project-is-built)
5. [What happens when you book a ticket](#what-happens-when-you-book-a-ticket)
6. [What happens when something fails](#what-happens-when-something-fails)
7. [The life of a ticket](#the-life-of-a-ticket)
8. [The message queues](#the-message-queues)
9. [Run it on your machine](#run-it-on-your-machine)
10. [Try it out](#try-it-out)
11. [Project structure](#project-structure)
12. [Known limitations and next steps](#known-limitations-and-next-steps)
13. [Glossary](#glossary)

---

## The problem

Booking a ticket takes three steps:

1. **Reserve a seat**
2. **Take the payment**
3. **Send a confirmation** to the customer

In one app with one database you would wrap these in a single transaction: either all three happen, or none do.

In a **microservices** system each step belongs to a different service, and each service has its own data. No single transaction covers all three. So what happens if the seat is reserved but the payment fails? You'd have a seat held for someone who never paid.

```mermaid
flowchart LR
    A["Seat reserved"] --> B{"Payment"}
    B -- "succeeds" --> C["All good"]
    B -- "fails" --> D["Seat is stuck as reserved<br/>but nobody paid"]
    style D fill:#ffe0e0,stroke:#d33
```

## The solution: the Saga pattern

A **saga** splits one big operation into a chain of small local steps. Each step:

- does its own work and saves it in its own service, then
- sends a message so the next service starts its step.

If a step fails, the saga does **not** try to "un-commit" anything. Instead it runs **compensating actions**: new steps that undo the earlier ones. For example, *"cancel the reservation"* undoes *"reserve the seat"*.

> **Real-life analogy:** You book a flight, then a hotel, then a rental car. The car company has no cars left. Nobody rewinds time. You *cancel* the hotel and *cancel* the flight. Those cancellations are compensating actions.

There are two ways to coordinate a saga: **orchestration** and **choreography**. This project uses choreography, but you should know both, because choosing between them is one of the first decisions you make when you design a saga.

## Two types of saga: orchestration vs choreography

Both types do the same job: run the steps in order and run the compensations when something fails. The difference is **who decides what happens next**.

> **Analogy**
> - **Orchestration** is like an **orchestra**. A conductor stands in front and tells each musician when to play. The musicians don't watch each other; they watch the conductor.
> - **Choreography** is like a **group dance**. There is no conductor. Every dancer knows the routine and moves when they see the dancer before them move.

### Orchestrated saga

One extra service, the **orchestrator** (also called the *saga coordinator*), owns the whole workflow. It sends a **command** to each service ("charge this booking"), waits for the **reply**, and decides the next step. The other services don't know a saga exists. They only do their own job and report back.

```mermaid
flowchart TD
    O{{"Saga orchestrator<br/>knows every step"}}
    B["Booking service"]
    P["Payments service"]
    N["Notification service"]

    O -- "step 1: reserve seat" --> B
    B -. "reply: done" .-> O
    O -- "step 2: take payment" --> P
    P -. "reply: done" .-> O
    O -- "step 3: send confirmation" --> N
    N -. "reply: done" .-> O

    style O fill:#e8e0ff,stroke:#63c
```

Every arrow goes **through the centre**. The services never talk to each other.

**Happy path:**

```mermaid
sequenceDiagram
    autonumber
    participant O as Orchestrator
    participant B as Booking
    participant P as Payments
    participant N as Notification

    O->>B: Reserve seat
    B-->>O: Seat reserved
    O->>P: Take payment
    P-->>O: Payment done
    O->>N: Send confirmation
    N-->>O: Sent
    O->>B: Confirm ticket
    Note over O: Saga complete
```

**When the payment fails**, the orchestrator itself decides to undo the earlier step:

```mermaid
sequenceDiagram
    autonumber
    participant O as Orchestrator
    participant B as Booking
    participant P as Payments

    O->>B: Reserve seat
    B-->>O: Seat reserved
    O->>P: Take payment
    P-->>O: Payment FAILED
    Note over O: Orchestrator starts compensation
    O->>B: Cancel seat
    B-->>O: Seat cancelled
    Note over O: Saga rolled back
```

### Choreographed saga (used in this project)

There is **no central service**. Each service listens for **events** and, when it sees the one it cares about, does its work and publishes a new event. The workflow is not written down in one place; it *emerges* from how the services are wired to each other.

```mermaid
flowchart LR
    B["Booking service"]
    P["Payments service"]
    N["Notification service"]

    B -- "booking created" --> P
    P -- "payment done" --> N
    N -- "notification sent" --> B
    P -. "payment failed" .-> B
    N -. "notification failed" .-> P

    style B fill:#e0f0ff,stroke:#36c
    style P fill:#e0f0ff,stroke:#36c
    style N fill:#e0f0ff,stroke:#36c
```

Solid arrows are the normal flow, dotted arrows are compensation. The services pass events **directly to each other** (through RabbitMQ queues), like dancers reacting to each other.

**When the payment fails**, nobody is "in charge". The payments service simply publishes a failure event, and the booking service reacts to it:

```mermaid
sequenceDiagram
    autonumber
    participant B as Booking
    participant P as Payments

    B->>P: event: booking created
    Note over P: Payment fails
    P->>B: event: payment failed
    Note over B: Booking reacts and cancels the seat
```

The full sequence diagrams for this project's choreography are in [What happens when you book a ticket](#what-happens-when-you-book-a-ticket) and [What happens when something fails](#what-happens-when-something-fails).

### Side by side

```mermaid
flowchart TB
    subgraph ORCH["Orchestration: hub and spoke"]
        direction TB
        O{{"Orchestrator"}}
        O1["Booking"]
        O2["Payments"]
        O3["Notification"]
        O <--> O1
        O <--> O2
        O <--> O3
    end

    subgraph CHOR["Choreography: chain of events"]
        direction LR
        C1["Booking"] --> C2["Payments"] --> C3["Notification"]
        C3 --> C1
    end

    style O fill:#e8e0ff,stroke:#63c
```

### The differences

| | **Orchestration** | **Choreography** |
| --- | --- | --- |
| **Who decides the next step?** | The orchestrator | Each service, by reacting to events |
| **How services communicate** | Commands and replies ("do X" / "X done") | Events ("X happened") |
| **Do services know each other?** | No, they only know the orchestrator | Yes, each knows which events to listen for and send |
| **Where is the workflow defined?** | In one place: the orchestrator's code | Spread across all the services |
| **Who triggers compensation?** | The orchestrator | The service that detects the failure publishes an event |
| **Extra component needed** | Yes, the orchestrator service | No, only a message broker |
| **Single point of failure** | The orchestrator (it must be reliable) | None |
| **Easy to see the current state of a saga?** | Yes, the orchestrator tracks it | Harder, you piece it together from events and logs |
| **Adding a new step** | Change the orchestrator only | Change the services around the new step |
| **Risk of cyclic dependencies** | Low | Higher as services are added |
| **Best for** | Many steps, complex branching, long-running workflows | A few steps, simple linear flows |

### Pros and cons

**Orchestration**

- ✅ The whole workflow is readable in one file.
- ✅ Easy to monitor, debug, and add steps or timeouts.
- ✅ Services stay simple and unaware of each other.
- ❌ One more service to build, deploy, and keep highly available.
- ❌ Risk of the orchestrator turning into a "god service" that holds too much business logic.

**Choreography**

- ✅ No central component; services are loosely coupled and independent.
- ✅ Simple to start with for a small number of steps.
- ✅ No single point of failure.
- ❌ Hard to see the whole flow; you have to read every service to understand it.
- ❌ Harder to debug and to answer "what state is booking 123 in right now?"
- ❌ Gets tangled ("event spaghetti") as the number of steps grows.

### Which one should you pick?

```mermaid
flowchart TD
    Q1{"How many steps<br/>in the workflow?"}
    Q1 -- "2 to 4, mostly linear" --> Q2{"Do you need one place<br/>to track and monitor<br/>each saga's state?"}
    Q1 -- "many, or lots of branching" --> ORC["Use orchestration"]
    Q2 -- "no" --> CHO["Use choreography"]
    Q2 -- "yes" --> ORC

    style ORC fill:#e8e0ff,stroke:#63c
    style CHO fill:#e0f0ff,stroke:#36c
```

### Why this project uses choreography

The booking flow has only **three steps in a straight line** (reserve, pay, notify), so choreography keeps things simple: no extra service, just three services and a few RabbitMQ queues. If the flow grew (seat selection, coupons, loyalty points, invoices...), moving to an orchestrator would make it much easier to follow.

## How this project is built

There are three small services, a message broker, and a database.

```mermaid
flowchart LR
    User(["User / client"])

    subgraph Services
        B["Booking service<br/>port 3000"]
        P["Payments service<br/>port 3001"]
        N["Notification service<br/>port 3002"]
    end

    MQ[["RabbitMQ<br/>message broker"]]
    DB[("MongoDB<br/>tickets")]

    User -- "HTTP requests" --> B
    B <--> DB
    B <--> MQ
    P <--> MQ
    N <--> MQ
```

| Service | Port | What it does |
| --- | --- | --- |
| **Booking service** | 3000 | The only service with an HTTP API. It saves tickets in MongoDB, starts the saga, and sets the final ticket status. |
| **Payments service** | 3001 | Takes the payment. On success it hands over to notifications; on failure it starts the undo chain. |
| **Notification service** | 3002 | Sends the confirmation (simulated). On success it tells booking the saga is done; on failure it asks payments to refund. |

**Tech stack:** Node.js, TypeScript, [Hono](https://hono.dev) (web framework), RabbitMQ via `amqplib`, MongoDB via `mongoose`.

**Why a message broker?** The services never call each other directly. They drop messages into named queues, and whoever is listening picks them up. If a service is down for a moment, its messages wait in the queue instead of being lost.

## What happens when you book a ticket

This is the **happy path**: everything works.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant B as Booking service
    participant DB as MongoDB
    participant P as Payments service
    participant N as Notification service

    U->>B: POST /book/123
    B->>DB: Save ticket as PENDING
    B-->>U: 202 Accepted (booking started)
    B->>P: paymentQueue
    Note over P: Payment succeeds
    P->>N: notificationQueue
    Note over N: Confirmation sent
    N->>B: book.successQueue
    B->>DB: Update ticket to CONFIRMED
    U->>B: GET /book-status/123
    B-->>U: status CONFIRMED
```

Note step 3: the user gets an answer **immediately** (`202 Accepted`) while the rest happens in the background. That's why there is a separate endpoint to check the status later.

## What happens when something fails

### Case 1: the payment fails

The seat was already reserved, so the saga has to undo it.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant B as Booking service
    participant DB as MongoDB
    participant P as Payments service

    U->>B: POST /book/123
    B->>DB: Save ticket as PENDING
    B-->>U: 202 Accepted
    B->>P: paymentQueue
    Note over P: Payment fails
    P->>B: booking.compensationQueue
    B->>DB: Update ticket to CANCELLED
```

### Case 2: the payment works, but the notification fails

Now **two** steps must be undone: first refund the payment, then cancel the ticket. Compensations run in **reverse order**.

```mermaid
sequenceDiagram
    autonumber
    participant B as Booking service
    participant DB as MongoDB
    participant P as Payments service
    participant N as Notification service

    B->>P: paymentQueue
    Note over P: Payment succeeds
    P->>N: notificationQueue
    Note over N: Sending fails
    N->>P: payments.compensationQueue
    Note over P: Refund the payment
    P->>B: booking.compensationQueue
    B->>DB: Update ticket to CANCELLED
```

### All paths at a glance

```mermaid
flowchart TD
    Start(["POST /book/:id"]) --> Reserve["Booking: save ticket as PENDING"]
    Reserve --> Pay{"Payments:<br/>payment OK?"}
    Pay -- "yes" --> Notify{"Notification:<br/>sent OK?"}
    Pay -- "no" --> Cancel["Booking: ticket CANCELLED"]
    Notify -- "yes" --> Confirm["Booking: ticket CONFIRMED"]
    Notify -- "no" --> Refund["Payments: refund"]
    Refund --> Cancel

    style Confirm fill:#e0ffe0,stroke:#2a2
    style Cancel fill:#ffe0e0,stroke:#d33
    style Refund fill:#fff4d6,stroke:#c90
```

## The life of a ticket

A ticket always starts as `PENDING` and ends in exactly one final state.

```mermaid
stateDiagram-v2
    [*] --> PENDING: booking created
    PENDING --> CONFIRMED: payment and notification succeeded
    PENDING --> CANCELLED: payment or notification failed
    CONFIRMED --> [*]
    CANCELLED --> [*]
```

## The message queues

Each arrow in the diagrams above is a message in a RabbitMQ queue. Queues are declared `durable` and messages are sent as `persistent`, so they survive a RabbitMQ restart.

| Queue | Sent by | Read by | Meaning |
| --- | --- | --- | --- |
| `paymentQueue` | Booking | Payments | "Please charge for this booking." |
| `notificationQueue` | Payments | Notification | "Payment done, please notify the customer." |
| `book.successQueue` | Notification | Booking | "Everything worked, confirm the ticket." |
| `payments.compensationQueue` | Notification | Payments | "Undo the payment (refund)." |
| `booking.compensationQueue` | Payments | Booking | "Undo the booking (cancel the ticket)." |

Every message carries the same small payload:

```json
{ "id": "123", "name": "Surya", "status": "PENDING" }
```

## Run it on your machine

### 1. Install the prerequisites

- [Node.js](https://nodejs.org) **22.9 or newer** (needed for the optional `.env` loading)
- **MongoDB** on `localhost:27017`
- **RabbitMQ** on `localhost:5672`

The easiest way to get MongoDB and RabbitMQ is [Docker](https://www.docker.com):

```bash
docker run -d --name mongo -p 27017:27017 mongo
docker run -d --name rabbitmq -p 5672:5672 -p 15672:15672 rabbitmq:3-management
```

The second command also starts the RabbitMQ web dashboard at <http://localhost:15672> (login `guest` / `guest`), where you can watch messages move through the queues.

### 2. Choose whether payments succeed

The payment is simulated. You control the result with the `PAYMENT_SUCCESS` setting in `payments-service`:

| `PAYMENT_SUCCESS` | Result |
| --- | --- |
| `true` | Payment succeeds, ticket ends up `CONFIRMED` |
| not set, or anything else | Payment fails, ticket ends up `CANCELLED` |

```bash
cd payments-service
cp .env.example .env      # this file sets PAYMENT_SUCCESS=true
```

You can also set it for one run only: `PAYMENT_SUCCESS=true npm run dev` (on Windows PowerShell: `$env:PAYMENT_SUCCESS="true"; npm run dev`).

### 3. Start the services

Open **three terminals** and start them **in this order**, because each one creates queues that the next one listens to:

```bash
# Terminal 1
cd booking-service && npm install && npm run dev

# Terminal 2
cd payments-service && npm install && npm run dev

# Terminal 3
cd notification-service && npm install && npm run dev
```

Each terminal should print `Connected to RabbitMQ` and `Server is running on http://localhost:<port>`.

## Try it out

**Book a ticket** with booking ID `123`:

```bash
curl -X POST http://localhost:3000/book/123 \
  -H "Content-Type: application/json" \
  -d '{"name": "Surya"}'
```

Response (`202 Accepted`):

```json
{
  "message": "Booking initiated",
  "bookingDetails": { "id": "123", "name": "Surya", "status": "PENDING" }
}
```

**Check the status** a moment later:

```bash
curl http://localhost:3000/book-status/123
```

```json
{ "bookingId": "123", "status": "CONFIRMED" }
```

With `PAYMENT_SUCCESS=true` you'll see `CONFIRMED`. Without it, you'll see `CANCELLED`, and the terminal logs show the compensation running. An unknown booking ID returns `404`.

**What to watch in the logs** (happy path):

```
booking       Booking created with ID: 123
payments      Processing payment for booking ID: 123
payments      Payment successful for booking ID: 123
notification  Sending notification for booking ID: 123
booking       Booking successful for booking ID: 123
booking       Booking with ID: 123 has been confirmed
```

## Project structure

```
.
├── booking-service/
│   └── src/
│       ├── index.ts                 HTTP API + listens for success/compensation
│       ├── models/ticket.model.ts   Ticket schema (MongoDB)
│       └── config/
│           ├── db.config.ts         MongoDB connection
│           └── rabitmq.config.ts    RabbitMQ connection + queue setup
├── payments-service/
│   ├── .env.example                 PAYMENT_SUCCESS setting
│   └── src/
│       ├── index.ts                 Payment + refund logic
│       └── config/rabitmq.config.ts
└── notification-service/
    └── src/
        ├── index.ts                 Notification logic
        └── config/rabitmq.config.ts
```

## Known limitations and next steps

This is a learning project, so some production concerns are left out on purpose:

- **Simulated work:** payments and notifications don't call real providers.
- **No dead-letter queue:** a message that keeps failing isn't moved aside for inspection.
- **No retries or idempotency:** if a message is delivered twice, it is processed twice.
- **Hard-coded connections:** MongoDB and RabbitMQ addresses are fixed to `localhost` instead of coming from environment variables.

Good next steps: add a dead-letter queue, make each handler idempotent, read connection strings from `.env`, and add a `docker-compose.yml` to start everything with one command.

## Glossary

| Term | Meaning |
| --- | --- |
| **Microservice** | A small, independent service that owns one part of the system and its own data. |
| **Transaction** | A group of database changes that either all happen or none happen. |
| **Saga** | A sequence of local transactions across services, with compensating actions to undo them if a later step fails. |
| **Compensating action** | A step that reverses an earlier step, like a refund reverses a payment. |
| **Choreography** | Saga style where services react to each other's events, with no central coordinator. Used in this project. |
| **Orchestration** | Saga style where one central service tells the others what to do. |
| **Message broker** | Software (here RabbitMQ) that receives messages from one service and delivers them to another. |
| **Queue** | A named line of messages waiting to be processed, first in first out. |
| **Durable / persistent** | Settings that make queues and messages survive a broker restart. |
| **Ack (acknowledge)** | A service telling RabbitMQ "I've handled this message, you can delete it." |
| **202 Accepted** | HTTP status meaning "request received, still being processed." |
