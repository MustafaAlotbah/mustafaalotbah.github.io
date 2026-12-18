
Most backends start the same way. One service class reads an order from the database, calls the payment provider and writes the result back. It is short, it works, and it ships. A year later the same code base has a webhook that writes to the database on its own, a refund in the persistence code that calls the payment provider, and a report that knows the inside of both. Nobody decided this. Each shortcut was the fastest way to meet a deadline, and together they make every later change slower.

This article is about how to keep a backend from growing that way. Hexagonal architecture, Clean Architecture and domain-driven design start from one question, namely what the business rules of a backend should depend on. They give the same answer, *nothing that we might want to replace*. The business rules sit in the middle and state what they need from the outside world as interfaces. Every database, payment provider and framework is plugged in from the outside, as one implementation among possible others.

We start with the context, where these ideas come from and how the three names relate to each other, since they are often mixed up. Then we take a small online store in Java with Quarkus. We first build it the naive way and watch what deadlines do to it. Then we rebuild it with ports and adapters, and let the build itself keep the structure in place. This is the first of two parts. The second part takes the same store through payments that fail halfway, webhooks that arrive first and two requests that write the same order.

## Context

### Origins

The idea is older than any of the names it goes by today.

- In 1972, David Parnas proposed to decompose a system not by the steps of its processing, but by its *design decisions that are likely to change*. Each module hides one such decision from the others, so that changing the decision changes only that module \citep{parnas1972}.

- The **Dependency Inversion Principle** turns this into a rule for source code. In the words of Robert C. Martin, *"the most flexible systems are those in which source code dependencies refer only to abstractions, not to concretions"* \citep{martin2017}. Business policy depends on interfaces, and the technical details implement them.

- In 2005, Alistair Cockburn described the **hexagonal architecture**, also called **ports and adapters** \citep{cockburn2005}. He states its intent as follows. *"Allow an application to equally be driven by users, programs, automated test or batch scripts, and to be developed and tested in isolation from its eventual run-time devices and databases."* The application talks to the world only through *ports*, and an *adapter* per technology fits each port. The six sides mean nothing. Cockburn drew a hexagon only to have *"room to insert ports and adapters as they need, not being constrained by a one-dimensional layered drawing."*

- In 2008, Jeffrey Palermo described the **onion architecture**, with the domain model at the center, the application around it, and all coupling pointing toward the center. *"The database is not the center. It is external."* \citep{palermo2008}.

- In 2012, Martin brought these and others (among them hexagonal and onion) together under one name, **Clean Architecture**, and one rule, which he later developed into a book \citep{martin2012, martin2017}.

### Hexagonal Architecture, Clean Architecture and DDD

These names are often used as if they were one thing, or as if one were built on top of the other. In fact they answer different questions.

- **Hexagonal architecture** answers how the application meets the outside world. It does so through ports it owns and adapters that implement them. Cockburn's hexagon has an inside and an outside, and it does not say how the inside is organized.
- **Clean Architecture** answers which way source code may depend. The answer is inward only, from details to policy. It also divides the inside into rings, as the onion architecture did, with the business rules in the middle and the use cases of the application around them. Martin presents it as an attempt to integrate hexagonal, onion and the others into a single idea \citep{martin2012}.
- **Domain-driven design** (DDD) answers a different question altogether, namely what goes in the middle and how we find it. The book by Eric Evans is about modelling the business together with the people who know it, in a shared language, with entities, value objects, aggregates and repositories as its building blocks \citep{evans2003}.

So Clean Architecture is not DDD on top of hexagonal architecture. The three are independent, and they fit together well. The architecture keeps the center free of technology, and DDD tells us how to fill the center with a model worth protecting. Vaughn Vernon discusses several architectures that can host a DDD model, and favors the hexagonal one among them (chapter 4 of \citet{vernon2013}). One word means different things in the two worlds. The *Entities* ring of Martin holds business rules in general, while a DDD *entity* is an object with an identity. In this article "entity" is used in the DDD sense.

### The Dependency Rule

Martin's diagram is a set of circles, with entities in the middle, use cases around them, then interface adapters, then frameworks and drivers. The number of circles is not the point, and Martin says so himself. *"No, the circles are schematic. You may find that you need more than just these four."* \citep{martin2012}. The point is the rule that holds between them.

> This rule says that source code dependencies can only point inwards. Nothing in an inner circle can know anything at all about something in an outer circle. \citep{martin2012}

This seems impossible at first. The business logic must save data and call other systems, so control flows outward. The answer is to **invert the dependency**. The inner circle declares an interface for what it needs, in its own words, and the outer circle implements it. At run time the inner code calls the outer code, but in the source code the arrow points inward. The outer code imports the inner interface, never the other way round. The inner circles can then be compiled and tested without any of the outer ones.

"Depends on nothing" is meant in this sense. The domain depends on the language and on its own concepts, and on nothing that we might want to replace.

## Case Study - An Online Store

