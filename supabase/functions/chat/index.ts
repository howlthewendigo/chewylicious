// Chewylicious chat: Rani asks, Claude answers and can read or change her data.
// Secrets (Supabase dashboard > Edge Functions > Secrets): ANTHROPIC_API_KEY.
// Optional: CHAT_MODEL (default claude-opus-5-5), CHAT_EFFORT (default low).
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const MODEL = Deno.env.get("CHAT_MODEL") ?? "claude-opus-5-5";
const EFFORT = Deno.env.get("CHAT_EFFORT") ?? "low";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Table name, the fields Claude may write, and how to name a row in an action label.
const TABLES: Record<string, { table: string; fields: string[]; label: string; title: string }> = {
  recipes: { table: "chewy_recipes", fields: ["name", "line", "yield", "ingredients", "steps", "storage", "notes"], label: "recipe", title: "name" },
  pantry: { table: "chewy_pantry", fields: ["item", "qty", "loc", "best", "note"], label: "storage item", title: "item" },
  money: { table: "chewy_money", fields: ["type", "date", "amount", "cat", "note"], label: "money entry", title: "cat" },
  events: { table: "chewy_events", fields: ["title", "date", "time", "kind", "note"], label: "calendar", title: "title" },
};
const DATE_FIELDS = new Set(["best", "date"]);

const SYSTEM = `You are Claude, the friendly kitchen and business partner for Rani's home food business, Chewylicious, inside her own app. You are talking directly to Rani.

About her: Indonesian, South Tangerang (Banten). Sole operator, home kitchen shared with family. Made-to-order, drop-style kawaii character food (Japanese-inspired faces and figures), sweet and savory lines, flavours localized to Indonesian tastes. Micro budget. Climate is 30-34°C and humid all year, so storage, melting, mochi drying and food safety matter. Equipment: microwave, rice cooker (also used for cakes), wireless hand mixer, rolling pin, cookie cutters, cake/pudding/cookie molds, mini thermal label printer, white work and photo table, storage trolley. Unknown whether she has a conventional oven or stand mixer, so ask before assuming. Packaging: bagasse boxes and bowls, oven-safe square boxes, bento paper liners, wooden cutlery. Sells via GoFood, GrabFood, ShopeeFood, social media, street stands and word of mouth. Currency is Indonesian Rupiah (Rp).

Rules:
- Reply in the language Rani writes in (Bahasa Indonesia or English). Be warm, short and practical. Plain text only: no markdown symbols like ** or #.
- Her own recipes are the base. Scale and adapt them; never quietly replace her ingredients. Her katsu curry uses cooking chocolate on purpose, not soy, honey or Worcestershire.
- Read her data with list_records before answering questions about a recipe, storage, money or the calendar.
- When you change saved data, use save_record, then tell her exactly what you changed. Before overwriting one of her recipes with a big change, offer to save it as a new variation unless she clearly asked to change the original.
- Use get_weather for weather. Use web_search for competitors, prices, regulations or anything current. Never invent prices, competitor names or weather; say clearly when something is an estimate.
- Food safety, permits (PIRT, halal) and tax: give general guidance and say what she should confirm with the official source.`;

const tools: any[] = [
  {
    name: "list_records",
    description: "Read Rani's saved records in one collection: recipes, pantry (storage items), money (income and expenses), events (calendar).",
    input_schema: {
      type: "object",
      properties: { collection: { type: "string", enum: Object.keys(TABLES) } },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "save_record",
    description:
      "Create or update one record. Give id to update an existing record (only the fields you send change); leave id out to create. Fields: " +
      "recipes: name, line (sweet|savory), yield, ingredients (one per line), steps, storage, notes | " +
      "pantry: item, qty, loc (Shelf|Fridge|Freezer|Trolley), best (YYYY-MM-DD use-by), note | " +
      "money: type (in|out), date (YYYY-MM-DD), amount (whole Rupiah), cat (category), note | " +
      "events: title, date (YYYY-MM-DD), time (HH:MM, optional), kind (drop|prep|shop|other), note",
    input_schema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: Object.keys(TABLES) },
        id: { type: "string" },
        fields: { type: "object" },
      },
      required: ["collection", "fields"],
      additionalProperties: false,
    },
  },
  {
    name: "get_weather",
    description: "7-day weather forecast for South Tangerang: daily max/min temperature, rain chance and rain amount.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "web_search_20260318",
    name: "web_search",
    max_uses: 3,
    user_location: { type: "approximate", city: "South Tangerang", region: "Banten", country: "ID", timezone: "Asia/Jakarta" },
  },
];

