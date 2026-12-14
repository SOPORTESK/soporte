import { NextRequest, NextResponse } from "next/server";
import { getWorkSchedule, saveWorkSchedule, getAgentSchedule, saveAgentSchedule } from "@/lib/activity-db";
import { createServiceClient } from "@/lib/supabase/service";
import {
  DEFAULT_SEASONAL_CLOSURE_MSG,
  normalizeAfterHoursConfig,
  clearCachedAfterHoursConfig,
} from "@/lib/after-hours";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const agentEmail = req.nextUrl.searchParams.get("agentEmail");
    const globalConfig = await getWorkSchedule();
    if (agentEmail) {
      const schedule = await getAgentSchedule(agentEmail);
      return NextResponse.json({
        success: true,
        ...schedule,
        toleranceMinutes: Math.max(1, Number(globalConfig.toleranceMinutes) || 3),
      });
    }
    let seasonalMessage = DEFAULT_SEASONAL_CLOSURE_MSG;
    try {
      const supabase = createServiceClient();
      const { data: ahRow } = await supabase
        .from("sek_app_settings")
        .select("value")
        .eq("key", "after_hours_config")
        .maybeSingle();
      if (ahRow?.value) {
        const parsed = typeof ahRow.value === "string" ? JSON.parse(ahRow.value) : ahRow.value;
        seasonalMessage = normalizeAfterHoursConfig(parsed).seasonal_message;
      }
    } catch {}
    return NextResponse.json({ success: true, ...globalConfig, seasonalMessage });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { agentEmail, custom, scheduleStart, scheduleEnd, scheduleEnabled, workDays, targetDailyHours, toleranceMinutes, useMixedSchedule, daySchedules, holidays, holidayMessage, seasonalMessage } = body;

    if (agentEmail) {
      await saveAgentSchedule(agentEmail, {
        custom: custom !== undefined ? Boolean(custom) : true,
        scheduleStart: scheduleStart || "08:00",
        scheduleEnd: scheduleEnd || "17:00",
        scheduleEnabled: scheduleEnabled !== undefined ? Boolean(scheduleEnabled) : true,
        workDays: Array.isArray(workDays) && workDays.length > 0 ? workDays : [1, 2, 3, 4, 5],
        targetDailyHours: Number(targetDailyHours) || 8,
        useMixedSchedule: Boolean(useMixedSchedule),
        daySchedules: daySchedules && typeof daySchedules === "object" ? daySchedules : undefined,
      });
      return NextResponse.json({ success: true });
    }

    await saveWorkSchedule({
      scheduleStart: scheduleStart || "08:00",
      scheduleEnd: scheduleEnd || "17:00",
      scheduleEnabled: scheduleEnabled !== undefined ? Boolean(scheduleEnabled) : true,
      workDays: Array.isArray(workDays) && workDays.length > 0 ? workDays : [1, 2, 3, 4, 5],
      targetDailyHours: Number(targetDailyHours) || 8,
      toleranceMinutes: Math.max(1, Number(toleranceMinutes) || 3),
      useMixedSchedule: Boolean(useMixedSchedule),
      daySchedules: daySchedules && typeof daySchedules === "object" ? daySchedules : undefined,
      holidays: Array.isArray(holidays) ? holidays : undefined,
      holidayMessage: typeof holidayMessage === "string" ? holidayMessage : undefined,
    });

    if (typeof seasonalMessage === "string") {
      const supabase = createServiceClient();
      const { data: existingRow } = await supabase
        .from("sek_app_settings")
        .select("value")
        .eq("key", "after_hours_config")
        .maybeSingle();
      let currentParsed: any = {};
      if (existingRow?.value) {
        try {
          currentParsed = typeof existingRow.value === "string" ? JSON.parse(existingRow.value) : existingRow.value;
        } catch {}
      }
      const nextAfterHours = normalizeAfterHoursConfig({
        ...currentParsed,
        seasonal_message: seasonalMessage,
      });
      await supabase.from("sek_app_settings").upsert(
        {
          key: "after_hours_config",
          value: JSON.stringify(nextAfterHours),
          iv: "none",
          tag: "none",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      clearCachedAfterHoursConfig();
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
