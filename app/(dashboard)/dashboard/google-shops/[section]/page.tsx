import { notFound, redirect } from "next/navigation";
import { shopAccess } from "@/lib/google-shops/page-access";
import View0 from "@/components/organisms/google-shops/new";
import View1 from "@/components/organisms/google-shops/scans";
import View2 from "@/components/organisms/google-shops/reviews";
import View3 from "@/components/organisms/google-shops/posts";
import View4 from "@/components/organisms/google-shops/scheduled-posts";
import View5 from "@/components/organisms/google-shops/performance";
import View6 from "@/components/organisms/google-shops/review-counter";
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const canManage = await shopAccess();
  const { section } = await params;
  if (!canManage && (section === "new" || section === "posts")) redirect("/dashboard/google-shops");
  switch (section) {
    case "new":
      return <View0 />;
    case "scans":
      return <View1 canManage={canManage} />;
    case "reviews":
      return <View2 canManage={canManage} />;
    case "posts":
      return <View3 />;
    case "scheduled-posts":
      return <View4 canManage={canManage} />;
    case "performance":
      return <View5 />;
    case "review-counter":
      return <View6 canManage={canManage} />;
    default:
      notFound();
  }
}
