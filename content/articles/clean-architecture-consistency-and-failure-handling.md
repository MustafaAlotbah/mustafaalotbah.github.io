
A customer clicks Pay. Our backend asks Stripe for the money, and Stripe takes it. Before the answer of that request is back in our process, Stripe also sends a webhook that says the payment succeeded. The webhook is quick, it marks the order as paid and saves it. Then the original request gets its answer, which says the payment is still processing. It marks the order as pending and saves it as well. The order now says pending, the money is ours, and the customer sees a spinner that never ends.

Nothing in this story is unusual. Webhooks and answers travel on different connections, and nobody promises which arrives first. Networks drop answers, processes restart, and customers click twice. The store of the first part handles none of this, and its structure was never meant to. Ports and adapters decide *where* code lives. They do not decide whether the code is correct.

This part takes the same store and makes its payment safe. We look at where the first version breaks, then fix it one failure at a time, with payment attempts, answers that come later, conditional saves and a job that settles what is left open. Each fix lands in a particular place of the structure from the first part. Most of it is business logic in the domain and the use cases, and the adapters each gain one technical piece. At the end we list what the code still cannot promise.

## Failure Modes of the First Version

The use case of the first part found the order, charged its total, recorded the answer and saved the order. Four things go wrong with it.

- **It charges before it checks.** The rule "a paid order is not paid again" lives in `markPaid`, which runs *after* the charge. A customer who clicks Pay twice is charged twice, and only then does the order refuse.
- **A declined order is a dead end.** After one refused card, the order cannot be paid with another.
- **A lost answer loses the payment.** If Stripe takes the money and the answer never reaches us, the order still says `PLACED`, and the next click charges again.
- **The last writer wins.** The webhook and the request each read the order, change it and save it. Whichever saves last overwrites the other, which is the story above.

None of these is a Stripe problem or a Firestore problem. They are problems of the business, a payment that must happen once, and so the fixes belong in the middle of the structure.

## Payment Attempts

The fixes start from one idea. **A payment attempt is recorded before any money moves, and every answer names the attempt it belongs to.** The order gets the life of its payment as methods, and two more fields. One is the key of the current attempt and the other is the version, which we need later.

The first method starts an attempt.

```java
/**
 * Starts an attempt to pay, before any money moves: refused for an order that is paid or being paid.
 * Returns the attempt's key, which every answer about this attempt must carry.
 */
public String startPayment() {
    requireStatus(OrderStatus.PLACED, OrderStatus.PAYMENT_DECLINED);
    status = OrderStatus.PAYMENT_STARTED;
    attemptKey = UUID.randomUUID().toString();
    paymentReference = null;
    return attemptKey;
}
```

A paid order, or one whose payment is under way, refuses to start another. A declined order may start a new attempt, so the dead end is gone. The three answers name their attempt.

```java
/** The money is ours. Told twice (the answer and the webhook), the second time changes nothing. */
public void paid(String attempt, PaymentReference reference) {
    if (!attempt.equals(attemptKey) || status == OrderStatus.PAID) return;
    requireStatus(OrderStatus.PAYMENT_STARTED, OrderStatus.PAYMENT_PENDING);
    status = OrderStatus.PAID;
    paymentReference = reference;
}

/** Decided later. Ignored when the final answer came first. */
public void pending(String attempt, PaymentReference reference) {
    if (!attempt.equals(attemptKey) || status != OrderStatus.PAYMENT_STARTED) return;
    status = OrderStatus.PAYMENT_PENDING;
    paymentReference = reference;
}

/** Refused: the order may be paid again, with another attempt. */
public void declined(String attempt) {
    if (!attempt.equals(attemptKey) || status == OrderStatus.PAYMENT_DECLINED) return;
    requireStatus(OrderStatus.PAYMENT_STARTED, OrderStatus.PAYMENT_PENDING);
    status = OrderStatus.PAYMENT_DECLINED;
}
```

