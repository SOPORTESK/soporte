import "@/lib/dns-boost";
import { NextRequest, NextResponse } from "next/server";
import { getActivityTimeline, getActivityMetrics, getTodayCostaRica } from "@/lib/activity-db";
import { timelineCache, CACHE_TTL_MS } from "@/lib/timeline-cache";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawAgent = searchParams.get("agent");
    const agent = rawAgent && rawAgent.trim() ? rawAgent.trim() : undefined;
    const date = searchParams.get("date") || getTodayCostaRica();
    const endDate = searchParams.get("endDate") || undefined;
    const metricsParam = searchParams.get("metrics");
    const lastMinutes = searchParams.get("lastMinutes");

    const cacheKey = `${(agent || "all").toLowerCase()}_${date}_${endDate || ""}_${metricsParam || ""}_${lastMinutes || ""}`;
    const forceRefresh = searchParams.get("force") === "true";
    const cached = !forceRefresh ? timelineCache.get(cacheKey) : null;
    if (cached && Date.now() < cached.expires) {
      const res = NextResponse.json(cached.data);
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.headers.set("X-Cache", "HIT");
      return res;
    }

    if (metricsParam === "only" && agent) {
      const m = await getActivityMetrics(agent, date, undefined, forceRefresh);
      if (m.totalEvents > 0 || date !== getTodayCostaRica()) {
        timelineCache.set(cacheKey, { data: m, expires: Date.now() + CACHE_TTL_MS });
      }
      const res = NextResponse.json(m);
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      return res;
    }

    // Fast-path ultrarrápido para chequeos de sincronización de fondo (lastMinutes):
    if (lastMinutes) {
      const minutesAgo = parseInt(lastMinutes, 10);
      if (!isNaN(minutesAgo) && minutesAgo > 0) {
        const cutoff = new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
        const { createServiceClient } = await import("@/lib/supabase/service");
        const supabase = createServiceClient();
        let query = supabase
          .from("activity_log")
          .select("id, action, category, metadata, created_at")
          .gte("created_at", cutoff)
          .order("created_at", { ascending: false })
          .limit(100);
        if (agent) query = query.ilike("agent_email", agent);
        const { data, error } = await query;
        const result = { timeline: data || [], metrics: null };
        if (!error) {
          timelineCache.set(cacheKey, { data: result, expires: Date.now() + CACHE_TTL_MS });
        }
        const res = NextResponse.json(result);
        res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
        return res;
      }
    }

    const timeline = await getActivityTimeline(agent, date, endDate, forceRefresh);

    let metricsData = null;
    const shouldComputeMetrics = metricsParam === "true" || metricsParam === "1";
    if (agent && shouldComputeMetrics) {
      try {
        metricsData = await getActivityMetrics(agent, date, timeline);
      } catch (err) {
        console.error("[activity/timeline] Error getting metrics:", err);
      }
    }

    const result = { timeline, metrics: metricsData };
    if (timeline.length > 0 || date !== getTodayCostaRica()) {
      timelineCache.set(cacheKey, { data: result, expires: Date.now() + CACHE_TTL_MS });
    }
    if (timelineCache.size > 200) {
      const oldestKey = timelineCache.keys().next().value;
      if (oldestKey) timelineCache.delete(oldestKey);
    }

    const res = NextResponse.json(result);
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    return res;
  } catch (error: any) {
    console.error("[activity/timeline] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
