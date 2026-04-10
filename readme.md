# EAI Capstone — Orchestrated Enterprise Application Integration System

## How to Run

### Prerequisites
- Docker Desktop installed and running
- Git

### Start

```bash
git clone <your-repo-url>
cd practice-04-capstone
cp .env.example .env
docker compose up -d --build
# Wait ~25 seconds for all services to initialise
```

### Verify all services are healthy

```bash
curl http://localhost:1880/health     # Node-RED
curl http://localhost:3001/health     # Order Service
curl http://localhost:3002/health     # Payment Service
curl http://localhost:3003/health     # Inventory Service
curl http://localhost:3004/health     # Notification Service
```

### Send test orders

```bash
# Standard web order (JSON)
curl -s -X POST http://localhost:1880/order \
  -H "Content-Type: application/json" \
  -d @test-data/web-order.json

# Mobile / express order (flat JSON)
curl -s -X POST http://localhost:1880/order \
  -H "Content-Type: application/json" \
  -d @test-data/mobile-order.json

# B2B order (XML)
curl -s -X POST http://localhost:1880/order \
  -H "Content-Type: text/xml" \
  -d @test-data/b2b-order.xml
```

### Stop

```bash
docker compose down

# Also clear all volumes:
docker compose down -v
```

---

## Architecture Decision — Integration Entry Point

**Option A** was chosen: Node-RED serves as the single entry point for all client orders. When a client POSTs to `/order`, Node-RED generates a `correlationId`, applies the Content-Based Router to detect and normalise the incoming format, persists the canonical order via the Order Service, and then sequentially orchestrates Payment, Inventory, and Notification. This approach fully decouples clients from business services — the client is unaware of which services fulfil an order, and introducing a new downstream service requires no client changes. The Order Service functions purely as a persistence boundary, not an orchestrator, which keeps separation of concerns explicit and makes the entire integration topology visible inside a single Node-RED flow.

---

## Architecture Diagrams

### 1. System Context Diagram

```mermaid
graph TD
    Client([Client])

    subgraph IL[Integration Layer — Node-RED :1880]
        NR[Orchestration Flow]
        CBR[Content-Based Router]
        DLC[Dead Letter Channel]
    end

    subgraph SVC[Business Services]
        OS[Order Service\n:3001]
        PS[Payment Service\n:3002]
        IS[Inventory Service\n:3003]
        NS[Notification Service\n:3004]
    end

    Client -->|POST /order  HTTP/JSON or XML| NR
    NR --> CBR
    CBR -->|canonical order| OS
    NR -->|POST /payment/authorize| PS
    NR -->|POST /inventory/reserve| IS
    NR -->|POST /notification/send| NS
    NR -->|unrecoverable failure| DLC

    PS -->|POST /payment/refund  compensation| NR
    IS -->|POST /inventory/release  compensation| NR
```

### 2. Integration Architecture Diagram

```mermaid
flowchart TD
    A([Client POST /order]) --> B[HTTP-in node\nPOST /order]
    B --> C[Init\ngenerate correlationId\ninit trace array]
    C --> D{Content-Based\nRouter}

    D -->|Content-Type: text/xml| E1[XML parser]
    D -->|source: mobile-app\nor orderType: express| E2[Mobile transform]
    D -->|default| E3[Web transform]

    E1 --> F[B2B → canonical\nMessage Translator]
    E2 --> G[Mobile → canonical\nMessage Translator]
    E3 --> H[Web → canonical\nMessage Translator]

    F & G & H --> I[POST /orders\nOrder Service\nIdempotent Receiver]

    I --> J[POST /payment/authorize\nCorrelation ID in header + body]
    J --> K{statusCode\n422?}

    K -->|yes — rejected| L[Build failed response\nno compensation needed]
    K -->|no — authorized| M[POST /inventory/reserve\nCorrelation ID in header + body]

    M --> N{statusCode\n422?}
    N -->|yes — unavailable| O[Compensation:\nPOST /payment/refund]
    O --> P[Build compensated response\ntrace: compensation:payment-refund]
    N -->|no — reserved| Q[POST /notification/send]

    Q --> R{statusCode\n≥ 400?}
    R -->|yes — failed| S[Compensation step 1:\nPOST /inventory/release]
    S --> T[Compensation step 2:\nPOST /payment/refund]
    T --> U[Build compensated response\ntrace: inventory-release + payment-refund]
    R -->|no — sent| V[Build completed response]

    L & P & U & V --> W[HTTP response\norderId, correlationId, status, trace]

    subgraph EH[Error Handling Tab]
        X[Catch node\nall tabs] --> Y[Dead Letter Channel\nstore in global dlc]
        Y --> Z[HTTP 500 response]
    end
```