Each answer is *idempotent*. Told twice, as it will be when both the webhook and the request bring it, the second time changes nothing. `pending` does nothing once a final answer is in, which settles the race of the opening. And an answer about another attempt is ignored, because it is not about the payment the order is waiting for.

`requireStatus` throws `OrderStatusConflict`, an exception of the domain, rather than a generic `IllegalStateException`. The REST adapter can then tell "this order cannot be paid" (409) from "the database is down" (500). The rule used throughout is that **expected outcomes are values** (a `PaymentResult`), and **a broken rule or a broken world is an exception**.

The attempt key goes to the provider with the request, as `PaymentRequest(order, amount, paymentMethodToken, attemptKey)`. Stripe and most providers accept an *idempotency key*. A request repeated with the same key is not executed again, and the provider returns the first answer \citep{stripeidempotency}. The key must name the *attempt*, not the order. A second card is a new attempt with a new key, while a retry of the same attempt after a timeout sends the same key and cannot charge twice.

## Asynchronous Outcomes and Webhooks

Not every payment is decided while we wait. A customer may have to confirm in their bank's app, as with 3-D Secure, and a bank transfer settles after days. The first part had one answer for both, `Pending`. They differ in what the customer sees. Either the customer must do something now, and the browser needs to know what, or there is nothing to do but wait.

```java
package store.application;

// imports left out

/** How a payment ended, or where it stands, in the store's words rather than a provider's. */
public sealed interface PaymentResult {

    /** The money is ours. */
    record Approved(PaymentReference reference) implements PaymentResult {}

    /** The customer must confirm (3-D Secure, a bank app); the browser needs the step to show. */
    record ActionRequired(PaymentReference reference, String customerStep) implements PaymentResult {}

    /** The provider is still working on it; the answer comes later. */
    record Processing(PaymentReference reference) implements PaymentResult {}

    /** The provider refused: no money moved. */
    record Declined(String reason) implements PaymentResult {}
}
```

The reference became a value object of the domain, `PaymentReference(String provider, String id)`, because once there are two providers, a refund must know which one to ask.

The final answer of a pending payment comes as a webhook. Receiving it is a second use case, as plain as the first.

```java
package store.application;

// imports left out

/** The use case for an answer that comes later: the provider tells us how an attempt ended. */
public final class RecordPaymentOutcome {

    private static final int TRIES = 3;

    private final OrderRepository orders;

    public RecordPaymentOutcome(OrderRepository orders) {
        this.orders = orders;
    }

    public void succeeded(OrderId id, String attempt, PaymentReference reference) {
        record(id, order -> order.paid(attempt, reference));
    }

    public void failed(OrderId id, String attempt) {
        record(id, order -> order.declined(attempt));
    }

    private void record(OrderId id, Consumer<Order> outcome) {
        for (int i = 0; i < TRIES; i++) {
            Order order = orders.find(id).orElseThrow(() -> new UnknownOrder(id));
            outcome.accept(order);
            try {
                orders.save(order);
                return;
            } catch (ConcurrentOrderUpdate e) {
                // someone saved in between: read again
            }
        }
        throw new ConcurrentOrderUpdate(id); // the webhook answers with an error, and Stripe sends it again
    }
}
```

The loop is there for the race. If the request saves the order between our read and our save, the save is refused (we come to how in a moment), and we read the order again and apply the same answer to it. After three refusals the use case gives up with an exception, the webhook answers with an error, and Stripe delivers the event again later. Stripe retries a failed delivery for up to three days in live mode \citep{stripewebhooks}.

The webhook itself is an adapter. It speaks Stripe, so it lives in the Stripe adapter module, next to the gateway.

