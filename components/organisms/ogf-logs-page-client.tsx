"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CallFollowUpMailLogsPanel } from "@/components/organisms/call-follow-up-mail-logs-panel";
import { DailySalesSmsLogsPanel } from "@/components/organisms/daily-sales-sms-logs-panel";
import { OgfEmailLogsPanel } from "@/components/organisms/ogf-email-logs-panel";
import type {
  CallFollowUpMailLogDto,
  DailySalesSmsLogDto,
  NightlyLogsPagination,
  OgfEmailLogDto,
} from "@/lib/nightly-logs";

type Props = {
  ogfConfigured: boolean;
  ogfLogs: OgfEmailLogDto[];
  ogfPagination: NightlyLogsPagination;
  smsLogs: DailySalesSmsLogDto[];
  smsPagination: NightlyLogsPagination;
  callFollowUpLogs: CallFollowUpMailLogDto[];
  callFollowUpPagination: NightlyLogsPagination;
  /** ?tab= from the URL (reminder bubble links to call-follow-up). */
  initialTab?: string;
  /** logs.call_follow_up_mail only: show just the Call Follow-up Mail tab. */
  callFollowUpOnly?: boolean;
};

export function OgfLogsPageClient({
  ogfConfigured,
  ogfLogs,
  ogfPagination,
  smsLogs,
  smsPagination,
  callFollowUpLogs,
  callFollowUpPagination,
  initialTab = "ogf",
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
        <TabsTrigger value="ogf" className="px-3 py-1.5">
          OGF email
          <span className="ml-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {ogfPagination.total}
          </span>
        </TabsTrigger>
        <TabsTrigger value="sms" className="px-3 py-1.5">
          Daily sales SMS
          <span className="ml-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {smsPagination.total}
          </span>
        </TabsTrigger>
        <TabsTrigger value="call-follow-up" className="px-3 py-1.5">
          Call Follow-up Mail
          <span className="ml-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {callFollowUpPagination.total}
          </span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="ogf" className="mt-0 outline-none">
        <OgfEmailLogsPanel
          initialLogs={ogfLogs}
          initialPagination={ogfPagination}
          ogfConfigured={ogfConfigured}
        />
      </TabsContent>

      <TabsContent value="sms" className="mt-0 outline-none">
        <DailySalesSmsLogsPanel
          initialLogs={smsLogs}
          initialPagination={smsPagination}
          showSendForDate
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
