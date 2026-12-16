import { NextRequest, NextResponse } from "next/server";
import { createGarantiasServiceClient, GarantiaRecord, sanitizeGarantiasPayload } from "@/lib/supabase-garantias";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { cacheDelete } from "@/lib/supabase/cache";
import { broadcastCaseEvents } from "@/lib/realtime-broadcast";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const tipo = searchParams.get("tipo"); // "def", "temp", "all"
    const tab = searchParams.get("tab"); // "registros", "rma", "nc_audit", "kpi"
    const query = searchParams.get("q")?.trim() || "";
    const marca = searchParams.get("marca")?.trim() || "";
    const sede = searchParams.get("sede")?.trim() || "";
    const estatus = searchParams.get("estatus")?.trim() || "";
    const limit = Math.max(1, parseInt(searchParams.get("limit") || "5000", 10) || 5000);
    const offset = Math.max(0, parseInt(searchParams.get("offset") || "0", 10) || 0);

    const client = createGarantiasServiceClient();

    const buildQuery = () => {
      let dbQuery = client.from("garantias").select("*", { count: "exact" });
      if (tipo === "def") {
        dbQuery = dbQuery.eq("tipo", "salida_definitiva");
      } else if (tipo === "temp") {
        dbQuery = dbQuery.eq("tipo", "salida_temporal");
      }
      if (sede) {
        dbQuery = dbQuery.ilike("sede", `%${sede}%`);
      }
      if (marca) {
        dbQuery = dbQuery.ilike("marca", `%${marca}%`);
      }
      if (estatus) {
        dbQuery = dbQuery.eq("estatus", estatus);
      }
      if (query) {
        dbQuery = dbQuery.or(
          `boleta.ilike.%${query}%,nombre.ilike.%${query}%,ticket.ilike.%${query}%,numero_serie.ilike.%${query}%,serie.ilike.%${query}%,marca.ilike.%${query}%,ticket_rma.ilike.%${query}%`
        );
      }
      return dbQuery.order("fecha_creacion", { ascending: false });
    };

    const allRows: GarantiaRecord[] = [];
    let totalCount = 0;
    let cursor = offset;
    const endAt = offset + limit;
    while (cursor < endAt) {
      const batchEnd = Math.min(cursor + 999, endAt - 1);
      const { data, count, error } = await buildQuery().range(cursor, batchEnd);
      if (error) {
        console.error("[garantias API] Error fetching records:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      if (typeof count === "number") totalCount = count;
      const chunk = (data || []) as GarantiaRecord[];
      allRows.push(...chunk);
      if (chunk.length < 1000) break;
      cursor += 1000;
    }

    return NextResponse.json({
      records: allRows,
      total: totalCount || allRows.length,
      limit,
      offset,
    });
  } catch (e: any) {
    console.error("[garantias API] Unexpected error:", e);
    return NextResponse.json({ error: e?.message || "Error interno" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const payload = await req.json();
    const client = createGarantiasServiceClient();

    // Obtener información del usuario en Sekunet
    const { data: agent } = await supabase
      .from("sek_agent_config")
      .select("nombre, apellido")
      .eq("email", user.email)
      .maybeSingle();

    const nombreCompleto = agent ? [agent.nombre, agent.apellido].filter(Boolean).join(" ") : user.email?.split("@")[0] || "Técnico";

    // Función auxiliar para calcular consecutivo fresco igual que el titular
    const fetchNextConsecutive = async (): Promise<number> => {
      const { data: recentRows } = await client
        .from("garantias")
        .select("boleta, numero_consecutivo")
        .order("fecha_creacion", { ascending: false })
        .limit(120);

      let maxNum = 29178;
      if (recentRows && recentRows.length > 0) {
        const modern = recentRows.filter(r => /^(GNC|TNC|G|T|NC)/i.test(String(r.boleta || "").trim()));
        const nums = modern.map(r => {
          const match = String(r.boleta || "").match(/(\d+)$/);
          return match ? parseInt(match[1], 10) : 0;
        }).filter(n => n > 0 && n < 200000);

        if (nums.length > 0) {
          maxNum = Math.max(...nums);
        }
      }
      return maxNum + 1;
    };

    // Función auxiliar para prefijo de boleta idéntico al titular
    const buildBoletaString = (tipo: string, categoria: string, num: number) => {
      let p = tipo === "salida_definitiva" ? "G" : tipo === "salida_temporal" ? "T" : "";
      const cat = String(categoria || "").toLowerCase();
      const esNC = cat.includes("nota_credito");
      if (esNC) p = p ? p + "NC" : "NC";
      return p ? `${p}${num}` : String(num);
    };

    const sanitizedFields = sanitizeGarantiasPayload(payload);

    let attempts = 0;
    const maxAttempts = 5;
    let lastError: any = null;
    let savedRecord: any = null;
    let forcedNum = payload.numero_consecutivo || null;
    let forcedBoleta = payload.boleta || null;

    while (attempts < maxAttempts && !savedRecord) {
      attempts++;
      const nextNum = forcedNum || (await fetchNextConsecutive());
      const boletaStr = forcedBoleta || buildBoletaString(payload.tipo || "", payload.categoria || "", nextNum);

      // Verificación previa contra colisión concurrente con el sistema original (incluso sin constraint único)
      const { data: existingMatch } = await client
        .from("garantias")
        .select("id")
        .or(`numero_consecutivo.eq.${nextNum},boleta.eq.${boletaStr}`)
        .limit(1);

      if (existingMatch && existingMatch.length > 0) {
        console.warn(`[garantias POST] Consecutivo ${nextNum} (${boletaStr}) ya existe en BD central. Recalculando (${attempts}/${maxAttempts})...`);
        forcedNum = null;
        forcedBoleta = null;
        await new Promise(res => setTimeout(res, 75 * attempts));
        continue;
      }

      const recordToInsert = {
        ...sanitizedFields,
        numero_consecutivo: nextNum,
        boleta: boletaStr,
        fecha_creacion: payload.fecha_creacion || new Date().toISOString(),
        registrado_por: sanitizedFields.registrado_por || nombreCompleto,
      };

      const { data, error } = await client
        .from("garantias")
        .insert(recordToInsert)
        .select()
        .single();

      if (!error && data) {
        savedRecord = data;
        break;
      }

      // Si es error de colisión de clave única (23505 duplicate key), reintentar recalculando consecutivo
      if (error && (error.code === "23505" || /duplicate key|unique constraint|numero_consecutivo/i.test(error.message || ""))) {
        console.warn(`[garantias POST] Colisión detectada en consecutivo ${nextNum}. Reintentando (${attempts}/${maxAttempts})...`);
        forcedNum = null;
        forcedBoleta = null;
        await new Promise(res => setTimeout(res, 75 * attempts));
        lastError = error;
        continue;
      }

      // Cualquier otro error
      lastError = error;
      break;
    }

    if (!savedRecord) {
      return NextResponse.json({ error: lastError?.message || "Error al insertar registro" }, { status: 500 });
    }

    // Sincronización automática hacia la base de datos de Soporte (sek_cases)
    try {
      const chatSupabase = createServiceClient();
      const ticketVal = String(savedRecord.ticket || payload.ticket || "").trim().replace(/^#/, "");
      const clientName = String(savedRecord.nombre || payload.nombre || "").trim();
      const clientSerie = String(savedRecord.numero_serie || savedRecord.serie || payload.numero_serie || payload.serie || "").trim();

      let matchedCases: any[] = [];

      // 1. Buscar por ticket
      if (ticketVal) {
        const { data: byTicket } = await chatSupabase
          .from("sek_cases")
          .select("id, cliente, marca, modelo, problema")
          .or(`cliente->>ticket.eq.${ticketVal},cliente->>ticket.eq.#${ticketVal},title.ilike.%${ticketVal}%`)
          .limit(5);
        if (byTicket && byTicket.length > 0) matchedCases = byTicket;
      }

      // 2. Buscar por número de serie
      if (matchedCases.length === 0 && clientSerie && clientSerie.length >= 4) {
        const { data: bySerie } = await chatSupabase
          .from("sek_cases")
          .select("id, cliente, marca, modelo, problema")
          .or(`cliente->>serie.eq.${clientSerie},cliente->>modelo.eq.${clientSerie}`)
          .limit(5);
        if (bySerie && bySerie.length > 0) matchedCases = bySerie;
      }

      // 3. Buscar por cliente
      if (matchedCases.length === 0 && clientName && clientName.length >= 4) {
        const { data: byName } = await chatSupabase
          .from("sek_cases")
          .select("id, cliente, marca, modelo, problema")
          .or(`cliente->>nombre.ilike.%${clientName}%,cliente->>cuenta.ilike.%${clientName}%`)
          .limit(5);
        if (byName && byName.length > 0) matchedCases = byName;
      }

      if (matchedCases.length > 0) {
        const events: any[] = [];
        for (const c of matchedCases) {
          const cCliente = (c.cliente && typeof c.cliente === "object") ? { ...c.cliente } : {};
          if (savedRecord.marca) cCliente.marca = savedRecord.marca;
          if (savedRecord.serie) cCliente.modelo = savedRecord.serie;
          if (savedRecord.numero_serie) cCliente.serie = savedRecord.numero_serie;
          if (savedRecord.falla || savedRecord.descripcion) {
            cCliente.descripcion = savedRecord.falla || savedRecord.descripcion;
          }
          if (savedRecord.ticket) cCliente.ticket = savedRecord.ticket;
          if (savedRecord.boleta) cCliente.boleta = savedRecord.boleta;
          if (savedRecord.estatus) cCliente.estatus_garantia = savedRecord.estatus;

          const updatedAt = new Date().toISOString();
          const updates: Record<string, any> = {
            cliente: cCliente,
            updated_at: updatedAt
          };
          if (savedRecord.marca) updates.marca = savedRecord.marca;
          if (savedRecord.serie) updates.modelo = savedRecord.serie;
          if (savedRecord.falla) updates.problema = savedRecord.falla;

          await chatSupabase.from("sek_cases").update(updates).eq("id", c.id);
          events.push({
            eventType: "UPDATE",
            action: "meta",
            caseId: String(c.id),
            new: { id: c.id, ...updates },
          });
        }
        await broadcastCaseEvents(events);
        console.log(`[garantias POST->soporte] Sincronizados ${matchedCases.length} casos para nueva boleta ${savedRecord.boleta}`);
      }
    } catch (syncErr) {
      console.warn("[garantias POST->soporte] Error sincronizando con sek_cases:", syncErr);
    }

    cacheDelete("admin_garantias_records");
    return NextResponse.json({ ok: true, record: savedRecord });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Error al crear registro" }, { status: 500 });
  }
}