```java
package store.payment.stripe;

// imports left out

/** A second driving adapter: Stripe tells us how a payment ended. Anything but 2xx makes it retry. */
@Path("/webhooks/stripe")
public class StripeWebhookResource {

    private final RecordPaymentOutcome outcomes;
    private final String secret;

    public StripeWebhookResource(RecordPaymentOutcome outcomes,
                                 @ConfigProperty(name = "stripe.webhook-secret") String secret) {
        this.outcomes = outcomes;
        this.secret = secret;
    }

    @POST
    public Response receive(String payload, @HeaderParam("Stripe-Signature") String signature) {
        Event event;
        try {
            event = Webhook.constructEvent(payload, signature, secret);
        } catch (SignatureVerificationException e) {
            return Response.status(Response.Status.BAD_REQUEST).build(); // not from Stripe
        }
        if (event.getDataObjectDeserializer().getObject().orElse(null) instanceof PaymentIntent intent) {
            OrderId order = new OrderId(intent.getMetadata().get("order"));
            String attempt = intent.getMetadata().get("attempt");
            switch (event.getType()) {
                case "payment_intent.succeeded" ->
                        outcomes.succeeded(order, attempt, new PaymentReference("stripe", intent.getId()));
                case "payment_intent.payment_failed" -> outcomes.failed(order, attempt);
                default -> { } // events we do not use
            }
        }
        return Response.ok().build();
    }
}
```

It does three things. It checks the signature, so that a request that merely claims to come from Stripe is refused. It reads the order and the attempt from the metadata, which the gateway set when it created the payment. And it translates two event types into calls of the use case. Everything else is acknowledged and ignored. In the terms of the first part, the webhook is a *driving* adapter like the REST endpoint, and it reaches the orders only through `RecordPaymentOutcome`. The Stripe module cannot import the Firestore adapter, and the build refuses it as shown in the first part.

The gateway changed in two lines. It sends the attempt as metadata and as the idempotency key.

```java
@Override
public PaymentResult charge(PaymentRequest request) {
    PaymentIntentCreateParams params = PaymentIntentCreateParams.builder()
            .setAmount(request.amount().minorUnits())
            .setCurrency(request.amount().currency().getCurrencyCode().toLowerCase(Locale.ROOT))
            .setPaymentMethod(request.paymentMethodToken())
            .setConfirm(true)
            .setReturnUrl(returnUrl)
            .putMetadata("order", request.order().value())
            .putMetadata("attempt", request.attemptKey())
            .build();
    RequestOptions options = RequestOptions.builder().setIdempotencyKey(request.attemptKey()).build();
    try {
        PaymentIntent intent = stripe.v1().paymentIntents().create(params, options);
        PaymentReference reference = new PaymentReference("stripe", intent.getId());
        return switch (intent.getStatus()) {
            case "succeeded" -> new PaymentResult.Approved(reference);
            case "requires_action" -> new PaymentResult.ActionRequired(reference, intent.getClientSecret());
            case "processing" -> new PaymentResult.Processing(reference);
            case "requires_payment_method", "canceled" -> new PaymentResult.Declined(intent.getStatus());
            default -> throw new IllegalStateException("unexpected PaymentIntent status " + intent.getStatus());
        };
    } catch (CardException e) {
        return new PaymentResult.Declined(e.getDeclineCode() != null ? e.getDeclineCode() : e.getCode());
    } catch (ApiConnectionException | ApiException e) {
        // no answer, rate-limited or a failure on Stripe's side: we do not know what happened
        throw new PaymentUnavailable("Stripe did not answer", e);
    } catch (StripeException e) {
        // a bad request, a wrong key, a reused attempt key: our mistake, and retrying will not help
        throw new IllegalStateException("Stripe refused the request", e);
    }
}
```

## Reporting the Stored State

The use case now records the attempt first. After the charge it reads the order again, because the webhook may have been faster than the answer.

