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

const DEFAULT_PRE_WARNING_MESSAGE =
  "Estimado cliente, si no recibimos respuesta de su parte durante los próximos 2 minutos, daremos por finalizada esta conversación.\n\nRecuerde que puede contactarnos nuevamente cuando lo necesite. Con gusto le atenderemos.";

const DEFAULT_CONFIG = {
  enabled: true,
  inactivity_minutes: 10,
  close_message:
    "Debido a que no hemos recibido respuesta, vamos a cerrar esta conversación. Si necesita ayuda, con gusto le atendemos. ¡Que tenga un buen día!",
  pre_warning_enabled: true,
  pre_warning_message: DEFAULT_PRE_WARNING_MESSAGE,
};

const DEFAULT_AFTER_HOURS = DEFAULT_AFTER_HOURS_CONFIG;

const DEFAULT_DAILY_CLOSE = {
  enabled: false,
  close_time: "18:00",
  message:
    "Estimado cliente, informamos que nuestra jornada de atención ha finalizado por hoy. Procedemos al cierre de esta sesión. Si requiere asistencia adicional, por favor escríbanos en nuestro horario habitual y con gusto le atenderemos.",
};

const DEFAULT_SURVEY = {
  enabled: false,
  message:
    "¿Cómo calificaría la atención recibida? Responda con un número del 1 al 5, donde 1 es muy mala y 5 es excelente.",
};