Take the backend of an online store. Today it takes payments with Stripe and keeps its orders in Firestore, the document database of Firebase. Both are good choices for today. But Stripe is one way to take money, not the only one. Next year the store may add PayPal for one market, or move to a provider with better fees. And Firestore was quick to start with, but when the store grows it may prefer PostgreSQL, through JDBC or with SQL that only PostgreSQL understands.

None of these changes touches what the store *is*. An order costs the sum of its lines, an order that is paid is not paid again, and a declined payment leaves the order unpaid. These are the business rules of the store, and they should not care which company holds the money or which database holds the rows.

### The Naive Implementation

The first version of the payment fits in one class. It reads the order document, adds up its lines, asks Stripe for the money and writes the outcome back.

```java
package store.naive;

import com.google.cloud.firestore.DocumentReference;
import com.google.cloud.firestore.DocumentSnapshot;
import com.google.cloud.firestore.Firestore;
import com.stripe.StripeClient;
import com.stripe.model.PaymentIntent;
import com.stripe.param.PaymentIntentCreateParams;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.util.List;
import java.util.Map;
import org.eclipse.microprofile.config.inject.ConfigProperty;

@ApplicationScoped
public class OrderService {

    @Inject Firestore firestore;

    @ConfigProperty(name = "stripe.api-key") String stripeKey;

    @SuppressWarnings("unchecked")
    public String pay(String orderId, String paymentMethod) throws Exception {
        DocumentReference document = firestore.collection("orders").document(orderId);
        DocumentSnapshot order = document.get().get();
        if ("PAID".equals(order.getString("status"))) throw new IllegalStateException("already paid");

        long total = 0;
        for (Map<String, Object> line : (List<Map<String, Object>>) order.get("lines")) {
            total += (Long) line.get("unitPrice") * (Long) line.get("quantity");
        }

        PaymentIntent intent = new StripeClient(stripeKey).v1().paymentIntents().create(
                PaymentIntentCreateParams.builder()
                        .setAmount(total)
                        .setCurrency("eur")
                        .setPaymentMethod(paymentMethod)
                        .setConfirm(true)
                        .build());

        document.update("status", "succeeded".equals(intent.getStatus()) ? "PAID" : "DECLINED",
                "stripeId", intent.getId()).get();
        return intent.getStatus();
    }
}
```

There is nothing wrong with this code on its first day. It is short, it is easy to follow, and it does what it should. But look at what it depends on. The business rule (a paid order is not paid again), the price calculation, the shape of a Firestore document and the API of Stripe all live in the same method. Every change to any one of them touches the others.

### Architectural Erosion

Then the store grows, and every new requirement arrives with a deadline. Each of the following shortcuts is the fastest way to deliver, and each one is reasonable on its own.

- Stripe confirms some payments later, through a webhook. The handler is written in an afternoon, and it sets `status` to `PAID` in Firestore itself. It does not go through `OrderService`, so it does not check anything.
- Support needs to refund orders. The refund goes into the class that already reads orders from Firestore, and that class now calls Stripe.
- Finance wants a revenue report. It reads the Firestore documents directly and calls `OrderService` to reuse the price calculation.
- An admin page lets staff mark an order as paid by hand, with one more direct write to Firestore.

```mermaid
flowchart LR
    endpoint[Payment endpoint]
    service[OrderService<br/>rules, Firestore and Stripe]
    webhook[Stripe webhook]
    refund[Order data access<br/>with refunds]
    report[Revenue report]
    admin[Admin page]
    firestore[(Firestore)]
    stripe{{Stripe}}
    endpoint --> service
    service --> firestore
    service --> stripe
    refund --> firestore
    webhook e1@-->|writes status| firestore
    refund e2@-->|refunds| stripe
    report e3@-->|reads documents| firestore
    report e4@-->|reuses prices| service
    admin e5@-->|writes status| firestore
    class e1,e2,e3,e4,e5 bad
```

The red arrows are the shortcuts. The rule "a paid order is not paid again" is now checked in one place and bypassed in two. The shape of the order document is known in four places, and the API of Stripe in two. Moving to PostgreSQL now means finding every class that touches Firestore, and adding PayPal means finding every class that touches Stripe. Each of them also holds a piece of business logic that nobody remembers is there. The code still works, but it has become hard to change, and the next deadline adds the next shortcut because by now that is the only fast way left.

Nothing in the code prevented any of this. Every class could see every other class and every library, so the shortest path was always open. A code review may catch a shortcut, under time pressure it often does not, and the structure does not push back.

### Dependency Inversion

The rebuilt store gives each part a place, and the places can only see inward. The domain holds the rules, the application holds the use cases and declares the interfaces it needs, and every adapter implements one interface for one technology or drives the application from one side. Adapters cannot see each other.