```java
public Payment pay(OrderId id, String paymentMethodToken) {
    Order order = orders.find(id).orElseThrow(() -> new UnknownOrder(id));
    String attempt = order.startPayment(); // refuses a paid order before any money moves
    orders.save(order);                    // the attempt is on record before we call out

    PaymentResult answer = payments.charge(new PaymentRequest(id, order.total(), paymentMethodToken, attempt));

    // Record the answer on the order as it is now: the webhook may have been faster. A conflict
    // reads the order again and applies the same answer again; it never charges again.
    for (int i = 0; i < TRIES; i++) {
        Order current = orders.find(id).orElseThrow(() -> new UnknownOrder(id));
        switch (answer) {
            case PaymentResult.Approved approved -> current.paid(attempt, approved.reference());
            case PaymentResult.ActionRequired action -> current.pending(attempt, action.reference());
            case PaymentResult.Processing processing -> current.pending(attempt, processing.reference());
            case PaymentResult.Declined declined -> current.declined(attempt);
        }
        try {
            orders.save(current);
            return new Payment(current.status(), answer);
        } catch (ConcurrentOrderUpdate e) {
            // someone saved in between: read again
        }
    }
    throw new ConcurrentOrderUpdate(id);
}
```

There is one more change, and it is easy to miss. The first version returned the answer of the provider. In the race of the opening that answer is `Processing`, while the order is already `PAID`. A customer told "processing" about a paid order sees the spinner that never ends. So the use case returns what it stored, together with the answer.

```java
package store.application;

// imports left out

/**
 * What paying ended in: the order's status as stored (the store's word, which a faster webhook may
 * already have settled) and the provider's answer (what the browser may still need, such as the step
 * the customer must confirm).
 */
public record Payment(OrderStatus status, PaymentResult answer) {}
```

The REST adapter answers from the status of the order. The answer of the provider rides along, because the browser needs the step of `ActionRequired` to show the confirmation of the bank.

```java
@POST
public Response pay(@PathParam("id") String id, PayRequest body) {
    try {
        Payment payment = payForOrder.pay(new OrderId(id), body.paymentMethod());
        return switch (payment.status()) {
            case PAID -> Response.ok(payment).build();
            case PAYMENT_DECLINED -> Response.status(402).entity(payment).build();
            case PLACED, PAYMENT_STARTED, PAYMENT_PENDING -> Response.accepted(payment).build();
        };
    } catch (UnknownOrder e) {
        return Response.status(Response.Status.NOT_FOUND).build();
    } catch (OrderStatusConflict | ConcurrentOrderUpdate e) {
        return Response.status(Response.Status.CONFLICT).entity(e.getMessage()).build();
    } catch (PaymentUnavailable e) {
        return Response.status(Response.Status.SERVICE_UNAVAILABLE).build();
    }
}
```

## Concurrent Updates and Optimistic Locking

The loops above rely on a save that refuses to overwrite. Without it, two copies of the same order are in memory, and whichever is saved last silently replaces the other. This is the *lost update* \citep{kleppmann2017}. The usual remedy is *optimistic locking* \citep{fowler2002}. The order remembers its version when it is read, and a save succeeds only if nobody has saved it in the meantime. The contract of the repository says so.

```java
package store.domain;

// imports left out

/** Where orders are kept, as the domain sees it: a collection of orders, not a database. */
public interface OrderRepository {

    Optional<Order> find(OrderId id);

    /**
     * Saves the whole order at once, if nobody saved it since it was read.
     *
     * @throws ConcurrentOrderUpdate when someone did: read it again
     */
    void save(Order order);
}
```

The contract is in the domain, and each adapter keeps it with the tools of its database. Firestore reads the stored version inside a transaction and refuses when it has moved on.

```java
@Override
public void save(Order order) {
    DocumentReference document = orders.document(order.id().value());
    await(firestore.runTransaction(transaction -> {
        DocumentSnapshot stored = transaction.get(document).get();
        long version = stored.exists() ? stored.getLong("version") : 0;
        if (version != order.version()) throw new ConcurrentOrderUpdate(order.id());
        transaction.set(document, toDocument(order, version + 1));
        return null;
    }));
}
```

