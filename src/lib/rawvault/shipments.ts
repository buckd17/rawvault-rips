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
  kind: "pack" | "card";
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
    const cardReceive = await sql<{ id: string; title: string; status: string; carrier: string; tracking: string; who: string | null }>`
      select o.id, o.title, o.status, o.carrier, o.tracking, u.name as who
      from card_orders o
      join "user" u on u.id = o.seller_id
      where o.buyer_id = ${context.userId} and o.status in ('paid', 'shipped')
      order by o.created_at desc limit 40
    `;
    const cardShip = await sql<{ id: string; title: string; status: string; carrier: string; tracking: string; who: string | null }>`
      select o.id, o.title, o.status, o.carrier, o.tracking, u.name as who
      from card_orders o
      join "user" u on u.id = o.buyer_id
      where o.status in ('paid', 'shipped')
        and (o.shipper_id = ${context.userId} or (o.shipper_id = '' and o.seller_id = ${context.userId}))
      order by o.created_at desc limit 40
    `;
    const cardRow = (row: { id: string; title: string; status: string; carrier: string; tracking: string; who: string | null }) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      carrier: row.carrier,
      tracking: row.tracking,
      who: row.who || "",
      kind: "card" as const,
    });
    const receiveRows: ShipmentRow[] = receive.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      carrier: row.carrier,
      tracking: row.tracking,
      who: row.seller_name,
      kind: "pack",
    }));
    receiveRows.push(...cardReceive.map(cardRow));
    const shipRows: ShipmentRow[] = ship.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      carrier: row.carrier,
      tracking: row.tracking,
      who: row.buyer_name,
      kind: "pack",
    }));
    shipRows.push(...cardShip.map(cardRow));
    return { receive: receiveRows, ship: shipRows };
  });