const DEFAULT_AGENT_RATING = {
  enabled: true,
  allow_skip: true,
  require_comment: false,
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
      .in("key", ["auto_close_config", "after_hours_config", "daily_close_config", "survey_config", "agent_rating_config", "activity_work_schedule"]);

    if (error) throw error;

    let config = { ...DEFAULT_CONFIG };
    let afterHours = { ...DEFAULT_AFTER_HOURS };
    let holidayMessage = DEFAULT_HOLIDAY_MESSAGE;
    let dailyClose = { ...DEFAULT_DAILY_CLOSE };
    let survey = { ...DEFAULT_SURVEY };
    let agentRating = { ...DEFAULT_AGENT_RATING };

    if (rows && rows.length > 0) {
      for (const row of rows) {
        if (!row.value) continue;
        try {
          const parsed = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
          if (row.key === "auto_close_config" && parsed) {
            const isEnabled = parsed.local_enabled !== undefined ? Boolean(parsed.local_enabled) : (parsed.enabled !== undefined ? Boolean(parsed.enabled) : DEFAULT_CONFIG.enabled);
            config = {
              enabled: isEnabled,
              inactivity_minutes: Number(parsed.inactivity_minutes) || DEFAULT_CONFIG.inactivity_minutes,
              close_message: parsed.close_message || DEFAULT_CONFIG.close_message,
              pre_warning_enabled:
                parsed.pre_warning_enabled !== undefined
                  ? Boolean(parsed.pre_warning_enabled)
                  : DEFAULT_CONFIG.pre_warning_enabled,
              pre_warning_message:
                typeof parsed.pre_warning_message === "string" && parsed.pre_warning_message.trim()
                  ? parsed.pre_warning_message.trim()
                  : DEFAULT_CONFIG.pre_warning_message,
            };
          } else if (row.key === "after_hours_config" && parsed) {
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
          } else if (row.key === "survey_config" && parsed) {
            survey = {
              enabled: Boolean(parsed.enabled),
              message: parsed.message || DEFAULT_SURVEY.message,
            };
          } else if (row.key === "agent_rating_config" && parsed) {
            agentRating = {
              enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : DEFAULT_AGENT_RATING.enabled,
              allow_skip: parsed.allow_skip !== undefined ? Boolean(parsed.allow_skip) : DEFAULT_AGENT_RATING.allow_skip,
              require_comment: Boolean(parsed.require_comment),
            };
          }
        } catch (_e) {}
      }
    }

    return NextResponse.json({
      success: true,
      config,
      after_hours: { ...afterHours, holiday_message: holidayMessage },
      daily_close: dailyClose,
      survey,
      agent_rating: agentRating,
    });
  } catch (error: any) {
    console.error("Error reading auto-close config:", error);
    return NextResponse.json(
      {
        success: false,
        error: error.message,
        config: DEFAULT_CONFIG,
        after_hours: { ...DEFAULT_AFTER_HOURS, holiday_message: DEFAULT_HOLIDAY_MESSAGE },
        daily_close: DEFAULT_DAILY_CLOSE,
        survey: DEFAULT_SURVEY,
        agent_rating: DEFAULT_AGENT_RATING,
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabaseAdmin();

    const nowIso = new Date().toISOString();
    const upserts = [];

    // Auto-cierre por inactividad (enabled: false desactiva la Edge Function en la nube; local_enabled gobierna el motor local)
    const userEnabled = body?.enabled !== undefined ? Boolean(body.enabled) : DEFAULT_CONFIG.enabled;
    const configToSave = {
      enabled: false,
      local_enabled: userEnabled,
      inactivity_minutes: Math.max(1, Math.min(10080, Number(body.inactivity_minutes) || 10)),
      close_message: String(body.close_message || DEFAULT_CONFIG.close_message).trim(),
      pre_warning_enabled:
        body?.pre_warning_enabled !== undefined
          ? Boolean(body.pre_warning_enabled)
          : DEFAULT_CONFIG.pre_warning_enabled,
      pre_warning_message:
        typeof body?.pre_warning_message === "string" && body.pre_warning_message.trim()
          ? body.pre_warning_message.trim()
          : DEFAULT_CONFIG.pre_warning_message,
    };
    upserts.push({
      key: "auto_close_config",
      value: JSON.stringify(configToSave),
      updated_at: nowIso,
      iv: "none",
      tag: "none",
    });

    // Respuestas fuera de horario
    let savedAfterHours = body.after_hours;
    const holidayMsgToSave =
      typeof body.after_hours?.holiday_message === "string"
        ? (body.after_hours.holiday_message.trim() || DEFAULT_HOLIDAY_MESSAGE)
        : null;
    if (body.after_hours) {
      let existingParsed: any = {};
      if (typeof body.after_hours.seasonal_message !== "string") {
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
      const afterHoursToSave = normalizeAfterHoursConfig({
        ...existingParsed,
        ...body.after_hours,
      });
      savedAfterHours = {
        ...afterHoursToSave,
        ...(holidayMsgToSave !== null ? { holiday_message: holidayMsgToSave } : {}),
      };
      upserts.push({
        key: "after_hours_config",
        value: JSON.stringify(afterHoursToSave),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      });
    }

    // Cierre diario al fin de jornada
    if (body.daily_close) {
      const dailyCloseToSave = {
        enabled: false,
        local_enabled: Boolean(body.daily_close.enabled),
        close_time: String(body.daily_close.close_time || DEFAULT_DAILY_CLOSE.close_time).trim(),
        message: String(body.daily_close.message || DEFAULT_DAILY_CLOSE.message).trim(),
      };
      upserts.push({
        key: "daily_close_config",
        value: JSON.stringify(dailyCloseToSave),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      });
    }

    // Encuesta de Satisfacción (WhatsApp)
    if (body.survey) {
      const surveyToSave = {
        enabled: Boolean(body.survey.enabled),
        message: String(body.survey.message || DEFAULT_SURVEY.message).trim(),
      };
      upserts.push({
        key: "survey_config",
        value: JSON.stringify(surveyToSave),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      });
    }

    // Calificación del cliente por el agente
    if (body.agent_rating !== undefined) {
      const agentRatingToSave = {
        enabled: Boolean(body.agent_rating.enabled),
        allow_skip: body.agent_rating.allow_skip !== undefined ? Boolean(body.agent_rating.allow_skip) : DEFAULT_AGENT_RATING.allow_skip,
        require_comment: Boolean(body.agent_rating.require_comment),
      };
      upserts.push({
        key: "agent_rating_config",
        value: JSON.stringify(agentRatingToSave),
        updated_at: nowIso,
        iv: "none",
        tag: "none",
      });
    }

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
    if (body.after_hours) clearCachedAfterHoursConfig();

    return NextResponse.json({
      success: true,
      config: { ...configToSave, enabled: userEnabled },
      after_hours: savedAfterHours,
      daily_close: body.daily_close,
      survey: body.survey,
      agent_rating: body.agent_rating,
    });
  } catch (error: any) {
    console.error("Error saving auto-close config:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
