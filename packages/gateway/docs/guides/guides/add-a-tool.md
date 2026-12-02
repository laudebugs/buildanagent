# Add a tool

Give an agent a tool that changes the world, and report what each call did.

You will add a refund tool to the order agent. It changes the world, so it says so and reports what each refund did. You need this for any tool that writes to a payment provider, a database or another system.

## Declare the effect

A tool that changes the world declares `effect: { kind: "write" }`. A tool without it counts as read-only, so it is safe to run again after a crash. The `businessKey` names the real operation, such as `refund:42`, so a retry is recognised as the same refund. This tool refunds an order and reports the outcome:

```ts title="refund-tool.ts"
/** Builds the `refund_create` tool over your payment provider. */
export function refundTool(issueRefund: IssueRefund) {
  return defineTool({
    name: "refund_create",
    description: "Refund an order in full.",
    inputSchema: z.object({ order: z.number().int().positive() }),
    effect: { kind: "write", businessKey: ({ order }) => `refund:${order}` },
    async execute({ order }) {
      const reply = await issueRefund(order);
      return { content: [], outcome: outcomeOf(order, reply) };
    },
  });
}
```

## Report an outcome

An outcome says which of five things happened: `applied`, `not_applied`, `compensated`, `partial` or `unknown`. It also says what the model should do next and whether a retry is safe. The model reads the outcome first, then your content.

Every kind except `applied` marks the result as an error, so the model treats a declined refund as a failure it can explain to the customer.

## See what the model reads

The loop turns the outcome into a sentence and a JSON payload, and sends both to the model as the tool's result. For order 42, the model reads the first two lines below when the refund goes through and the last two when the provider declines it with `CARD_DECLINED`:

**Output**

```text
The refund_create call took effect. Still in effect: refund re_1. Next: Tell the customer. Do not run it again for the same request.
{"outcome":{"kind":"applied","operation":"refund_create","applied":["refund re_1"],"reverted":[],"notReversible":[],"retry":"never","next":"Tell the customer"}}

The refund_create call did not take effect, and nothing changed. Next: Tell the customer that order 42 was not refunded. Do not retry it. Do not say that it happened.
{"outcome":{"kind":"not_applied","operation":"refund_create","applied":[],"reverted":[],"notReversible":[],"retry":"never","next":"Tell the customer that order 42 was not refunded","reason":"CARD_DECLINED"}}
```

Next, [stop the agent before it runs a write](pause-for-approval.md).
