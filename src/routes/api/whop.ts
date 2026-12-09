import { createFileRoute } from "@tanstack/react-router";
import { handleWhopWebhook } from "@/lib/rawvault/whop";

export const Route = createFileRoute("/api/whop")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        try {
          await handleWhopWebhook(raw, request.headers);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Whop webhook failed.";
          return new Response(message, { status: 400 });
        }
        return new Response("ok");
      },
    },
  },
});