```mermaid
flowchart TB
    endpoint[Payment endpoint]
    stripe[Stripe adapter]
    usecases[Use cases<br/>PayForOrder]
    domain[Domain<br/>Order, Money, OrderRepository]
    firestore[Firestore adapter]
    postgres[PostgreSQL adapter]
    endpoint -->|calls| usecases
    stripe -->|implements PaymentGateway| usecases
    usecases --> domain
    firestore -->|implements OrderRepository| domain
    postgres -->|implements OrderRepository| domain
    endpoint x1@-.-x|does not compile| firestore
    stripe x2@-.-x|does not compile| firestore
    class x1,x2 bad
```

The payment endpoint reaches the orders through the use case, which checks the rules. The Stripe adapter cannot write to Firestore, because the Firestore adapter is not visible from its module. The build refuses both red arrows, as we will see at the end of the rebuild, together with one shortcut that the build does not catch.

We will rebuild the part of the store that pays for an order, one problem at a time.

1. The business rules must not be tangled with the tools.
2. Orders must be kept somewhere, without the rules knowing where.
3. Money must be taken, without the rules knowing who takes it.
4. Stripe, Firestore and PostgreSQL must be plugged in.
5. Something must choose which adapters to use.
6. The structure must hold after the first deadline.
7. The rules must be testable without the world.

## The Domain Model

The naive version started with the tools, and the rules ended up between Firestore calls. The rebuild starts with the domain instead, in plain Java. It uses the Java standard library and nothing else. There is no Quarkus, no Jakarta annotation, no JSON or database mapping.

Money is a value object. It has no identity, only a value, and it checks its own rules \citep{evans2003}.

```java
package store.domain;

import java.util.Currency;

/** An amount in the smallest unit of its currency (cents for EUR). */
public record Money(long minorUnits, Currency currency) {

    public Money {
        if (minorUnits < 0) throw new IllegalArgumentException("an amount cannot be negative");
    }

    public static Money of(long minorUnits, String currencyCode) {
        return new Money(minorUnits, Currency.getInstance(currencyCode));
    }

    public Money plus(Money other) {
        if (!currency.equals(other.currency)) throw new IllegalArgumentException("cannot add " + other.currency + " to " + currency);
        return new Money(Math.addExact(minorUnits, other.minorUnits), currency);
    }

    public Money times(int quantity) {
        return new Money(Math.multiplyExact(minorUnits, quantity), currency);
    }
}
```

`OrderId` and `OrderLine` are records of the same kind. The order itself is an entity, and the root of an aggregate. It is the one object through which its lines and its status change, so it can guard their rules \citep{evans2003}.

```java
package store.domain;

import java.util.List;

/** An order and the rules of its life: what it costs, and when it may be paid. */
public final class Order {

    private final OrderId id;
    private final List<OrderLine> lines;
    private OrderStatus status;
    private String paymentReference;

    private Order(OrderId id, List<OrderLine> lines, OrderStatus status, String paymentReference) {
        if (lines.isEmpty()) throw new IllegalArgumentException("an order needs at least one line");
        this.id = id;
        this.lines = List.copyOf(lines);
        this.status = status;
        this.paymentReference = paymentReference;
        total(); // all lines in one currency, or no order at all
    }

    /** A new order, as the customer places it. */
    public static Order place(OrderId id, List<OrderLine> lines) {
        return new Order(id, lines, OrderStatus.PLACED, null);
    }

    /** An order as it was stored: for repositories only. */
    public static Order restore(OrderId id, List<OrderLine> lines, OrderStatus status, String paymentReference) {
        return new Order(id, lines, status, paymentReference);
    }

    public Money total() {
        return lines.stream().map(OrderLine::total).reduce(Money::plus).orElseThrow();
    }

    public void markPaid(String reference) {
        requireStatus(OrderStatus.PLACED, OrderStatus.PAYMENT_PENDING);
        status = OrderStatus.PAID;
        paymentReference = reference;
    }

    public void markPaymentPending(String reference) {
        requireStatus(OrderStatus.PLACED);
        status = OrderStatus.PAYMENT_PENDING;
        paymentReference = reference;
    }

    public void markPaymentDeclined() {
        requireStatus(OrderStatus.PLACED, OrderStatus.PAYMENT_PENDING);
        status = OrderStatus.PAYMENT_DECLINED;
    }

    private void requireStatus(OrderStatus... allowed) {
        for (OrderStatus s : allowed) if (s == status) return;
        throw new IllegalStateException("order " + id.value() + " is " + status);
    }

    public OrderId id() { return id; }
    public List<OrderLine> lines() { return lines; }
    public OrderStatus status() { return status; }
    public String paymentReference() { return paymentReference; }
}
```

Nothing here knows how an order is stored or how it is paid. `place` creates a new order, and `restore` is the door through which a stored order comes back from a repository, held to the same checks as a new one.

## Repositories

Where are orders kept? The domain answers that in its own terms. The *repository* of Evans gives the domain the illusion of an in-memory collection of all its orders, and hides how that collection is really kept \citep{evans2003}.

