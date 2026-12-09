import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";

export type ShipmentRow = {
  id: string;
  title: string;
  status: string;
  carrier: string;
  tracking: string;
  who: string;
};

export const getShipments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ receive: ShipmentRow[]; ship: ShipmentRow[] }> => {
    const sql = await getSql();
    const receive = await sql<{ id: string; title: string; status: string; carrier: string; tracking: string; seller_name: string }>`
      select o.id, p.title, o.status, o.carrier, o.tracking, o.seller_name
      from pack_orders o join packs p on p.id = o.pack_id
      where o.buyer_id = ${context.userId} and o.status in ('ship', 'shipped', 'ripped')
      order by o.created_at desc limit 40
    `;
    const ship = await sql<{ id: string; title: string; status: string; carrier: string; tracking: string; buyer_name: string }>`
      select o.id, p.title, o.status, o.carrier, o.tracking, o.buyer_name
      from pack_orders o join packs p on p.id = o.pack_id
      where o.seller_id = ${context.userId} and o.status in ('ship', 'shipped', 'ripped')
      order by o.created_at desc limit 40
    `;
    return {
      receive: receive.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        carrier: row.carrier,
        tracking: row.tracking,
        who: row.seller_name,
      })),
      ship: ship.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        carrier: row.carrier,
        tracking: row.tracking,
        who: row.buyer_name,
      })),
    };
  });
