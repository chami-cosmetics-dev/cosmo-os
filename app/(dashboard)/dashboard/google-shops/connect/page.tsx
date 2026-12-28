import Connect from "@/components/organisms/google-shops/connect";
import { shopAccess } from "@/lib/google-shops/page-access";
import { connectionList } from "@/lib/google-shops/settings";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  await shopAccess(true);
  const params = await searchParams;
  const initial = await connectionList();
  return (
    <Connect
      initial={initial}
      message={params.error || (params.connected ? "Connected " + params.connected : undefined)}
    />
  );
}
