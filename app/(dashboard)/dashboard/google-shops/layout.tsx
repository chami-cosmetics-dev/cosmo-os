import { shopAccess } from "@/lib/google-shops/page-access";

export default async function Layout({ children }: { children: React.ReactNode }) {
  // Each page enforces its specific permission; Connect also supports connection-only roles.
  await shopAccess("any");
  return (
    <div className="min-w-0 w-full dark:[color-scheme:dark]">
      {children}
    </div>
  );
}
