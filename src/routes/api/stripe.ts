import { createFileRoute } from "@tanstack/react-router";
import { handleStripeWebhook } from "@/lib/rawvault/connect";

export const Route = createFileRoute("/api/stripe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        try {
          await handleStripeWebhook(raw, request.headers.get("stripe-signature"));
        } catch (error) {
          const message = error instanceof Error ? error.message : "Stripe webhook failed.";
          return new Response(message, { status: 400 });
        }
        return new Response("ok");
      },
    },
  },
});
