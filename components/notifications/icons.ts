import { AlarmClock, Bell, CalendarClock, Inbox, MessageCircle, Sun, UserPlus } from "lucide-react";
import type { NotificationType } from "@/lib/db/queries/notifications";

export const NOTIFICATION_ICON: Record<NotificationType, typeof Bell> = {
  lead_assigned: UserPlus,
  reenquiry: UserPlus,
  follow_up_due: CalendarClock,
  follow_up_overdue: AlarmClock,
  unattended: Inbox,
  daily_digest: Sun,
  system: Bell,
  whatsapp_message: MessageCircle,
};
