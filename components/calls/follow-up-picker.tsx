"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { followUpPresets, fromIstInputValue, toIstInputValue } from "@/lib/domain/follow-up";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Quick chips (+2h, This evening 6 pm, Tomorrow 11 am, +3 days, +1 week) plus a date-time field, all in IST. */
export function FollowUpPicker({
  value,
  onChange,
  id,
  invalid,
}: {
  value: Date | null;
  onChange: (d: Date | null) => void;
  id: string;
  invalid?: boolean;
}) {
  const [now] = useState(() => new Date());
  const presets = followUpPresets(now);
  const selectedKey = value ? presets.find((p) => p.at.getTime() === value.getTime())?.key : undefined;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick follow-up times">
        {presets.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={selectedKey === p.key}
            onClick={() => onChange(p.at)}
            className={cn(
              "h-10 rounded-full border px-3 text-sm whitespace-nowrap transition-colors",
              selectedKey === p.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <CalendarClock className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <Input
          id={id}
          type="datetime-local"
          className="h-10 max-w-60"
          min={toIstInputValue(now)}
          value={value ? toIstInputValue(value) : ""}
          aria-invalid={invalid}
          onChange={(e) => onChange(fromIstInputValue(e.target.value))}
        />
        <span className="text-muted-foreground text-xs">IST</span>
      </div>
      {value && (
        <p className="text-sm" aria-live="polite">
          Next follow-up: <span className="font-medium">{fmtDateTime(value)}</span>{" "}
          <span className="text-muted-foreground">({fmtRelative(value, now.getTime())})</span>
        </p>
      )}
    </div>
  );
}
