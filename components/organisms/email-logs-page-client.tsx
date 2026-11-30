"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CallFollowUpMailLogsPanel } from "@/components/organisms/call-follow-up-mail-logs-panel";
import { StockHealthMailLogsPanel } from "@/components/organisms/stock-health-mail-logs-panel";
import type { CallFollowUpMailLogDto, NightlyLogsPagination } from "@/lib/nightly-logs";
import type { StockHealthMailLogDto } from "@/lib/stock-health/mail-logs-types";

type Props = {
  stockHealthLogs: StockHealthMailLogDto[];
  stockHealthPagination: NightlyLogsPagination;
  callFollowUpLogs: CallFollowUpMailLogDto[];
  callFollowUpPagination: NightlyLogsPagination;
  /** ?tab= from the URL (reminder bubble / bell link to call-follow-up). */
  initialTab?: string;
  /** logs.call_follow_up_mail only: show just the Call Follow-up Mail log. */
  callFollowUpOnly?: boolean;
};

/** Email Logs: Stock Health Mails + Call Follow-up Mail. */
export function EmailLogsPageClient({
  stockHealthLogs,
  stockHealthPagination,
  callFollowUpLogs,
  callFollowUpPagination,
  initialTab = "stock-health",
  callFollowUpOnly = false,
}: Props) {
  if (callFollowUpOnly) {
    return (
      <CallFollowUpMailLogsPanel
        initialLogs={callFollowUpLogs}
        initialPagination={callFollowUpPagination}
      />
    );
  }
  return (
    <Tabs defaultValue={initialTab} className="gap-5">
      <TabsList className="h-auto w-full justify-start gap-1 sm:w-fit">
        <TabsTrigger value="stock-health" className="px-3 py-1.5">
          Stock Health Mails
          <span className="ml-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {stockHealthPagination.total}
          </span>
        </TabsTrigger>
        <TabsTrigger value="call-follow-up" className="px-3 py-1.5">
          Call Follow-up Mail
          <span className="ml-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {callFollowUpPagination.total}
          </span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="stock-health" className="mt-0 outline-none">
        <StockHealthMailLogsPanel
          initialLogs={stockHealthLogs}
          initialPagination={stockHealthPagination}
        />
      </TabsContent>

      <TabsContent value="call-follow-up" className="mt-0 outline-none">
        <CallFollowUpMailLogsPanel
          initialLogs={callFollowUpLogs}
          initialPagination={callFollowUpPagination}
        />
      </TabsContent>
    </Tabs>
  );
}