```java
package store.domain;

import java.util.Optional;

/** Where orders are kept, as the domain sees it: a collection of orders, not a database. */
public interface OrderRepository {

    Optional<Order> find(OrderId id);

    void save(Order order);
}
```

The interface sits in the domain package, next to `Order`, because the domain owns it. This placement is the dependency inversion. Firestore and PostgreSQL will have to speak the language of the domain, not the other way round.

The sources differ on *which* inner ring owns such interfaces. Evans and Vernon put repositories in the domain, since they are about the domain's own aggregates. Martin puts all data-access interfaces in the use-case ring, next to the use cases that need them. Both placements obey the dependency rule. This article follows a simple criterion. **The domain owns the interfaces over its own aggregates, and the application owns the interfaces over other systems**, such as the payment provider of the next section.

## The Application Layer and the Payment Port

Around the domain sits the application layer. It holds the use cases, each one thing a user or another system can do with the store, and the ports for the other systems they need.

The tempting way to write a payment port is to look at the API of Stripe and wrap it. That gives a port shaped like Stripe, and the next provider will not fit it. Instead, we ask what the *store* needs to tell a provider, whatever provider it is. It needs to say how much, in which currency, for which order, and with which payment method. The method is a token the provider gave the customer's browser, so the card number never reaches our backend.

```java
package store.application;

// imports left out

/**
 * What the store asks of a payment provider. The payment method is an opaque token the customer's
 * browser obtained from the provider.
 */
public record PaymentRequest(OrderId order, Money amount, String paymentMethodToken) {}
```

And what can happen? The money is ours, or it is refused, or it is decided later. That third answer is not a Stripe detail either. A customer may have to confirm in their bank's app, as with 3-D Secure, which many card payments in Europe go through, and a bank transfer settles after days. A port without it would force the first provider that needs it to lie.

```java
package store.application;

/** How a payment ended, in the store's words rather than a provider's. */
public sealed interface PaymentResult {

    /** The money is ours. */
    record Approved(String reference) implements PaymentResult {}

    /** Decided later: the customer must confirm (3-D Secure, a bank app), or the method settles slowly. */
    record Pending(String reference) implements PaymentResult {}

    /** The provider refused: no money moved. */
    record Declined(String reason) implements PaymentResult {}
}
```

```java
package store.application;

/** The port to whoever takes the money. Stripe is one adapter; a test double is another. */
public interface PaymentGateway {

    /** @throws PaymentUnavailable when the provider cannot be reached or fails */
    PaymentResult charge(PaymentRequest request);
}
```

The use case reads like the sentence that describes it. It finds the order, charges its total, records the outcome and saves the order.

```java
package store.application;

// imports left out

/** The use case: pay for a placed order. Plain Java; the framework only constructs it. */
public final class PayForOrder {

    private final OrderRepository orders;
    private final PaymentGateway payments;

    public PayForOrder(OrderRepository orders, PaymentGateway payments) {
        this.orders = orders;
        this.payments = payments;
    }

    public PaymentResult pay(OrderId id, String paymentMethodToken) {
        Order order = orders.find(id).orElseThrow(() -> new UnknownOrder(id));
        PaymentResult result = payments.charge(new PaymentRequest(order.id(), order.total(), paymentMethodToken));
        switch (result) {
            case PaymentResult.Approved approved -> order.markPaid(approved.reference());
            case PaymentResult.Pending pending -> order.markPaymentPending(pending.reference());
            case PaymentResult.Declined declined -> order.markPaymentDeclined();
        }
        orders.save(order);
        return result;
    }
}
```

There is not a single annotation here. The use case does not know that it will run in Quarkus. Because `PaymentResult` is sealed, the `switch` must handle every outcome, and the compiler tells us when one is added.

In the terms of Cockburn, the repository and the payment gateway are *secondary* (or *driven*) ports, because the application drives them. A REST endpoint, a message consumer or a test drives the application through its *primary* (or *driving*) side \citep{cockburn2005}. Here, that is the public method of the use case.

This version is deliberately simple, and it is not yet safe. It charges before it looks at the order, so a customer who clicks Pay twice is charged twice, and only then does `markPaid` refuse. It also assumes that the answer of Stripe arrives, and arrives before anything else. The second part fixes the order of these steps and handles the answer that never comes and the webhook that is faster than the answer. The structure we build in this part does not change for it.

## Adapters

Adapters are where the technology lives, and each one has a single job. It translates between a port and one technology, in both directions, including its errors.

### Stripe

The Stripe adapter turns a `PaymentRequest` into a Stripe PaymentIntent, and the answer of Stripe back into a `PaymentResult`.

