# Chewylicious

Rani's companion app for Chewylicious: recipes (with storage notes), a storage list, a money log in Rupiah, a calendar, and a chat with Claude. Claude can read and change that data, check the South Tangerang weather and search the web.

## How it fits together

| Part | Where | What it does |
|---|---|---|
| `public/` | Cloudflare Workers static assets (`wrangler.jsonc`) | The app itself: one HTML page plus `config.js` |
| `supabase/migrations/` | Supabase Postgres | `chewy_*` tables, the email allow list, row-level security |
| `supabase/functions/link-login/` | Supabase Edge Function (JWT check off) | Turns a personal link into a sign-in |
| `supabase/functions/chat/` | Supabase Edge Function | Talks to the Claude API with tools for her data, weather (Open-Meteo) and web search |

Sign-in is by **personal secret link**: opening it signs that device in, with no email or password. A password sign-in also works as a fallback. Only emails listed in `chewy_allowed_emails` can read or change anything.

```sql
select chewy_make_link('someone@example.com', 'Rani');  -- makes a link (and adds the email to the allow list)
select chewy_revoke_links('someone@example.com');       -- turns all of that person's links off
```

Only a SHA-256 hash of each link key is stored (`chewy_access_links`). The `link-login` function swaps a valid key for a one-time Supabase sign-in token, so no email is ever sent. Treat a link like a password: anyone who has it can get in until it's revoked.

All tables use the `chewy_` prefix because they share a Supabase project with other apps.

## One-time setup

1. **Allow list**: in the Supabase SQL editor run
   `insert into chewy_allowed_emails (email) values ('rani@example.com'), ('you@example.com');`
2. **Claude API key**: create a key at console.anthropic.com and add some credit. Set a monthly spend limit there too. Then add it in Supabase under **Edge Functions → Secrets** as `ANTHROPIC_API_KEY`.
3. **Hosting**: done. The Cloudflare Worker `chewylicious` (https://chewylicious.azbarfield.workers.dev) builds from this repo, and every merge to `main` goes live by itself. `wrangler.jsonc` limits what gets served to `public/`.
4. **Accounts**: in Supabase go to **Authentication → Users → Add user → Create new user**. Enter the email and a password, tick **Auto Confirm User**, then save. No email is sent. The email must also be on the allow list from step 1.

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
- Functions: `supabase functions deploy chat --project-ref bhreywpgjieronbkdxvb`, and `supabase functions deploy link-login --no-verify-jwt --project-ref bhreywpgjieronbkdxvb`.