### 3. Orchestration Flow — Success and Compensation Paths

```mermaid
sequenceDiagram
    participant C  as Client
    participant NR as Node-RED
    participant OS as Order Service
    participant PS as Payment Service
    participant IS as Inventory Service
    participant NS as Notification Service

    C  ->>  NR: POST /order {payload}
    Note over NR: Generate correlationId<br/>Apply Content-Based Router<br/>Transform to canonical schema

    NR ->>  OS: POST /orders {canonical, correlationId}
    OS -->> NR: {orderId, correlationId, status:"received"}

    NR ->>  PS: POST /payment/authorize {orderId, correlationId, amount}
    alt Payment authorized
        PS -->> NR: 200 {status:"authorized", transactionId}
        NR ->>  IS: POST /inventory/reserve {orderId, correlationId, items}
        alt Stock reserved
            IS -->> NR: 200 {status:"reserved", reservationId}
            NR ->>  NS: POST /notification/send {orderId, correlationId}
            alt Notification sent
                NS -->> NR: 200 {status:"sent"}
                NR -->> C: {status:"completed", trace:[payment✓, inventory✓, notification✓]}
            else Notification failed — full compensation
                NS -->> NR: 4xx / 5xx
                Note over NR: Compensation — reverse order
                NR ->>  IS: POST /inventory/release {reservationId, correlationId}
                IS -->> NR: 200 {status:"released"}
                NR ->>  PS: POST /payment/refund {transactionId, correlationId}
                PS -->> NR: 200 {status:"refunded"}
                NR -->> C: {status:"compensated", trace:[..., inventory-release✓, payment-refund✓]}
            end
        else Stock unavailable — partial compensation
            IS -->> NR: 422 {status:"unavailable"}
            NR ->>  PS: POST /payment/refund {transactionId, correlationId}
            PS -->> NR: 200 {status:"refunded"}
            NR -->> C: {status:"compensated", trace:[..., compensation:payment-refund✓]}
        end
    else Payment rejected — no compensation needed
        PS -->> NR: 422 {status:"rejected"}
        NR -->> C: {status:"failed", trace:[payment:rejected]}
    end
```

---

## EIP Pattern Mapping

| Pattern | Problem It Solves | Where Applied | Why Chosen |
|---|---|---|---|
| Content-Based Router | Orders arrive in three formats (web JSON, mobile flat JSON, B2B XML); each requires a different normalisation path before orchestration can proceed | Node-RED — `function` node after HTTP-in; inspects `Content-Type` header and `payload.source` field; routes to one of three transform branches | Decouples input format from orchestration logic; adding a new format requires only a new transform branch, with zero changes to downstream services |
| Correlation Identifier | Four independent services process the same order with no shared state; responses must be matched back to their originating request, including across concurrent orders | Generated once via `crypto.randomUUID()` at the Node-RED entry point; passed as `correlationId` in every request body and as `X-Correlation-Id` header; echoed back in every service response | Without a stable identifier, concurrent orders cannot be distinguished and the trace array cannot be assembled correctly; it also enables the DLC to log which order failed |
| Dead Letter Channel | Messages that cause unrecoverable errors (network timeout, unexpected exception) must not be silently dropped; they require a safe holding area for operator inspection | Node-RED `catch` node (scope: all tabs) → `Dead Letter Channel` function node → stored in global `dlc` context array → exposed via `GET /admin/dlc` | Prevents silent data loss on integration failures; gives the grading instructor (and operator) a single endpoint to inspect all failed messages with their `correlationId` and error reason |
| Message Translator / Canonical Data Model | Web orders use `customer_id`, mobile orders use `cid`, B2B XML uses `<BuyerID>`; downstream services (Payment, Inventory, Notification) must receive one consistent schema | Three separate transform `function` nodes (one per input format), each producing the canonical schema defined in `canonical-schema.json`; all three paths converge before the Order Service call | Loose coupling: downstream services are written against one schema; adding a new input format requires only a new translator node, not changes to any business service |

