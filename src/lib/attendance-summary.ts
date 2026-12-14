import { getDateStrCR } from "@/lib/cr-holidays";
import type { AttendanceDayRecord, AttendanceSummary } from "@/lib/schedule-engine";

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
