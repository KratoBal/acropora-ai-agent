# The public boundary of the AI API

This API is **not** a public endpoint for a browser or a mobile app to call. A server-side layer
belongs in front of it. This page says what that means concretely, what is true today, and which
of it is held in place by a test rather than by a promise.

## The required chain

```text
Browser / mobile app
        |  a public, client-shaped request
        v
Acropora OS BFF, or a dedicated server-side AI gateway
        |  carries the server-side secrets
        v
Acropora AI API            <- this service
        |  carries the dedicated OS service token
        v
Acropora OS user-context endpoint
```

## What must never happen

- The browser must not call `/v1/chat` directly, and the same is true of every other route
  here: `/v1/messages/:messageId/rating`, `/v1/conversations/:conversationId/ratings` and
  `/v1/measurement-recommendations` (the Acropora OS server's water-measurement draft) sit
  behind the same shared token and the same absent CORS.
- `API_ACCESS_TOKEN`, `ACROPORA_OS_AI_SERVICE_TOKEN` and any OpenAI key must not reach a browser
  bundle, a mobile app, a URL, a query parameter, a client-side log, this repository, or
  `.env.example`.
- **The layer in front must take the customer identifier from its own proven session, never from
  the request it received.** This is the single most important line on this page. A BFF that
  forwards a `customerId` its own caller supplied has rebuilt the hole it exists to close, and
  nothing downstream can tell the difference: this API cannot see where the identifier came from.
- An anonymous visitor must not be given order, warranty, device or any other personal data.

## A webshop in front

A webshop's backend is such a layer (Acropora OS card 99a83bee). Its token stands in
`SHOP_ACCESS_TOKENS` under a name `shop-...`, and that alone puts its requests in the shop's mode (`shop-channel.ts`):

- **Nothing its customers write is stored here.** The history comes with each request (`history`,
  required), and the rows kept for our own counts have an empty text and no visitor. The shop decides
  what it keeps for a registered customer.
- Its token opens `/v1/chat` and nothing else: every other route answers it with a 401.
- It sends no customer and no `conversationId`; both are refused. So an answer cannot hold an order or
  any other personal data.
- It has its own catalogue (`SHOP_PRODUCT_SEARCH_URLS`, `SHOP_PRODUCT_SEARCH_TOKENS`) and never the
  service-wide one. Of a product the model gets what a customer may see: of the facts only the dosing.
- The price and the availability are the shop's own, what its product page says, asked of its backend
  (`SHOP_OFFER_URLS`) with the token the shop called with. The OS's price and stock never reach the model
  here, and a product the shop does not show is not offered. When the shop does not answer, neither is said.
- Opening hours, address and delivery fees come with the request (`shopFacts`), from the shop's own
  settings. Nothing of them is written in the prompt.

`shop-channel.spec.ts` holds each of these through the real route. What it cannot hold: how long the
model's provider keeps its own abuse log. The calls ask for no storage (`store: false`), and the
provider's retention has to be checked before a shop tells its customers that nothing is kept.

## What is true today, measured

- **`X-Acropora-User-Id` is a claim, not proof.** The only credential this API checks is the
  access token, which identifies the *calling system*: `API_ACCESS_TOKEN` (the caller `default`)
  or one of the named tokens in `API_ACCESS_TOKENS` (`os-live=...,os-stage=...`, Security
  Baseline B43). A named caller's conversations, ratings and rate buckets are kept under its own
  name, so two systems that send the same `x-client-key` do not share them. A client key may not
  contain `/`, so the legacy caller cannot spell a named caller's owner key. Whoever holds a token
  may name any customer. Which mechanism replaces this is an open decision.
- **The service is reachable from the public internet.** The reverse proxy publishes it with no
  path restriction, so the shared token is the only gate in front of any route.
- **A rating names its author, and the name is a claim like any other.** `ratedBy` is required
  and stored as sent; this API cannot tell whether the layer in front took it from a proven
  session. Ownership is still enforced: a rating is refused unless the answer belongs to a
  conversation of the calling client, and the refusal is the same 404 for an unknown id, for
  somebody else's conversation and for a message that is a question rather than an answer, so
  the route cannot be used to find out which ids exist.
- **No browser page on another origin can use it.** Nothing here speaks CORS: a preflight gets no
  route, and no response carries an `Access-Control-Allow-Origin` header. A cross-origin page can
  therefore neither complete a call that carries an `Authorization` header nor read a reply.
- **Secrets do not reach the log.** The default request logger records the method, url, host and
  remote address - never headers, never the body. Upstream failures are logged through a summary
  that keeps four fields and redacts known secret values and provider key shapes; the provider's
  error object is never handed to the logger.

## What a test holds in place

| Claim | Where |
|---|---|
| a cross-origin browser page cannot preflight or read a response | `app.spec.ts` |
| an anonymous chat never calls the Acropora OS | `customer-context.spec.ts` |
| a request with no API access token is refused | `app.spec.ts` |
| a rating is refused without the token, and stored against nothing | `app.spec.ts` |
| a rating against another client's answer is refused | `app.spec.ts` |
| the model is handed the clause about what it cannot see | `app.spec.ts` |
| the stored rating values and the ones the code accepts are the same set | `evaluations.spec.ts` |
| no branch of the customer-context lookup returns a secret | `customer-context.spec.ts` |
| an upstream error summary carries no secret, whatever the provider attached | `redact.spec.ts` |
| the failure branch hands the logger that summary and not the provider's error | `app.spec.ts` |

The CORS test is the one worth understanding: it does not claim the API is unreachable. It claims
that **a browser page on another origin** cannot use it, and it turns red the moment a permissive
CORS plugin is added - which is exactly the change that would quietly make a direct browser call
possible.

## What this page does not cover

The boundary above is what the code can hold. Two things it cannot, and they are named here on
purpose: a page that lists only what is settled makes the system look safer than it is.

A third used to stand here: the log line that redacts an upstream error was itself untested,
because the failure branch sat behind the database and nothing could reach it. It is covered
now - the model client is injectable, and the logger is too, so a test reads back what the
line was given rather than trusting that it was the summary.

- **Whether the layer in front is honest.** If the BFF takes the customer identifier from its own
  caller instead of from its session, every check here still passes.
- **What a deployment does.** Whether the service is reachable, and from where, is set by the
  reverse proxy and the network. That is the first item above, and no test can settle it.

One more thing this page is not: a claim that merging here is neutral. There is no PR check in
this repository, and the one workflow deploys to stage on a push to `main` - so a merge is a
release, not a checkpoint.
