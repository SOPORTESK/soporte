import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  DEFAULT_AFTER_HOURS_CONFIG,
  normalizeAfterHoursConfig,
  clearCachedAfterHoursConfig,
} from "@/lib/after-hours";
import { DEFAULT_HOLIDAY_MESSAGE } from "@/lib/cr-holidays";
import { getWorkSchedule, saveWorkSchedule } from "@/lib/activity-db";

export const runtime = "nodejs";

const DEFAULT_AFTER_HOURS = DEFAULT_AFTER_HOURS_CONFIG;

const DEFAULT_DAILY_CLOSE = {
  enabled: false,
  close_time: "18:00",
  message:
    "Estimado cliente, informamos que nuestra jornada de atención ha finalizado por hoy. Procedemos al cierre de esta sesión. Si requiere asistencia adicional, por favor escríbanos en nuestro horario habitual y con gusto le atenderemos.",
};

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();

    const { data: rows, error } = await supabase
      .from("sek_app_settings")
      .select("key, value")
      .in("key", ["after_hours_config", "daily_close_config", "activity_work_schedule"]);

    if (error) throw error;
    clearCachedAfterHoursConfig();

    let afterHours = { ...DEFAULT_AFTER_HOURS };
    let holidayMessage = DEFAULT_HOLIDAY_MESSAGE;
    let dailyClose = { ...DEFAULT_DAILY_CLOSE };

    if (rows && rows.length > 0) {
      for (const row of rows) {
        if (!row.value) continue;
        try {
          const parsed = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
          if (row.key === "after_hours_config" && parsed) {
            afterHours = normalizeAfterHoursConfig(parsed);
          } else if (row.key === "activity_work_schedule" && parsed) {
            if (typeof parsed.holidayMessage === "string" && parsed.holidayMessage.trim()) {
              holidayMessage = parsed.holidayMessage.trim();
            }
          } else if (row.key === "daily_close_config" && parsed) {
            const isDailyEnabled = parsed.local_enabled !== undefined ? Boolean(parsed.local_enabled) : Boolean(parsed.enabled);
            dailyClose = {
              enabled: isDailyEnabled,
              close_time: parsed.close_time || DEFAULT_DAILY_CLOSE.close_time,
              message: parsed.message || DEFAULT_DAILY_CLOSE.message,
            };
          }
        } catch (_parseErr) {
          // Mantener defaults si hay error de formato
        }
      }
    }

    return NextResponse.json({
      success: true,
      after_hours: { ...afterHours, holiday_message: holidayMessage },
      daily_close: dailyClose,
    });
  } catch (error: any) {
    console.error("Error fetching after-hours and daily-close config:", error);
    return NextResponse.json(
      {
        success: false,
        error: error.message,
        after_hours: { ...DEFAULT_AFTER_HOURS, holiday_message: DEFAULT_HOLIDAY_MESSAGE },
        daily_close: DEFAULT_DAILY_CLOSE,
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabaseAdmin();

    let existingParsed: any = {};
    if (typeof body?.after_hours?.seasonal_message !== "string") {
      const { data: existingRow } = await supabase
        .from("sek_app_settings")
        .select("value")
        .eq("key", "after_hours_config")
        .maybeSingle();
      if (existingRow?.value) {
        try {
          existingParsed = typeof existingRow.value === "string" ? JSON.parse(existingRow.value) : existingRow.value;
        } catch {}
      }
    }
    const afterHours = normalizeAfterHoursConfig({
      ...existingParsed,
      ...(body?.after_hours || {}),
    });
    const holidayMsgToSave =
      typeof body?.after_hours?.holiday_message === "string"
        ? (body.after_hours.holiday_message.trim() || DEFAULT_HOLIDAY_MESSAGE)
        : null;

    const dailyUserEnabled = Boolean(body?.daily_close?.enabled);
    const dailyClose = {
      enabled: dailyUserEnabled,
      close_time: String(body?.daily_close?.close_time || DEFAULT_DAILY_CLOSE.close_time).trim(),
      message: String(body?.daily_close?.message || DEFAULT_DAILY_CLOSE.message).trim(),
    };

    const dailyCloseToStore = {
      ...dailyClose,
      enabled: false,
      local_enabled: dailyUserEnabled,
    };

    const nowIso = new Date().toISOString();

    const upserts = [
      {
        key: "after_hours_config",
        value: JSON.stringify(afterHours),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      },
      {
        key: "daily_close_config",
        value: JSON.stringify(dailyCloseToStore),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      },
    ];

    const { error } = await supabase
      .from("sek_app_settings")
      .upsert(upserts, { onConflict: "key" });

    if (error) throw error;
    if (holidayMsgToSave !== null) {
      const existingSchedule = await getWorkSchedule();
      await saveWorkSchedule({
        ...existingSchedule,
        holidayMessage: holidayMsgToSave,
      });
    }
    clearCachedAfterHoursConfig();

    return NextResponse.json({
      success: true,
      after_hours: {
        ...afterHours,
        ...(holidayMsgToSave !== null ? { holiday_message: holidayMsgToSave } : {}),
      },
      daily_close: dailyClose,
    });
  } catch (error: any) {
    console.error("Error saving after-hours and daily-close config:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