```java
package store.payment.stripe;

// imports left out

/** The payment port, answered by Stripe's PaymentIntents API. */
public final class StripePaymentGateway implements PaymentGateway {

    private final StripeClient stripe;
    private final String returnUrl;

    public StripePaymentGateway(StripeClient stripe, String returnUrl) {
        this.stripe = stripe;
        this.returnUrl = returnUrl;
    }

    @Override
    public PaymentResult charge(PaymentRequest request) {
        PaymentIntentCreateParams params = PaymentIntentCreateParams.builder()
                .setAmount(request.amount().minorUnits())
                .setCurrency(request.amount().currency().getCurrencyCode().toLowerCase(Locale.ROOT))
                .setPaymentMethod(request.paymentMethodToken())
                .setConfirm(true)
                .setReturnUrl(returnUrl)
                .putMetadata("order", request.order().value())
                .build();
        try {
            PaymentIntent intent = stripe.v1().paymentIntents().create(params);
            return switch (intent.getStatus()) {
                case "succeeded" -> new PaymentResult.Approved(intent.getId());
                case "processing", "requires_action" -> new PaymentResult.Pending(intent.getId());
                case "requires_payment_method", "canceled" -> new PaymentResult.Declined(intent.getStatus());
                default -> throw new IllegalStateException("unexpected PaymentIntent status " + intent.getStatus());
            };
        } catch (CardException e) {
            return new PaymentResult.Declined(e.getDeclineCode() != null ? e.getDeclineCode() : e.getCode());
        } catch (ApiConnectionException | ApiException e) {
            // no answer, rate-limited or a failure on Stripe's side
            throw new PaymentUnavailable("Stripe did not answer", e);
        } catch (StripeException e) {
            // a bad request or a wrong key: our mistake, and retrying will not help
            throw new IllegalStateException("Stripe refused the request", e);
        }
    }
}
```

Everything specific to Stripe is in this one class. That includes amounts in minor units, lower-case currency codes, its status strings and its exceptions. Every status is mapped explicitly, and one we do not expect is a bug that fails loudly instead of passing as a refusal. A `CardException` is a refusal. A connection failure or an error on the side of Stripe becomes `PaymentUnavailable`. Anything else, such as a malformed request or a wrong API key, is our own mistake, and retrying will not help. No Stripe exception leaves the adapter. A second provider is a second class implementing the same interface, and the order, the use case and their tests do not change.

### Firestore

The Firestore adapter stores an order as one document with its lines inside it.

```java
package store.persistence.firestore;

// imports left out

/** Orders as Firestore documents: one document per order, its lines inside it. */
public final class FirestoreOrderRepository implements OrderRepository {

    private final CollectionReference orders;

    public FirestoreOrderRepository(Firestore firestore) {
        this.orders = firestore.collection("orders");
    }

    @Override
    public Optional<Order> find(OrderId id) {
        DocumentSnapshot document = await(orders.document(id.value()).get());
        return document.exists() ? Optional.of(toOrder(id, document)) : Optional.empty();
    }

    @Override
    public void save(Order order) {
        await(orders.document(order.id().value()).set(toDocument(order)));
    }

    // toDocument(order) builds the same fields as a Map
    // await(future) calls ApiFuture.get() and wraps its exceptions

    @SuppressWarnings("unchecked")
    private static Order toOrder(OrderId id, DocumentSnapshot document) {
        List<Map<String, Object>> stored = (List<Map<String, Object>>) document.get("lines");
        List<OrderLine> lines = stored.stream()
                .map(line -> new OrderLine(
                        (String) line.get("sku"),
                        ((Long) line.get("quantity")).intValue(), // Firestore keeps every integer as a long
                        Money.of((Long) line.get("unitPrice"), (String) line.get("currency"))))
                .toList();
        return Order.restore(id, lines,
                OrderStatus.valueOf(document.getString("status")), document.getString("paymentReference"));
    }

}
```

The mapping is the business of the adapter. Firestore keeps integers as `Long`, and it has its own futures and document shape. The domain never sees a `DocumentSnapshot`.

### PostgreSQL

Moving to PostgreSQL is one more class. Here it uses plain JDBC, which needs nothing beyond the Java standard library and the driver, and `ON CONFLICT`, which only PostgreSQL understands. That is fine. An adapter *may* be as specific to its database as it likes, because nothing else depends on it.

```java
@Override
public void save(Order order) {
    try (Connection connection = dataSource.getConnection()) {
        connection.setAutoCommit(false);
        try {
            try (PreparedStatement upsert = connection.prepareStatement("""
                    INSERT INTO orders (id, status, payment_reference) VALUES (?, ?, ?)
                    ON CONFLICT (id) DO UPDATE
                    SET status = excluded.status, payment_reference = excluded.payment_reference""")) {
                upsert.setString(1, order.id().value());
                upsert.setString(2, order.status().name());
                upsert.setString(3, order.paymentReference());
                upsert.executeUpdate();
            }
            try (PreparedStatement delete = connection.prepareStatement(
                    "DELETE FROM order_lines WHERE order_id = ?")) {
                delete.setString(1, order.id().value());
                delete.executeUpdate();
            }
            try (PreparedStatement insert = connection.prepareStatement(
                    "INSERT INTO order_lines (order_id, position, sku, quantity, unit_price, currency) VALUES (?, ?, ?, ?, ?, ?)")) {
                int position = 0;
                for (OrderLine line : order.lines()) {
                    insert.setString(1, order.id().value());
                    insert.setInt(2, position++);
                    insert.setString(3, line.sku());
                    insert.setInt(4, line.quantity());
                    insert.setLong(5, line.unitPrice().minorUnits());
                    insert.setString(6, line.unitPrice().currency().getCurrencyCode());
                    insert.addBatch();
                }
                insert.executeBatch();
            }
            connection.commit();
        } catch (SQLException e) {
            connection.rollback();
            throw e;
        }
    } catch (SQLException e) {
        throw new IllegalStateException("could not save order " + order.id().value(), e);
    }
}
```

