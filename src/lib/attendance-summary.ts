import { getDateStrCR } from "@/lib/cr-holidays";
import type { AttendanceDayRecord, AttendanceSummary, OffScheduleBreakdown } from "@/lib/schedule-engine";

export function describeOffScheduleType(
  offSchedule?: OffScheduleBreakdown | null,
  isWorkDay = true,
  isHoliday = false,
  holidayName?: string | null
): string {
  if (!isWorkDay) {
    return isHoliday
      ? `Hora Roja 2× (Feriado${holidayName ? `: ${holidayName}` : ""})`
      : "Hora Roja 2× (Día Libre)";
  }
  const hasRed = (offSchedule?.redMinutes || 0) >= 5;
  const hasDay = (offSchedule?.dayExtraMinutes || 0) >= 5;
  if (hasRed && hasDay) return "Mixta (Roja 2× + Diurna 1.5×)";
  if (hasRed) return "Hora Roja 2× (Nocturna)";
  if (hasDay) return "Extra Diurna 1.5×";
  return "Extra Fuera de Turno";
}

/**
 * Aplica en orden cronológico (FIFO) el banco global de horas extras marcadas como
 * `overtimeStatus === "compensated"` (usando su equivalente compensable 2× / 1.5×)
 * para descontar la inactividad y salidas anticipadas del período.
 * Espera `records` ordenados cronológicamente (más antiguo -> más reciente).
 */
export function allocateOvertimeCompensation(records: AttendanceDayRecord[]): {
  rawIdleMinutes: number;
  compensatedIdleMinutes: number;
  netIdleMinutes: number;
  poolRealMinutes: number;
  poolEquivalentMinutes: number;
  remainingPoolMinutes: number;
  allocationsByOtId: Map<string, Array<{ date: string; dateFormatted: string; minutes: number }>>;
} {
  const allocationsByOtId = new Map<string, Array<{ date: string; dateFormatted: string; minutes: number }>>();
  let poolRealMinutes = 0;
  let poolEquivalentMinutes = 0;

  const sources: Array<{
    record: AttendanceDayRecord;
    otId: string;
    remaining: number;
  }> = [];

  for (const r of records) {
    r.rawIdleMinutes = r.idleMinutes;
    r.compensatedIdleMinutes = 0;
    if (r.overtimeStatus === "compensated" && r.overtimeMinutes > 0) {
      const equiv = Math.max(
        r.overtimeMinutes,
        r.overtimeEquivalentMinutes || r.offSchedule?.equivalentCompensationMinutes || r.overtimeMinutes
      );
      const otId = r.overtimeRequestId || `ot-${r.date}`;
      poolRealMinutes += r.overtimeMinutes;
      poolEquivalentMinutes += equiv;
      sources.push({ record: r, otId, remaining: equiv });
      allocationsByOtId.set(otId, []);
    }
  }

  let rawIdleMinutes = 0;
  let compensatedIdleMinutes = 0;

  for (const r of records) {
    const dayRawIdle = Math.max(0, r.idleMinutes || 0);
    rawIdleMinutes += dayRawIdle;
    if (dayRawIdle <= 0 || sources.length === 0) continue;

    let need = dayRawIdle;
    let coveredHere = 0;
    const fromDates: string[] = [];

    for (const src of sources) {
      if (need <= 0) break;
      if (src.remaining <= 0) continue;
      const take = Math.min(need, src.remaining);
      src.remaining -= take;
      need -= take;
      coveredHere += take;
      fromDates.push(`${src.record.dateFormatted} (-${take}m)`);

      const list = allocationsByOtId.get(src.otId) || [];
      list.push({ date: r.date, dateFormatted: r.dateFormatted, minutes: take });
      allocationsByOtId.set(src.otId, list);
    }

    if (coveredHere > 0) {
      compensatedIdleMinutes += coveredHere;
      r.idleMinutes = Math.max(0, dayRawIdle - coveredHere);
      r.compensatedIdleMinutes = coveredHere;
      const note = `Repuso ${coveredHere}m de inactividad con extras (${fromDates.join(", ")})`;
      r.compensationDetail = r.compensationDetail ? `${r.compensationDetail} · ${note}` : note;
      if (r.status === "salida_anticipada" && r.idleMinutes === 0) {
        r.status = "compensado";
      }
    }
  }

  for (const src of sources) {
    src.record.overtimeAppliedTo = allocationsByOtId.get(src.otId) || [];
  }

  const netIdleMinutes = Math.max(0, rawIdleMinutes - compensatedIdleMinutes);
  const remainingPoolMinutes = sources.reduce((acc, s) => acc + s.remaining, 0);

  return {
    rawIdleMinutes,
    compensatedIdleMinutes,
    netIdleMinutes,
    poolRealMinutes,
    poolEquivalentMinutes,
    remainingPoolMinutes,
    allocationsByOtId,
  };
}

/**
 * Devuelve el rango desde el inicio de la quincena calendario anterior hasta todayCR,
 * garantizando que tanto la quincena actual como la quincena previa vengan completas.
 */
export function getTwoQuincenasRangeCR(todayCR: string = getDateStrCR()): {
  startDate: string;
  endDate: string;
} {
  const [yStr, mStr, dStr] = todayCR.split("-");
  const y = parseInt(yStr, 10) || 2026;
  const m = parseInt(mStr, 10) || 1;
  const d = parseInt(dStr, 10) || 1;

  if (d <= 15) {
    const prevMonth = m === 1 ? 12 : m - 1;
    const prevYear = m === 1 ? y - 1 : y;
    return {
      startDate: `${prevYear}-${String(prevMonth).padStart(2, "0")}-16`,
      endDate: todayCR,
    };
  }

  return {
    startDate: `${yStr}-${mStr}-01`,
    endDate: todayCR,
  };
}

