# Chewylicious

Rani's companion app for Chewylicious: recipes (with storage notes), a storage list, a money log in Rupiah, a calendar, and a chat with Claude. Claude can read and change that data, check the South Tangerang weather and search the web.

## How it fits together

| Part | Where | What it does |
|---|---|---|
| `public/` | Cloudflare Workers static assets (`wrangler.jsonc`) | The app itself: one HTML page plus `config.js` |
| `supabase/migrations/` | Supabase Postgres | `chewy_*` tables, the email allow list, row-level security |
| `supabase/functions/chat/` | Supabase Edge Function | Talks to the Claude API with tools for her data, weather (Open-Meteo) and web search |

Sign-in is by email link (Supabase Auth). Only emails listed in `chewy_allowed_emails` can read or change anything.

All tables use the `chewy_` prefix because they share a Supabase project with other apps.

## One-time setup

1. **Allow list**: in the Supabase SQL editor run
   `insert into chewy_allowed_emails (email) values ('rani@example.com'), ('you@example.com');`
2. **Claude API key**: create a key at console.anthropic.com and add some credit. Set a monthly spend limit there too. Then add it in Supabase under **Edge Functions → Secrets** as `ANTHROPIC_API_KEY`.
3. **Hosting**: done. The Cloudflare Worker `chewylicious` (https://chewylicious.azbarfield.workers.dev) builds from this repo, and every merge to `main` goes live by itself. `wrangler.jsonc` limits what gets served to `public/`.
4. **Sign-in links**: in Supabase under **Authentication → URL Configuration**, add `https://chewylicious.azbarfield.workers.dev` under Redirect URLs. Change the Site URL only if no other app in the project depends on it.
5. *(Optional)* To let her type a code instead of tapping a link, add `{{ .Token }}` to the **Magic Link** email template.

Supabase's built-in email sender only allows a few emails an hour. That's plenty for two people. If sign-in emails stop arriving, set up custom SMTP under **Authentication → Emails**.

## Settings for the chat function

| Secret | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | (required) | |
| `CHAT_MODEL` | `claude-opus-5-5` | `claude-sonnet-5-5` costs half as much, and `claude-haiku-5-5` is far cheaper |
| `CHAT_EFFORT` | `low` | `medium` or `high` makes Claude think longer and costs more |

Refused requests fall back to another model automatically (`fallbacks: "default"`).

## Looking into bugs

Every chat turn is written to `chewy_chat_log`, with the question, the answer, any changes Claude made, any error and the token usage. Only the service role can read it, so open it from the Supabase table editor or SQL editor.

## Deploying changes

- Page: merge to `main` and the Cloudflare Worker redeploys.
- Database: add a new file in `supabase/migrations/` and apply it (`supabase db push`, or paste it into the SQL editor).
- Chat function: `supabase functions deploy chat --project-ref bhreywpgjieronbkdxvb`.