An order and its lines are one aggregate, so they are saved in one transaction, all of it or nothing. The repository saves whole aggregates and never single lines, which is what the aggregate boundary means for storage \citep{evans2003}.

## Composition and Configuration

Something must decide which adapter answers which port. That something is the outermost circle, the one place allowed to know everything, which is the configuration of the application. With Quarkus, CDI producer methods construct the plain classes.

```java
package store.app;

// imports left out

/** The only place that knows which adapters answer which ports. */
@ApplicationScoped
public class StoreWiring {

    @Produces
    @ApplicationScoped
    PayForOrder payForOrder(OrderRepository orders, PaymentGateway payments) {
        return new PayForOrder(orders, payments);
    }

    @Produces
    @ApplicationScoped
    PaymentGateway stripe(@ConfigProperty(name = "stripe.api-key") String apiKey,
                          @ConfigProperty(name = "stripe.return-url") String returnUrl) {
        return new StripePaymentGateway(new StripeClient(apiKey), returnUrl);
    }

    @Produces
    @ApplicationScoped
    @IfBuildProperty(name = "store.persistence", stringValue = "firestore")
    OrderRepository firestoreOrders(Firestore firestore) {
        return new FirestoreOrderRepository(firestore);
    }

    @Produces
    @ApplicationScoped
    @IfBuildProperty(name = "store.persistence", stringValue = "postgres")
    OrderRepository postgresOrders(DataSource dataSource) {
        return new PostgresOrderRepository(dataSource);
    }
}
```

`@IfBuildProperty` enables a producer only when a property has the given value *at build time*. `store.persistence=postgres` in `application.properties` builds the store on PostgreSQL, and changing the property later at run time has no effect. If the property is missing, neither producer exists and the build fails with an unsatisfied `OrderRepository`, which is the right answer to a store that has not said where its orders go. The `Firestore` bean comes from the Quarkiverse extension `quarkus-google-cloud-firestore`, the `DataSource` from `quarkus-agroal` with `quarkus-jdbc-postgresql`. As written, the application module depends on both persistence adapters and ships both clients. A Maven profile per database would include only the chosen one.

The REST endpoint is an adapter as well, a driving one, in a module of its own. HTTP comes in, the use case is called, and HTTP goes out.

```java
package store.rest;

// imports left out

/** A driving adapter: HTTP in, the use case called, HTTP out. */
@Path("/orders/{id}/payment")
public class PaymentResource {

    public record PayRequest(String paymentMethod) {}

    private final PayForOrder payForOrder;

    public PaymentResource(PayForOrder payForOrder) {
        this.payForOrder = payForOrder;
    }

    @POST
    public Response pay(@PathParam("id") String id, PayRequest body) {
        try {
            return switch (payForOrder.pay(new OrderId(id), body.paymentMethod())) {
                case PaymentResult.Approved approved -> Response.ok(approved).build();
                case PaymentResult.Pending pending -> Response.accepted(pending).build();
                case PaymentResult.Declined declined -> Response.status(402).entity(declined).build();
            };
        } catch (UnknownOrder e) {
            return Response.status(Response.Status.NOT_FOUND).build();
        } catch (PaymentUnavailable e) {
            return Response.status(Response.Status.SERVICE_UNAVAILABLE).build();
        }
    }
}
```

Quarkus annotations appear only in the adapters and the wiring. If Quarkus were replaced one day, these classes would be rewritten, and the domain and the use case would not.

## Enforcement Through Build Modules

A rule that is only written down will be broken on a Friday afternoon. The simplest way to make it hold is to let the build enforce it, with one Maven module per circle and per adapter, and dependencies declared only inward.

```mermaid
flowchart BT
    domain[store-domain<br/>no dependencies]
    application[store-application]
    rest[adapter-rest<br/>Jakarta REST]
    stripe[adapter-stripe<br/>stripe-java]
    firestore[adapter-firestore<br/>google-cloud-firestore]
    postgres[adapter-postgres<br/>JDBC]
    app[store-app<br/>Quarkus wiring]
    application --> domain
    rest --> application
    stripe --> application
    firestore --> domain
    postgres --> domain
    app --> rest
    app --> stripe
    app --> firestore
    app --> postgres
```

