import type { Metadata } from "next";
import { MyDay } from "@/components/queue/my-day";
import { requireRole } from "@/lib/auth/guards";

export const metadata: Metadata = { title: "My Day" };

export default async function MyDayPage() {
  const user = await requireRole("caller");
  return <MyDay firstName={user.name.split(" ")[0]} />;
}
