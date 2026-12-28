"use client";
import { useState } from "react";
import { Loader2, Plus, Store } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";

type Location = {
  id: string;
  displayName: string;
  address: string | null;
  isEnabled: boolean;
};
type Connection = { id: string; googleEmail: string; status: string; locations: Location[] };
type Choice = { name: string; title?: string; accountName?: string };
const api = "/api/google-shops/";
async function request(path: string, method = "GET", body?: unknown) {
  const res = await fetch(api + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not update Google shops.");
  return data;
}

export default function Connect({
  initial,
  message,
}: {
  initial: { connections: Connection[] };
  message?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(message || "");
  const [active, setActive] = useState("");
  const [accounts, setAccounts] = useState<Choice[]>([]);
  const [account, setAccount] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  async function run(key: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Operation failed.");
    } finally {
      setBusy("");
    }
  }
  function save(key: string, path: string, method: string, data: unknown) {
    return run(key, async () => {
      await request(path, method, data);
      if (method !== "PATCH") {
        setActive("");
        setSelected([]);
      }
      notify.success("Changes saved.");
      router.refresh();
    });
  }
  const progress = (key: string, label: string) =>
    busy === key ? (
      <>
        <Loader2 aria-hidden="true" className="animate-spin" />
        Working…
      </>
    ) : (
      label
    );
  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Google shops</h1>
          <p className="text-sm text-muted-foreground">
            Manage Google Business Profile connections and locations.
          </p>
        </div>
        <Button asChild>
          <a href={api + "auth"} aria-disabled={!!busy} onClick={(event) => { if (busy) event.preventDefault(); }}>
            <Plus /> Connect Google account
          </a>
        </Button>
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <fieldset disabled={!!busy} className="space-y-4">
        {!initial.connections.length && (
          <Card>
            <CardContent>Connect a Google account to choose locations.</CardContent>
          </Card>
        )}
        {initial.connections.map((c) => (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle className="flex min-w-0 items-start gap-2">
                <Store className="size-5 shrink-0" />
                <span className="min-w-0 break-all">{c.googleEmail}</span>
              </CardTitle>
              <CardDescription>
                {c.status === "CONNECTED" ? "Connected" : "Reconnect required"} · {c.locations.length} saved
                locations
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {c.status === "CONNECTED" ? (
                  <>
                    <Button
                      onClick={() =>
                        run(c.id, async () => {
                          setAccount("");
                          setChoices([]);
                          setSelected([]);
                          setActive("");
                          const data = await request("connections?connectionId=" + c.id);
                          if (!data.accounts.length) throw new Error("Google returned no business accounts.");
                          setAccounts(data.accounts);
                          setActive(c.id);
                        })
                      }
                    >
                      {progress(c.id, "Choose locations")}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        if (
                          confirm(
                            "Disconnect this account from Cosmo? Saved locations will be kept. Google access in other apps will continue.",
                          )
                        )
                          void save("disconnect" + c.id, "connections", "DELETE", { connectionId: c.id });
                      }}
                    >
                      {progress("disconnect" + c.id, "Disconnect")}
                    </Button>
                  </>
                ) : (
                  <Button asChild>
                    <a href={api + "auth"} aria-disabled={!!busy} onClick={(event) => { if (busy) event.preventDefault(); }}>Reconnect</a>
                  </Button>
                )}
              </div>
              {active === c.id && (
                <div className="space-y-3 rounded-lg bg-muted p-4">
                  <select
                    aria-label="Business account"
                    className="w-full rounded-md border p-2 min-w-0 bg-background text-foreground"
                    value={account}
                    onChange={(e) => {
                      const name = e.target.value;
                      setAccount(name);
                      setChoices([]);
                      setSelected([]);
                      if (name)
                        void run("locations", async () => {
                          const data = await request(
                            "connections?" + new URLSearchParams({ connectionId: c.id, account: name }),
                          );
                          setChoices(data.locations);
                          if (!data.locations.length)
                            setNotice("No locations found for this business account.");
                        });
                    }}
                  >
                    <option value="">Choose a business account</option>
                    {accounts.map((a) => (
                      <option key={a.name} value={a.name}>
                        {a.accountName || a.name}
                      </option>
                    ))}
                  </select>
                  {busy === "locations" && <Loader2 className="animate-spin" />}
                  {choices.map((l) => (
                    <label className="flex min-w-0 items-center gap-2 break-all text-sm font-medium" key={l.name}>
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={selected.includes(l.name)}
                        onChange={(event) =>
                          setSelected((old) =>
                            event.target.checked ? [...old, l.name] : old.filter((x) => x !== l.name),
                          )
                        }
                      />
                      {l.title} · {l.name}
                    </label>
                  ))}
                  <Button
                    disabled={!selected.length}
                    onClick={() =>
                      save("add", "connections", "POST", { connectionId: c.id, account, selected })
                    }
                  >
                    {progress("add", "Save selected")}
                  </Button>
                </div>
              )}
              {c.locations.map((l) => (
                <form
                  key={l.id}
                  className="grid min-w-0 gap-3 border-t pt-4 sm:grid-cols-[1fr_auto] sm:items-center"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    void save(l.id, "connections", "PATCH", {
                      id: l.id,
                      isEnabled: form.has("enabled"),
                    });
                  }}
                >
                  <div>
                    <label className="flex min-w-0 items-center gap-2 break-all text-sm font-medium">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        name="enabled"
                        defaultChecked={l.isEnabled}
                      />
                      {l.displayName}
                    </label>
                    <p className="mt-1 text-xs text-muted-foreground">{l.address}</p>
                  </div>
                  <Button variant="outline" type="submit">
                    {progress(l.id, "Save")}
                  </Button>
                </form>
              ))}
            </CardContent>
          </Card>
        ))}
      </fieldset>
    </div>
  );
}