---

## Failure Analysis

### Scenario 1 — Payment Rejection

**Setup:**

```bash
# In docker-compose.yml, set:
#   PAYMENT_FAIL_MODE: always
# Then restart:
docker compose up -d payment-service
```

**What fails:** `POST /payment/authorize` returns HTTP 422 `{status:"rejected"}`.

**System reaction:**
1. Node-RED receives the 422 response from the payment step.
2. The Switch node detects `statusCode === 422` and routes to the failure branch.
3. Inventory and Notification services are never contacted.
4. No compensation is required because no resources were committed.

**Final state:**
```json
{
  "status": "failed",
  "trace": [{ "step": "payment", "status": "rejected" }]
}
```

**Verification:**
```bash
# Inventory admin log must be empty — reserve was never called
curl http://localhost:3003/admin/logs
# Expected: []

# Restore normal mode
# Set PAYMENT_FAIL_MODE: never in docker-compose.yml, then:
docker compose up -d payment-service
```

---

### Scenario 2 — Inventory Unavailable (compensation triggered)

**Setup:**

```bash
# In docker-compose.yml, set:
#   INVENTORY_FAIL_MODE: always
# Then restart:
docker compose up -d inventory-service
```

**What fails:** Payment authorises successfully, then `POST /inventory/reserve` returns HTTP 422 `{status:"unavailable"}`.

**System reaction:**
1. Node-RED receives 200 from payment — `transactionId` is stored on `msg`.
2. Node-RED receives 422 from inventory — routes to compensation branch.
3. `POST /payment/refund` is called with the stored `transactionId` and `correlationId`.
4. Notification is never contacted.

**Final state:**
```json
{
  "status": "compensated",
  "trace": [
    { "step": "payment",                      "status": "success"  },
    { "step": "inventory",                    "status": "unavailable" },
    { "step": "compensation:payment-refund",  "status": "success"  }
  ]
}
```

**Verification:**
```bash
# Payment admin log should show authorize AND refund calls
curl http://localhost:3002/admin/logs
# Expected: two entries — /payment/authorize and /payment/refund, same correlationId

# Notification admin log must be empty
curl http://localhost:3004/admin/logs
# Expected: []

# Restore normal mode
# Set INVENTORY_FAIL_MODE: never in docker-compose.yml, then:
docker compose up -d inventory-service
```

---

## AI Usage Disclosure

AI tools (Claude) were used to assist with the following parts of this project:

- Generating the initial implementations of `order-service/server.js`, `payment-service/server.js`, and `inventory-service/server.js` from the provided TODO scaffolds.
- Generating partially the `flows.json` orchestration, including the compensation paths, Dead Letter Channel catch handler, and Admin tab endpoints.
- Drafting the README architecture decision paragraph, pattern mapping table entries, and failure analysis sections.

All generated code was reviewed and understood before inclusion. Specific items verified and confirmed correct:

- Compensation ordering: confirmed that the notification-failure path releases inventory **before** refunding payment (reverse order of committed steps).
- `correlationId` propagation: confirmed it is generated exactly once at the Node-RED entry point and passed through every downstream call — never regenerated inside a service.
- Docker networking: confirmed all internal URLs use Docker service names (`http://payment-service:3002`) and not `localhost`.
- The `statusCode` switch condition in Node-RED uses numeric comparison on `msg.statusCode` (the value set by the `http request` node), not string comparison on `msg.payload.status`, which would silently pass even on 422 responses if the payload field were missing.