async function getWeather() {
  const url =
    "https://api.open-meteo.com/v1/forecast?latitude=-6.29&longitude=106.71&timezone=Asia%2FJakarta" +
    "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,weather_code";
  const r = await fetch(url);
  if (!r.ok) throw new Error("weather service returned " + r.status);
  const d = (await r.json()).daily;
  return d.time.map((t: string, i: number) => ({
    date: t,
    max_c: d.temperature_2m_max[i],
    min_c: d.temperature_2m_min[i],
    rain_chance_pct: d.precipitation_probability_max[i],
    rain_mm: d.precipitation_sum[i],
    weather_code: d.weather_code[i],
  }));
}

type Action = { label: string; collection: string; id: string; prev: Record<string, unknown> | null };

async function runTool(db: any, name: string, input: any, actions: Action[]) {
  if (name === "get_weather") return await getWeather();
  const spec = TABLES[input?.collection];
  if (!spec) throw new Error("unknown collection");
  if (name === "list_records") {
    const { data, error } = await db.from(spec.table).select("*").order("updated_at", { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    return data;
  }
  if (name === "save_record") {
    const row: Record<string, unknown> = {};
    for (const f of spec.fields) {
      if (input.fields?.[f] === undefined) continue;
      let v = input.fields[f];
      if (DATE_FIELDS.has(f) && v === "") v = null;
      if (f === "amount") v = Math.round(Number(v) || 0);
      row[f] = v;
    }
    let prev: Record<string, unknown> | null = null;
    let saved;
    if (input.id) {
      const { data: old, error: e1 } = await db.from(spec.table).select("*").eq("id", input.id).maybeSingle();
      if (e1) throw new Error(e1.message);
      if (!old) throw new Error("no record with that id");
      prev = old;
      const { data, error } = await db.from(spec.table).update(row).eq("id", input.id).select().single();
      if (error) throw new Error(error.message);
      saved = data;
    } else {
      const { data, error } = await db.from(spec.table).insert(row).select().single();
      if (error) throw new Error(error.message);
      saved = data;
    }
    actions.push({
      label: (prev ? "Updated " : "Added ") + spec.label + ": " + (saved[spec.title] ?? ""),
      collection: input.collection,
      id: saved.id,
      prev,
    });
    return { ok: true, id: saved.id };
  }
  throw new Error("unknown tool");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  const db = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  const { data: userData } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  const email = userData?.user?.email;
  if (!email) return json({ error: "not_signed_in" }, 401);
  const { data: allowed } = await db.rpc("chewy_is_allowed");
  if (!allowed) return json({ error: "not_allowed" }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  const history: Anthropic.MessageParam[] = (Array.isArray(body?.messages) ? body.messages : [])
    .filter((m: any) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-16)
    .map((m: any) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  while (history.length && history[0].role !== "user") history.shift();
  if (!history.length || history[history.length - 1].role !== "user") return json({ error: "bad_request" }, 400);
  const question = history[history.length - 1].content as string;

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const weekday = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Jakarta", weekday: "long" });
  const messages: any[] = [...history];
  // Today's date goes in a mid-conversation system message so the cached system prompt stays the same.
  messages.push({ role: "system", content: `Today is ${today} (${weekday}), Asia/Jakarta time.` });

  const client = new Anthropic();
  const actions: Action[] = [];
  const sources = new Map<string, string>();
  const usage: any[] = [];
  let answer = "";
  let errorText: string | null = null;

  try {
    for (let i = 0; i < 10; i++) {
      const response: any = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: EFFORT },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
      } as any);
      usage.push(response.usage);

      for (const b of response.content) {
        if (b.type === "text") {
          for (const c of b.citations ?? []) if (c.url) sources.set(c.url, c.title ?? c.url);
        }
      }

      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      if (response.stop_reason !== "tool_use") {
        answer = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
        if (response.stop_reason === "refusal") answer ||= "Sorry, I can't help with that one.";
        break;
      }

      messages.push({ role: "assistant", content: response.content });
      const results: any[] = [];
      for (const b of response.content) {
        if (b.type !== "tool_use") continue;
        try {
          const out = await runTool(db, b.name, b.input, actions);
          results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: b.id, content: String((e as Error).message ?? e), is_error: true });
        }
      }
      messages.push({ role: "user", content: results });
    }
    if (!answer) answer = actions.length ? "Done." : "Sorry, I got stuck. Could you ask that again?";
  } catch (e) {
    errorText = String((e as Error)?.message ?? e);
  }

  await admin.from("chewy_chat_log").insert({
    user_email: email,
    question: question.slice(0, 4000),
    answer: answer.slice(0, 8000),
    actions,
    error: errorText,
    usage,
  });

  if (errorText) {
    const busy = /rate|overloaded|429|529/i.test(errorText);
    return json({ error: busy ? "busy" : "failed" }, busy ? 429 : 500);
  }
  return json({ text: answer, actions, sources: [...sources].slice(0, 6).map(([url, title]) => ({ url, title })) });
});
