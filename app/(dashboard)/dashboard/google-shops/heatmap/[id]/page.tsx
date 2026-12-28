import Heatmap from "@/components/organisms/google-shops/heatmap";
import { shopAccess } from "@/lib/google-shops/page-access";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Heatmap canManage={await shopAccess()} params={params} />;
}