The `pom.xml` of `store-domain` declares no dependencies, and neither does its parent (the `<dependencies>` of a parent are inherited, unlike its `<dependencyManagement>`). Each adapter declares the inner module it works with and its own library. No adapter declares another adapter. Only `store-app` sees everything, and it holds nothing but the wiring.

Now take the shortcuts of the naive store and try them here. The payment endpoint that wants to write the order straight into Firestore imports the Firestore adapter, and Maven stops.

```
[ERROR] adapters/adapter-rest/src/main/java/store/rest/PaymentResource.java:[12,35]
        package store.persistence.firestore does not exist
```

The Stripe adapter that wants to do the same fails the same way.

```
[ERROR] adapters/adapter-stripe/src/main/java/store/payment/stripe/StripePaymentGateway.java:[15,35]
        package store.persistence.firestore does not exist
```

And so does the domain that wants to keep a Stripe `PaymentIntent` in the order.

```
[ERROR] store-domain/src/main/java/store/domain/Order.java:[4,24]
        package com.stripe.model does not exist
```

All three errors come from a real build of the store in this article (the lines are wrapped here). The class exists and the import is spelled correctly, but the module cannot see it, because its `pom.xml` does not declare it. This is the difference from the naive store. There, the shortcut was one import away. Here, it needs a new dependency in a `pom.xml`, a change that stands out in every review, and that a team can protect further with code owners on the build files.

The build does not catch everything, though. Maven passes dependencies on, so the endpoint module, which depends on the application, also sees the domain and its `OrderRepository`. An endpoint that takes the repository and writes the order itself, around the use case, compiles without complaint. The modules enforce the *direction* of dependencies and keep adapters apart. They do not enforce that inbound adapters go through the use cases. For that, a test that checks package dependencies helps, for example with ArchUnit, or an application module that offers only the use cases to the outside.

The same holds for coding agents. An agent asked to "mark the order paid" takes the shortest path that compiles, much like a developer under time pressure. In the naive store that is a direct write to Firestore. In the modular store a direct write to Firestore does not compile from the endpoint, the shortcut through the repository still does, and an architecture test closes that one too. The structure guides the agent the way it guides a person, and an agent that edits a `pom.xml` to get around it produces exactly the change a reviewer notices.

The compiler checks the imports, not where the rules live. It does not stop the domain from reading the clock or the environment through the standard library, and it does not stop a business decision from slipping into an adapter, which is the more common violation. That still needs review.

## Testing

The intent of Cockburn was an application *"developed and tested in isolation from its eventual run-time devices and databases"* \citep{cockburn2005}, and Martin lists the same property, business rules that can be tested without the UI, the database or the web server \citep{martin2012}. With the ports in place, the use case is tested without Stripe and without a database. The repository becomes a map, and the payment gateway, an interface with one method, becomes a lambda.

```java
package store.application;

// imports left out

class PayForOrderTest {

    /** A repository that is a map: enough to test the rules, no database involved. */
    static final class InMemoryOrders implements OrderRepository {
        final Map<OrderId, Order> stored = new HashMap<>();
        public Optional<Order> find(OrderId id) { return Optional.ofNullable(stored.get(id)); }
        public void save(Order order) { stored.put(order.id(), order); }
    }

    final InMemoryOrders orders = new InMemoryOrders();
    final OrderId id = new OrderId("A-1");

    @Test
    void anApprovedPaymentMarksTheOrderPaid() {
        orders.save(Order.place(id, List.of(new OrderLine("BOOK-42", 2, Money.of(1_250, "EUR")))));
        PaymentGateway approveAll = request -> {
            assertEquals(Money.of(2_500, "EUR"), request.amount());
            return new PaymentResult.Approved("test-payment-1");
        };

        new PayForOrder(orders, approveAll).pay(id, "any-token");

        Order paid = orders.find(id).orElseThrow();
        assertEquals(OrderStatus.PAID, paid.status());
        assertEquals("test-payment-1", paid.paymentReference());
    }

    @Test
    void aDeclinedPaymentLeavesTheOrderUnpaid() {
        orders.save(Order.place(id, List.of(new OrderLine("BOOK-42", 1, Money.of(1_250, "EUR")))));

        new PayForOrder(orders, request -> new PaymentResult.Declined("card_declined")).pay(id, "any-token");

        assertEquals(OrderStatus.PAYMENT_DECLINED, orders.find(id).orElseThrow().status());
    }
}
```

These tests run in milliseconds and never fail because a network is down. The adapters still need tests of their own, against the test mode of Stripe and a real PostgreSQL (in a container, for example), but those check one translation each, not the business rules again.

## Trade-offs and Limitations

None of this is free, and it would be wrong to sell it as such.

