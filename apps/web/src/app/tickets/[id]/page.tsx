import { notFound } from "next/navigation";
import { getTicket, parseTicketId } from "./data";
import { TicketView } from "./TicketView";

export default async function TicketPage({ params }: PageProps<"/tickets/[id]">) {
  const { id: raw } = await params;
  const id = parseTicketId(raw);
  if (id === null) notFound();
  const ticket = await getTicket(id);
  if (!ticket) notFound();
  return <TicketView ticket={ticket} />;
}
