import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { shopAccess } from "@/lib/google-shops/page-access";
import { Card, CardHeader, CardContent, CardTitle } from "@/components/ui/card";
import Overview from "@/components/organisms/google-shops/overview";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

async function ScanOverview({ canManage }: { canManage: boolean }) {
  let result;
  try {
    result = await Promise.all([
      prisma.googleShopScan.findMany({
        take: 5,
        orderBy: { createdAt: "desc" },
        select: { id: true, businessName: true, keyword: true, avgRank: true },
      }),
      prisma.googleShopScan.aggregate({ _count: true, _avg: { avgRank: true, top3Pct: true } }),
    ]);
  } catch {
    return <Card className="m-4"><CardContent>
      <p role="alert" className="text-sm text-destructive">Saved scans could not be loaded. Refresh the page to try again.</p>
    </CardContent></Card>;
  }
  const [recent, summary] = result;
  return (
      <Card className="m-4">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Saved rank scans</CardTitle>
          <div className="flex gap-2">
            <Button asChild variant="outline"><Link href="/dashboard/google-shops/scans">Scan history</Link></Button>
            {canManage && <Button asChild><Link href="/dashboard/google-shops/new">New scan</Link></Button>}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-3">
            {[
              ["Saved scans", summary._count.toLocaleString()],
              ["Average scan rank", summary._avg.avgRank?.toFixed(1) ?? "—"],
              ["Average top 3 coverage", summary._avg.top3Pct == null ? "—" : `${summary._avg.top3Pct.toFixed(1)}%`],
            ].map(([label, value]) => <div key={label} className="rounded-lg border p-4">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold">{value}</dd>
            </div>)}
          </dl>
          <p className="text-xs text-muted-foreground">All saved scans, including partial scans. Averages exclude unavailable values.</p>
          <h2 className="text-sm font-semibold">Recent rank scans</h2>
          <div className="divide-y">
          {!recent.length && <p className="text-muted-foreground">No scans saved yet.</p>}
          {recent.map((s) => (
            <Link
              className="flex flex-wrap justify-between gap-2 py-2 text-sm hover:underline"
              key={s.id}
              href={"/dashboard/google-shops/heatmap/" + s.id}
            >
              <span>
                {s.businessName} · {s.keyword}
              </span>
              <span>Average rank {s.avgRank ?? "—"}</span>
            </Link>
          ))}
          </div>
        </CardContent>
      </Card>
  );
}

export default async function Page() {
  const canManage = await shopAccess();
  return (
    <>
      <Suspense fallback={<p role="status" className="m-4 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="size-4 animate-spin" /> Loading saved scans...</p>}>
        <ScanOverview canManage={canManage} />
      </Suspense>
      <Overview />
    </>
  );
}
