import { redirect } from "next/navigation";
import { shopAccess } from "@/lib/google-shops/page-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  await shopAccess(true);
  const params = await searchParams;
  const query = new URLSearchParams();
  if (params.connected) query.set("connected", params.connected);
  if (params.error) query.set("error", params.error);
  redirect("/dashboard/google-shops/connect" + (query.size ? "?" + query.toString() : ""));
}