/**
 * Calcula las métricas ejecutivas (Summary) a partir de cualquier subconjunto de jornadas
 * (ej. una quincena específica o un rango completo), manteniendo consistencia 1:1 con el motor.
 */
export function summarizeAttendanceRecords(records: AttendanceDayRecord[]): AttendanceSummary {
  const approvedLeaveDaysCount = records.filter(
    (r) => r.status === "vacaciones" || r.status === "permiso" || r.leaveInfo?.status === "approved"
  ).length;
  const workDayRecords = records.filter((r) => r.isWorkDay);
  const attendedDays = workDayRecords.filter((r) => r.activeMinutes > 0 || r.justifiedMinutes > 0).length;
  const punctualDays = workDayRecords.filter(
    (r) => (r.activeMinutes > 0 || r.justifiedMinutes > 0) && (r.netLateMinutes || 0) === 0
  ).length;
  const compensatedDaysCount = workDayRecords.filter(
    (r) => (r.compensatedLateMinutes || 0) > 0 && (r.netLateMinutes || 0) === 0
  ).length;
  const totalCompensatedMinutes = workDayRecords.reduce(
    (acc, r) => acc + (r.compensatedLateMinutes || 0),
    0
  );
  const lateDaysCount = workDayRecords.filter((r) => (r.netLateMinutes || 0) > 0).length;
  const rawLateDaysCount = workDayRecords.filter((r) => (r.rawLateMinutes || 0) > 0).length;
  const totalLateMinutes = workDayRecords.reduce((acc, r) => acc + (r.rawLateMinutes || 0), 0);
  const totalNetLateMinutes = workDayRecords.reduce((acc, r) => acc + (r.netLateMinutes || 0), 0);
  const earlyLeaveCount = workDayRecords.filter((r) => r.earlyLeaveMinutes > 0).length;
  const totalEarlyLeaveMinutes = workDayRecords.reduce((acc, r) => acc + r.earlyLeaveMinutes, 0);
  const absentDaysCount = workDayRecords.filter((r) => r.status === "ausente").length;
  const scheduleChangeDaysCount = records.filter((r) => r.scheduleChangeDetected).length;
  const punctualityRate = attendedDays > 0 ? Math.round((punctualDays / attendedDays) * 100) : 100;

  const totalRequiredMinutes = workDayRecords
    .filter((r) => r.activeMinutes > 0 || r.justifiedMinutes > 0 || !r.isToday)
    .reduce((acc, r) => acc + (r.requiredDailyMinutes || 0), 0);
  const totalFulfilledMinutes = workDayRecords.reduce((acc, r) => acc + r.activeMinutes, 0);
  const netHoursBalanceMinutes = records.reduce((acc, r) => {
    if (r.isToday && r.isShiftActive) return acc;
    return acc + (r.dailyBalanceMinutes || 0);
  }, 0);
  const dailyGoalComplianceRate =
    totalRequiredMinutes > 0
      ? Math.min(100, Math.round((totalFulfilledMinutes / totalRequiredMinutes) * 100))
      : 100;

  const totalOvertimeApprovedMin = records
    .filter((r) => r.overtimeStatus === "approved")
    .reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalOvertimePendingMin = records
    .filter((r) => r.overtimeStatus === "pending")
    .reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalOvertimeCompensatedMin = records
    .filter((r) => r.overtimeStatus === "compensated")
    .reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalCompensatedIdleMinutes = records.reduce(
    (acc, r) => acc + (r.compensatedIdleMinutes || 0),
    0
  );
  const totalRedHoursMinutes = records.reduce((acc, r) => acc + (r.offSchedule?.redMinutes || 0), 0);
  const totalOffScheduleDayExtraMinutes = records.reduce(
    (acc, r) => acc + (r.offSchedule?.dayExtraMinutes || 0),
    0
  );
  const totalEquivalentCompensationMinutes = records.reduce(
    (acc, r) => acc + (r.offSchedule?.equivalentCompensationMinutes || 0),
    0
  );
  const redHoursDaysCount = records.filter((r) => (r.offSchedule?.redMinutes || 0) >= 5).length;

  const totalActiveMinutes = records.reduce((acc, r) => acc + r.activeMinutes, 0);
  const totalIdleMinutes = records.reduce((acc, r) => acc + r.idleMinutes, 0);
  const totalRestBreakMinutes = records.reduce((acc, r) => acc + r.restBreakMinutes, 0);
  const totalSanitaryMinutes = records.reduce((acc, r) => acc + r.sanitaryMinutes, 0);
  const totalJustifiedMinutes = records.reduce((acc, r) => acc + r.justifiedMinutes, 0);

  return {
    totalWorkDays: workDayRecords.length,
    attendedDays,
    punctualDays,
    compensatedDaysCount,
    totalCompensatedMinutes,
    punctualityRate,
    lateDaysCount,
    rawLateDaysCount,
    totalLateMinutes,
    totalNetLateMinutes,
    earlyLeaveCount,
    totalEarlyLeaveMinutes,
    absentDaysCount,
    scheduleChangeDaysCount,
    totalRequiredMinutes,
    totalFulfilledMinutes,
    netHoursBalanceMinutes,
    dailyGoalComplianceRate,
    totalOvertimeApprovedMin,
    totalOvertimePendingMin,
    totalOvertimeCompensatedMin,
    totalCompensatedIdleMinutes,
    totalRedHoursMinutes,
    totalOffScheduleDayExtraMinutes,
    totalEquivalentCompensationMinutes,
    redHoursDaysCount,
    totalActiveMinutes,
    totalIdleMinutes,
    totalRestBreakMinutes,
    totalSanitaryMinutes,
    totalJustifiedMinutes,
    approvedLeaveDaysCount,
  };
}