PostgreSQL does the same with a condition on the update. When no row matches, someone else was faster.

```java
private static void update(Connection connection, Order order) throws SQLException {
    try (PreparedStatement update = connection.prepareStatement("""
            UPDATE orders
            SET status = ?, attempt_key = ?, payment_provider = ?, payment_id = ?, version = version + 1
            WHERE id = ? AND version = ?""")) {
        setPayment(update, order);
        update.setString(5, order.id().value());
        update.setLong(6, order.version());
        if (update.executeUpdate() == 0) throw new ConcurrentOrderUpdate(order.id());
    }
}
```

A new order is inserted with `ON CONFLICT (id) DO NOTHING`, so two inserts of the same order cannot both succeed either. The use cases never see how. They catch `ConcurrentOrderUpdate`, a type of the domain, and read again.

## Limits and Reconciliation

With attempts, idempotency keys and conditional saves, most failures have an answer. A few remain, and a payment system should say so rather than hide them.

- **A crash before the call.** If the process dies after saving the attempt and before calling Stripe, the order stays in `PAYMENT_STARTED`, no money moved, and no webhook will ever come. The order cannot start another attempt, so the customer is stuck.
- **An answer that never comes.** When the gateway throws `PaymentUnavailable`, we do not know whether the money moved. The order stays in `PAYMENT_STARTED` and waits for the webhook. If the request never reached Stripe, that is the same stuck order.
- **Keys do not last forever.** Stripe may remove an idempotency key once it is at least 24 hours old \citep{stripeidempotency}. A retry of the same attempt after that is a new payment.
- **An answer about an old attempt.** The order ignores answers that do not name its current attempt. If such an answer says the money was taken, the money was taken, and the order does not know.

All four call for the same piece, which the code of this article leaves out. A *reconciliation job* runs every few minutes, finds orders whose attempt has been open longer than some limit, and asks the provider what became of it. An attempt the provider never saw is closed so that the customer can pay again, and a success the order missed is recorded or refunded. Successes for old attempts reach the same job, because the webhook logs them instead of dropping them silently. The job is a third use case with the same ports. It needs one new method on the payment port, to ask about an attempt, and every provider must implement it.

None of this is architecture. The structure tells us where the job lives and keeps Stripe out of its rules. It does not tell us that the job is needed. That knowledge comes from thinking through each failure, and from the documentation of the provider.

## Responsibilities by Layer

The mechanisms are spread over the layers, and each layer holds the part it can know about.

| Failure | Mechanism | Where it lives |
| --- | --- | --- |
| Paying a paid order | `startPayment` refuses before any money moves | Domain |
| Second card after a refusal | A declined order may start a new attempt | Domain |
| Retry after a timeout | The attempt key as idempotency key | Application names it, Stripe adapter sends it |
| Webhook before the answer | Idempotent answers, `pending` ignored after a final one | Domain |
| Two saves at once | Version check on save, read again and retry | Repository contract in the domain, checks in the adapters, retries in the use cases |
| Customer sees a stale answer | `pay` returns the stored status | Application, REST adapter |
| Forged webhook | Signature check | Stripe adapter |
| Lost or stuck attempts | Reconciliation job | A use case not shown here |

## Testing Race Conditions

The race of the opening is hard to reproduce against Stripe and easy to reproduce against a port. The payment gateway in the test runs the webhook *inside* the charge, before it returns its answer.

```java
@Test
void theWebhookArrivingFirstIsNotOverwrittenByTheAnswer() {
    place(1);
    PaymentGateway webhookFirst = request -> {
        charged.add(request);
        new RecordPaymentOutcome(orders).succeeded(id, request.attemptKey(), stripe("pi_1"));
        return new PaymentResult.Processing(stripe("pi_1"));
    };
    Payment payment = new PayForOrder(orders, webhookFirst).pay(id, "token");

    assertEquals(OrderStatus.PAID, orders.find(id).orElseThrow().status());
    assertEquals(OrderStatus.PAID, payment.status()); // the customer is told what is stored
}
```

