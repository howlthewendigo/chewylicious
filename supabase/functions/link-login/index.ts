// Personal secret links: trades a link key for a one-time sign-in token.
// The browser then calls auth.verifyOtp({ token_hash, type: "magiclink" }) to get a normal session.
// No email is sent. Deployed with verify_jwt off: the link key is the credential.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let key = "";
  try { key = String((await req.json())?.key ?? ""); } catch { /* fall through */ }
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(key)) return json({ error: "bad_link" }, 400);

  const { data: link, error } = await admin
    .from("chewy_access_links")
    .select("id, email")
    .eq("token_hash", await sha256Hex(key))
    .is("revoked_at", null)
    .maybeSingle();
  if (error) return json({ error: "failed" }, 500);
  if (!link) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "bad_link" }, 403);
  }

  const { data: allowed } = await admin.from("chewy_allowed_emails").select("email").eq("email", link.email).maybeSingle();
  if (!allowed) return json({ error: "bad_link" }, 403);

  // Make sure the account exists and is confirmed; "already registered" is fine.
  await admin.auth.admin.createUser({ email: link.email, email_confirm: true });

  const { data: gen, error: genErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: link.email });
  if (genErr || !gen?.properties?.hashed_token) return json({ error: "failed" }, 500);

  await admin.from("chewy_access_links").update({ last_used_at: new Date().toISOString() }).eq("id", link.id);
  return json({ token_hash: gen.properties.hashed_token });
});