**More code, and mapping in every adapter.** There are records the database never sees, interfaces with one implementation, and code that copies fields between the domain, documents, rows and JSON. For a small service that mostly moves rows between a form and a table, this is ceremony with no payoff. A plain Quarkus application with Panache entities, the database mapping annotated onto the classes of the domain, is shorter, and the price (the domain then depends on JPA) may be one worth paying. Other ways to cut a system exist too. One is by feature rather than by layer, as Simon Brown argues in his chapter of the book by Martin \citep{martin2017}. Another is a modular monolith whose modules each keep their own small core.

**The domain is not perfectly pure.** `Order.restore` is a public door that only repositories should use. It is the price of keeping the adapters in separate modules, and `restore` at least applies the same checks as `place`.

**Abstractions leak.** The law of Joel Spolsky holds here too. *"All non-trivial abstractions, to some degree, are leaky."* \citep{spolsky2002}. Firestore and PostgreSQL are not interchangeable behind `OrderRepository` in every respect. Firestore transactions read before they write and are retried on contention, and Firestore queries can count and sum but not group. A question like "revenue per customer last month" is one SQL statement in PostgreSQL and a design question in Firestore. Such reports do not belong in the repository anyway, and they usually get a read side of their own. The documentation of the port says what it guarantees (here, one order saved at once), and nothing more.

**Swapping is the small part.** If the store does move from Firestore to PostgreSQL, writing the new adapter is the easy part. Migrating the data, running both for a while and redesigning the queries is the rest. Ports make the change possible without touching the rules, but they do not make it free.

**And YAGNI?** The argument of Martin Fowler against building for presumptive features is a strong one, but he draws its limit precisely. *"it does not apply to effort to make the software easier to modify."* \citep{fowler2015}. Writing the PostgreSQL adapter before it is needed *would* be such a presumptive feature, and it is in this article only as a demonstration. The ports themselves pay today. The payment port is what lets the tests above run without Stripe, and the repository port is what keeps the rules of the order readable in one place.

## Summary

- The domain depends on nothing we might replace, so no framework, no database and no provider. It defines the business and, as interfaces, what it needs from the world.
- Source code dependencies point inward only. Control may flow outward, and dependencies are inverted with interfaces owned by the inner circles.
- Hexagonal architecture is the shape, the dependency rule is the direction, and DDD fills the center. They are distinct ideas that work well together.
- Ports are designed from the needs of the business, not from the API of one provider.
- Adapters translate in both directions, including errors, and may be as specific to their technology as they like.
- One module per circle and per adapter lets the build refuse the shortcuts of the naive store. It does not make inbound adapters use the use cases, which needs an architecture test or review.
- It costs code and it leaks. Use it where the business rules deserve the protection.

The use case of this part assumes that every answer arrives, and arrives once. The second part drops that assumption. It starts with a webhook that is faster than the answer it confirms.

```bibtex
@article{parnas1972,
  author  = {Parnas, David L.},
  title   = {On the Criteria To Be Used in Decomposing Systems into Modules},
  journal = {Communications of the ACM},
  volume  = {15},
  number  = {12},
  pages   = {1053--1058},
  year    = {1972},
  doi     = {10.1145/361598.361623}
}

@book{martin2017,
  author    = {Martin, Robert C.},
  title     = {Clean Architecture: A Craftsman's Guide to Software Structure and Design},
  publisher = {Prentice Hall},
  year      = {2017},
  isbn      = {978-0134494166}
}

@misc{martin2012,
  author       = {Martin, Robert C.},
  title        = {The Clean Architecture},
  howpublished = {The Clean Code Blog},
  year         = {2012},
  url          = {https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html}
}

@misc{cockburn2005,
  author       = {Cockburn, Alistair},
  title        = {Hexagonal Architecture},
  howpublished = {HaT Technical Report 2005.02},
  year         = {2005},
  url          = {https://alistair.cockburn.us/hexagonal-architecture/}
}

@misc{palermo2008,
  author       = {Palermo, Jeffrey},
  title        = {The Onion Architecture: Part 1},
  howpublished = {jeffreypalermo.com},
  year         = {2008},
  url          = {https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/}
}

@book{evans2003,
  author    = {Evans, Eric},
  title     = {Domain-Driven Design: Tackling Complexity in the Heart of Software},
  publisher = {Addison-Wesley},
  year      = {2003},
  isbn      = {978-0321125217}
}

@book{vernon2013,
  author    = {Vernon, Vaughn},
  title     = {Implementing Domain-Driven Design},
  publisher = {Addison-Wesley},
  year      = {2013},
  isbn      = {978-0321834577}
}

@misc{fowler2015,
  author       = {Fowler, Martin},
  title        = {Yagni},
  howpublished = {martinfowler.com},
  year         = {2015},
  url          = {https://martinfowler.com/bliki/Yagni.html}
}

@misc{spolsky2002,
  author       = {Spolsky, Joel},
  title        = {The Law of Leaky Abstractions},
  howpublished = {Joel on Software},
  year         = {2002},
  url          = {https://www.joelonsoftware.com/2002/11/11/the-law-of-leaky-abstractions/}
}
```