The repository of the tests is a map that keeps the version check, so the conditional save is exercised as well. A second test loses the answer altogether and lets the webhook settle the attempt.

```java
@Test
void theWebhookSettlesAnAttemptWhoseAnswerWasLost() {
    place(1);
    PaymentGateway timingOut = request -> {
        charged.add(request);
        throw new PaymentUnavailable("no answer", null);
    };
    assertThrows(PaymentUnavailable.class, () -> new PayForOrder(orders, timingOut).pay(id, "token"));
    assertEquals(OrderStatus.PAYMENT_STARTED, orders.find(id).orElseThrow().status());

    new RecordPaymentOutcome(orders).succeeded(id, charged.getFirst().attemptKey(), stripe("pi_1"));

    assertEquals(OrderStatus.PAID, orders.find(id).orElseThrow().status());
}
```

Together with tests for paying a paid order and paying again after a refusal, these run in milliseconds, without a network and without a database. They test the rules. Whether Firestore really refuses a stale save is a question for a test of the adapter, against the Firestore emulator.

## Trade-offs

The domain of the first part depended on nothing we might replace, and that is still true. It is less pure than it was, though.

**The version is a persistence concern.** The order carries a `version` that the domain never changes and only the repositories read. It could live in the adapters, in a map from loaded orders to their versions, at the cost of a repository that remembers what it handed out. Many teams keep it on the aggregate, as Vernon does \citep{vernon2013}, and so do we.

**Idempotency is a property of the provider.** The port says nothing about idempotency keys, but the design relies on them. A provider without them needs its adapter to remember attempts itself, which means a store of its own. The port hides the mechanism, and it cannot hide whether the guarantee exists.

**Retries are a policy.** Three tries is a number we picked. A busy order could need more, and a webhook that keeps failing needs an alert, not more tries.

## Summary

- Ports and adapters keep the rules in one place. Correct payments need those rules to know about attempts, idempotency, races and crashes.
- An attempt is recorded before money moves, and every answer names its attempt. This refuses double charges, allows a second card and makes answers idempotent.
- The attempt key doubles as the idempotency key at the provider, so a retry after a timeout does not charge again.
- The webhook is a driving adapter in the provider's module, and it reaches the orders only through a use case.
- Saves are conditional on the version, and the use cases read again on a conflict.
- The use case returns the status it stored, not the answer of the provider.
- What remains open (a crash before the call, expired keys, answers for old attempts) needs a reconciliation job that asks the provider.

```bibtex
@book{vernon2013,
  author    = {Vernon, Vaughn},
  title     = {Implementing Domain-Driven Design},
  publisher = {Addison-Wesley},
  year      = {2013},
  isbn      = {978-0321834577}
}

@book{fowler2002,
  author    = {Fowler, Martin},
  title     = {Patterns of Enterprise Application Architecture},
  publisher = {Addison-Wesley},
  year      = {2002},
  isbn      = {978-0321127426}
}

@book{kleppmann2017,
  author    = {Kleppmann, Martin},
  title     = {Designing Data-Intensive Applications},
  publisher = {O'Reilly Media},
  year      = {2017},
  isbn      = {978-1449373320}
}

@misc{stripeidempotency,
  author       = {{Stripe}},
  title        = {Idempotent Requests},
  howpublished = {Stripe API Reference},
  url          = {https://docs.stripe.com/api/idempotent_requests}
}

@misc{stripewebhooks,
  author       = {{Stripe}},
  title        = {Receive Stripe Events in Your Webhook Endpoint},
  howpublished = {Stripe Documentation},
  url          = {https://docs.stripe.com/webhooks}
}
```
