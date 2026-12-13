# Changelog

User-visible changes in `wacrm`. Self-hosters: when pulling an update,
check this file for any **migration required** notes and apply the
matching SQL files from `supabase/migrations/` against your Supabase
project before restarting the app.

Versions follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Pre-1.0, `MINOR` bumps cover new modules; `PATCH` bumps cover bug fixes
and polish.

## [Unreleased]

Adds a full bank-transactions module fed by Microsoft Graph
(Bancolombia notifications arriving at personal Hotmail/Outlook
mailboxes).

### Added

- **Bank transactions module (Dashboard + Configuración de
  transacciones).** Two independent top-level options (per-role
  hideable as always) connect personal Microsoft mailboxes via
  delegated OAuth 2.0 (Authorization Code + PKCE, `consumers`
  tenant, read-only `Mail.Read` — no password is ever requested).
  A fully configurable engine (authorized senders, AND/OR rule
  groups, absolute-priority exclusions, ReDoS-guarded extraction
  regexes, closed transformation catalog, versioned processing
  templates with PREVIEW/SIMULAR/APLICAR) turns bank
  notifications into movements — never auto-verified, never
  auto-reconciled, ambiguous data goes to review. Incremental
  Delta Query sync every 5 minutes runs without any user signed
  in (atomic per-connection locks, exponential backoff, cursor
  advanced only after durable persistence), driven by
  `GET /api/transactions/cron` with a dedicated secret. The
  dashboard offers 17 filters, exact-decimal indicator cards,
  per-day/per-bank charts, a server-paginated table, a detail
  dialog with verify/reject/reconcile/contact-association, and
  CSV export (formula-injection guarded) over the full filtered
  set — live-updating via Realtime. Client Secret and OAuth
  tokens are AES-256-GCM encrypted with the dedicated
  `TRANSACTIONS_ENCRYPTION_KEY`; secrets never reach the client,
  logs, exports or audits. The simulator runs the real engine
  with a full trace and zero side effects. Everything is
  auditable (per-execution sync history, processed-message
  metadata, module audit log, internal notifications incl.
  secret-expiry alerts at 90/60/30/15/7/1 days). Excluded email
  content is never stored; one bad email never stops a batch.
  **Migration required:** apply `supabase/migrations/065_transaction_core.sql`,
  `066_transaction_rules.sql` and `067_transaction_operations.sql`
  (in that order). **Env required for credentials/cron:**
  `TRANSACTIONS_ENCRYPTION_KEY` (64-hex) and
  `TRANSACTIONS_CRON_SECRET` — see `.env.local.example`. Manual
  Microsoft Entra ID steps: register `https://<dominio>/api/microsoft/callback`
  as a Web redirect URI and create a NEW Client Secret (see
  docs/modulo-transacciones.md).

- **Bank-transactions: "Confiar en la carpeta" and validated
  Bancolombia starter rules.** New account switch
  (`transaction_settings.trust_folder_content`, off by default) that
  skips the authorized-sender gate: for owners whose Hotmail rule
  already files ONLY bank notifications into the dedicated folder,
  the mailbox rule is the filter and every candidate in the folder is
  processed (default posture unchanged for everyone else). The
  "Cargar configuración de Bancolombia" action now seeds rules
  validated against real notification bodies — COP_EN amounts
  ($385,000.00), dd/mm/yy AND dd/mm/yyyy dates (2-digit-year parsing
  added), the payer's TWO real positions (…de NOMBRE por $X /
  …por $X de NOMBRE en tu cuenta), and the "llave" as dedupe
  reference — and re-running it replaces its own previous rules
  while enabling the trust switch. Unit-tested against the real
  body structures.
  **Migration required:** also apply `supabase/migrations/068_transaction_trust_folder.sql`.

- **Bank-transactions: authorized senders + exclusions REMOVED from
  the app and the database** (owner decision — the Hotmail rule that
  files bank notifications into the dedicated folder IS the filter,
  so the double filtering was unused complexity). The config tabs,
  API routes, engine stages, seed data and the "trust the folder"
  toggle (which only existed to skip the sender gate) are gone.
  **Migration required:** apply `supabase/migrations/069_transaction_remove_senders_exclusions.sql`
  (drops both tables and the toggle column — destructive by design;
  the feature remains in git history if ever needed again).

- **Payroll modules: Liquidaciones, Préstamos and Tarifarios** (owner
  request, replaces the per-specialist quincenal Excel).
  - **Tarifarios** — independent menu option (hideable per role,
    admin+-only at page and API): liquidable value per service built
    on the app's existing services; editable inline; per-specialist
    exceptions; a service without a configured value liquidates at $ 0.
  - **Liquidaciones** — per specialist + date range (free ranges with
    a coverage preview that separates already-liquidated, to-liquidate
    and control-pending). Auto-includes agenda appointments
    (CONFIRMADA · LLEGA TARDE · FINALIZADA that already started — one
    appointment can only ever be liquidated once, enforced by the DB),
    valued from the rate table; per-line value adjustments (extra
    charge/discount) keep the original rate as reference; manual lines
    for anything billed outside the agenda; deductions picked from
    open loans; "Finalizar y registrar pago" closes it as PAID
    (locked) recording the paid amount. Lines added to a PAID
    liquidation become pending payments the owner settles on the spot
    (PAY_NOW) or carries to the next liquidation (CARRIED) — never
    lost. Agents with the option visible see only their own
    liquidations, read-only; the API enforces it too.
  - **Préstamos** — loans and payments per specialist with a GLOBAL
    balance; each payment can be general or linked to a specific loan
    concept, and every loan shows its paid amount and particular
    balance. Deductions made in a finalized liquidation become loan
    payments automatically (applied_period_id links them).
  **Migration required:** apply `supabase/migrations/074_payroll_rates.sql`,
  `075_payroll_loans.sql` and `076_payroll_periods.sql` via the Supabase
  SQL Editor.

- **Agenda Historial: "Próxima cita" filter + counter + "Especialista"
  filter.** A new combo lists contacts WITH a next appointment,
  WITHOUT one, or both (default). Beside the "X de Y contactos"
  counter the table now also shows "N con próxima cita" — a
  universe-level count that stays stable regardless of the active
  filters. The API accepts a `next=with|without` param and returns
  `with_next`. The "Especialista" combo filters the table by one
  member — a row matches when its last visit OR its upcoming
  appointment belongs to that specialist ("Todos los especialistas"
  by default).

- **Bank-transactions: new "Transacciones Detalle" nav option; the
  original "Transacciones" option is now a today-only view.** The
  original option shows exactly the Colombia-current-day range with
  every filter control hidden (quick ranges and the Análisis filter
  panel; cards, table, charts, realtime and sync stay, CSV export
  is exclusive to the detail view).
  The new option renders the same dashboard with all 17 filters and
  historical ranges unlocked. Both share the `view-transactions`
  permission and are per-role hideable as any nav option.

### Fixed

- **"Próxima cita" now means a future PENDIENTE appointment, and
  both screens agree.** The Panel's "Clientes con próxima cita" said
  72 while Agenda Historial's counter said 61: the historial
  silently dropped brand-new clients whose ONLY bookings are in the
  future (they had neither a past visit nor the never-booked
  classification, so they appeared nowhere — invisible rows, no
  reminder possible). Per the owner's rule, both endpoints now
  define "próxima cita" as a future appointment still PENDIENTE
  (this account confirms on arrival, so future bookings live as
  PENDIENTE), and the historial universe now includes future-only
  clients as full rows (última visita "—", próxima cita visible,
  WhatsApp reminder available). "Sin visitas" keeps its meaning
  (never booked anything), the Panel card includes those new
  clients as before, and the API now actually sends the
  `no_visits` flag the UI was already expecting for the
  "tu servicio favorito" invitation template.

- **Agenda Historial showed "Sin próxima cita" for every contact.**
  The endpoint fetched the 2-year appointment window in one unbounded
  query, which PostgREST silently caps at 1000 rows — and ordered
  ascending, that returned the OLDEST 1000 appointments, so every
  future appointment fell past the cutoff. The endpoint now pages
  through the full appointment, reminder-log, contact and
  account-wide-appointment sets (the last via a deterministic order
  on the migration-064 RPC), so "Próx. Cita" reflects real upcoming
  bookings and stays correct as the account grows past 1000 rows in
  any of those tables.

- **Panel cards (NO LLEGA / Cancelaciones / Citas de hoy / Próximos
  7 días / Clientes con próxima cita) were one request away from
  silently wrong.** The metrics endpoint fetched its −30 days …
  +1 year window in a single unbounded query with no deterministic
  order — once the account's appointments outgrow PostgREST's 1000-row
  cap, every card would be computed over an arbitrary subset. The
  window is now fetched page-by-page with a stable sort (same pattern
  as the Agenda Historial fix). Verified today's numbers are unchanged.

Makes the public landing findable on Google and shareable on
WhatsApp/Instagram.

### Added

- **Contacts with no appointments join Agenda Historial ("Sin
  visitas").** The history table now also lists account contacts that
  never booked any appointment, so they can be recontacted via
  WhatsApp from the same view — the "Mín. días sin visitar" filter
  gains a "Sin visitas" option to isolate exactly them, and these rows
  pass every numeric days filter (they are the most stale). Contacts
  without a phone are included too, with an amber "Actualizar datos"
  badge in the phone column instead of a send link — and so are
  contacts whose stored phone isn't dialable (CSV artifacts like
  "#ERROR!" or fewer than 10 digits), the same rule that now drives
  the missing-phone prompt in the appointment dialog. The never-booked
  classification is account-wide via a new RPC, so agents see the
  correct set even though their appointments RLS only covers their own
  bookings. For these contacts the invitation message says they have
  been away a while (no last service to quote); with a bound Meta
  template, variable {{3}} defaults to an editable "tu servicio
  favorito". The "Mostrando X de Y contactos" counter now spans the
  full universe (with visits + never booked). The group whose only
  appointments are older than 2 years stays out by design (they did
  have visits).
  **Migration required:** apply
  `supabase/migrations/064_contact_ids_with_appointments.sql` — the
  endpoint degrades gracefully (without the migration, contacts whose
  only bookings are older than 2 years may be misclassified as "sin
  citas" until it runs).
- **Approved Meta templates for agenda messages.** Accounts can bind
  the Utility reminder template and the Marketing come-back invitation
  template (migration `061_agenda_message_templates.sql`: nullable
  `reminder_template_id` / `invitation_template_id` on `accounts`,
  one binding per account). The new "Plantillas de agenda" card in
  Settings → Templates picks the account's approved templates, and the
  agenda-history reminder/invitation generators fill their numbered
  variables ({{1}} name · {{2}} business · {{3}} service · {{4}} date ·
  {{5}} time; the invitation stops at {{3}} — no date by design).
  With no binding, the free-text templates stay as the fallback
  (which only deliver inside Meta's 24 h window). See
  `docs/plantillas-meta-textos.md` for the exact template texts.
  **Migration required:** apply `supabase/migrations/061_agenda_message_templates.sql`.
- **Landing SEO.** `/` was inheriting the app-wide `noindex` (the CRM
  is private, but the landing is the public face), so search engines
  couldn't index it. The landing now opts into indexing and ships
  `robots.txt`, `sitemap.xml`, a canonical URL, Open Graph/Twitter
  cards with a generated share image, and `BeautySalon` + `FAQPage`
  structured data (address Cl 1 # 12-18, Pereira; hours Mon–Sat
  9:00–18:00, closed Sundays/holidays).
- **FAQ and visible contact info on the landing.** Schedule and a
  `tel:` phone link next to the map, plus address/phone/hours (NAP) in
  the footer.
- **"Conoce un espacio diseñado para ti" gallery.** Real photos of the storefront and
  work of Luzdy in a collage grid with a dependency-free full-screen
  viewer (Esc/arrows keyboard support). Every image stays in the HTML
  —unlike a carousel— so Google Images can index them all. A "Tu
  especialista" block introduces Luzdy with a portrait and short bio.
  New photos only require dropping the file into `public/` and adding
  one entry to the gallery list.
- **Business identity in settings.** "Negocios y moneda" gains an
  "Identidad del negocio" card (title + subtitle, e.g. "Luzdy
  Jiménez" / "Especialista en Cejas y Belleza") stored on the
  account. The agenda-history WhatsApp reminder/invitation templates
  now use that title as the business name instead of falling back to
  the account name (which is usually the owner's personal name).
  Empty title keeps the old account-name behavior.
- **Sortable agenda-history table.** Every column header (ID, client,
  last visit, days, status, specialist, phone, next appointment, sent)
  is now clickable: first click sorts ascending, second descending,
  third restores the server order. Rows without a value always sort
  last, and the active column shows a direction arrow.
- **Sortable contacts table.** Click a column header (identification,
  name, last name, phone, email, company, created) to sort the whole
  list — ordering happens in the query, not just the visible 25-row
  page, so pages and counts stay correct. Changing the sort returns
  to page 1. Tags stay unsortable (bridge table, not a column). With
  a tag filter active the new RPC sort parameters take over; without
  it the plain query sorts client-requested.
- **Register a missing cell phone right from the appointment dialog.**
  When the appointment's existing contact has no phone on file, the
  dialog shows a warning ("no cell number registered yet") with an
  inline field to save one on the spot — same normalization as the
  contact form (digits-only, auto +57 prefix, E.164 validation). The
  contact is updated immediately and the warning clears.
- **Come-back invitations skip stale dates.** When the customer has
  been away for more than 90 days, the agenda-history WhatsApp
  invitation mentions the last service but drops the last-visit date
  (quoting "March 12th" for a months-old visit reads as outdated).
  Within 90 days the invitation keeps the date as before.
- **"NULL" text in imported contacts is treated as empty.** CSV
  exports from other systems write the literal text NULL into empty
  cells, and imported contacts ended up with phone = "NULL" — which
  broke WhatsApp targeting and hid the appointment dialog's
  missing-phone prompt. The importer now treats "NULL" cells (any
  casing) as no data, and the appointment dialog ignores the sentinel
  when deciding whether a contact has a phone.
- **Agents can no longer backdate or re-status appointments.** Agent
  accounts with booking permission can only create appointments from
  today forward (in the account's timezone), can no longer change an
  appointment's status at all, and cannot move an appointment into
  the past — the edit dialog shows the status locked with a hint and
  the date picker won't offer past days. Owner and admin keep the
  full correction path (backdating and any status transition,
  audit-trailed as before). Enforced in the database, not just the
  UI: a crafted client hits the same walls.
- **Meta templates for agenda reminders/invitations.** A new
  "Plantillas de agenda" card in Settings → Templates binds two
  APPROVED account templates — one for upcoming-appointment
  reminders, one for come-back invitations (binding is
  account-wide; agents send with them without creating anything).
  The history dialog previews the template with the real values
  filled in (name, business title, service, date/hour in the
  account's timezone) with editable variables, and sends it as a
  Meta template — which, unlike free text, is delivered outside the
  24-hour window. Without a binding the dialog falls back to the
  free-text templates with a notice about the window restriction.
  Copy-paste template texts live in
  `docs/plantillas-meta-textos.md`.

> **Migration required:** apply
> `supabase/migrations/061_agenda_message_templates.sql`
> (adds nullable `reminder_template_id` / `invitation_template_id`
> to `accounts`; templates are already account-scoped).

> **Migration required:** apply
> `supabase/migrations/060_agent_time_restrictions.sql`
> (replaces `create_appointment` with an agent past-date gate and
> rewrites the `appointment_guard_transition` trigger: agents get no
> status transitions and can't move appointments into the past).

> **Migration required:** apply
> `supabase/migrations/059_contact_null_phone_cleanup.sql`
> (one-time cleanup: clears the "NULL" sentinel text from contacts'
> phone/name/last_name/identification/email/company so existing
> imported rows read as genuinely empty).

> **Migration required:** apply
> `supabase/migrations/058_contact_sort_options.sql`
> (replaces `filter_contacts_by_tags` with optional
> `p_sort_column`/`p_sort_dir` parameters, defaults unchanged) for
> sorting while a tag filter is active. Sorting without a tag filter
> works without the migration.

> **Migration required:** apply
> `supabase/migrations/057_account_business_identity.sql`
> (adds nullable `business_title` / `business_subtitle` columns to
> `accounts`) before using the new card.

### Changed

- **Invite links now assign the invited role at sign-up** (e.g. agent),
  not "owner". Previously every sign-up — even one started from an
  invite link — created a personal account with the owner role, and the
  invited role only landed if the person came back to `/join/<token>`
  authenticated and clicked "Accept"; a confirmation-email template with
  a fixed destination, verifying the email on another browser, or "Confirm
  email" turned off in Supabase all silently left the invitee as an
  owner forever. The sign-up form now carries the invite token's SHA-256
  as user metadata and the signup trigger binds the profile directly
  into the inviter's account with the invited role — no personal
  account, no "Accept" step, independent of which browser opens the
  confirmation email. `/join/<token>` and its "Accept" button remain for
  people who already have an account.
  **Migration required:** apply `supabase/migrations/062_bind_invitation_on_signup.sql`.
  Note: the invitation is consumed at sign-up (it shows as used right
  away) even if the person has not yet verified their email.
- **Landing images use `next/image`** (WebP/AVIF, lazy loading,
  responsive srcset). The 279 KB logo was shipped raw three times per
  visit; service photos and QRs are lazy-loaded below the fold.
- **The landing no longer calls Supabase on anonymous visits.** The
  session check only toggled the header button label, and `/login`
  already redirects signed-in users to `/dashboard`. Middleware also
  skips `/`, so anonymous visits no longer pay a Supabase round-trip.
- **Lighter icons.** `icon.ico` went from 124 KB to ~1 KB and a
  180×180 `apple-icon.png` was added.
- **Root metadata descriptions no longer say "Luzdy CRM"** — all four
  locales now carry the brand description.

### Fixed

- **"Caller has no profile" when accepting an invitation.** A sign-up
  whose bootstrap trigger failed leaves an auth user with no profile;
  such a user could sign in, open an invite link, and dead-end on
  "Accept" with that raw database error. `redeem_invitation` now
  self-heals: it rebuilds the empty personal account + profile the
  sign-up should have created and continues the normal join flow.
  **Migration required:** apply `supabase/migrations/063_self_heal_redeem.sql`.
- **Contacts table headers showing raw translation keys.** The
  identification and last-name column labels shipped under the wrong
  i18n namespace (`Contacts.tableColumns` instead of
  `Contacts.page.tableColumns`), so the table rendered
  `Contacts.page.tableColumns.identification` verbatim. The keys now
  live where the page reads them in all four locales, and the CSV
  import toast gained its missing `missingColumns` message.

## [0.8.1] — 2026-07-10

Fixes inbound chats fragmenting into multiple threads for the same
number.

> **Migration required:** apply `supabase/migrations/036_conversation_contact_dedup.sql`
> (merges any existing duplicate conversations into the oldest thread —
> no messages are lost — then adds a `UNIQUE (account_id, contact_id)`
> index so one contact can only ever have one conversation).

### Fixed

- **Duplicate chats for a single contact.** An inbound message could
  create a second conversation for a contact under a race (Meta retries a
  delivery, or a batch fans out to concurrent runs). Once two existed,
  the `.single()` lookup errored on every later message and the webhook
  created yet another conversation each time, snowballing into a wall of
  duplicate chats. The find-or-create now resolves to the oldest existing
  thread and a DB unique index makes the one-conversation-per-contact
  rule authoritative. The same hardening was applied to the public-API
  conversation resolver. (Issue #363)

## [0.8.0] — 2026-07-08

Polishes the AI auto-reply bot: it's now **visible and controllable from
the inbox**, its **handoff actually hands off**, and its **token spend is
logged**.

> **Migration required:** apply `supabase/migrations/033_ai_reply_polish.sql`
> (adds `messages.ai_generated`, `ai_configs.handoff_agent_id`,
> `conversations.ai_handoff_summary`, and the `ai_usage_log` table).

### Added

- **"AI" badge in the inbox.** Replies the bot sent are tagged with a
  small ✨ AI badge, so agents can tell an automated reply from their own
  or a Flow's at a glance. (New `messages.ai_generated` flag; only the
  auto-reply bot sets it.)
- **Take over / Resume from the thread.** A banner on AI-handled
  conversations lets an agent **Take over** (pauses the bot for that
  thread and assigns it to them) or **Resume AI** (hands the thread back
  and clears the pause). Backed by `POST /api/ai/autoreply/[id]`.
- **Real handoff.** When the bot bails (can't help, or hits the reply
  cap) it now (1) routes the conversation to a configurable **handoff
  target** — a specific agent, or the unassigned queue — and (2) leaves a
  short **internal note** summarizing the exchange for whoever picks it
  up. Assigning fires the existing assignment notification. Pick the
  target under **AI Agents → Setup → Hand off to**.
- **Token-usage logging + dashboard.** Every draft and auto-reply records
  its provider token counts to the new `ai_usage_log` table
  (admin-readable). A new **AI Agents → Usage** tab (admin-only) charts
  daily token spend on your BYO key with per-mode and per-model
  breakdowns, backed by `GET /api/ai/usage`. Counts only — no message
  content is stored or shown.

### Changed

- Auto-reply now has an **account-wide rate limit** (30/min) on top of
  the existing per-conversation cap, so a burst of inbound can't run your
  provider key past its limit. Over the limit, inbounds simply wait in
  the inbox for a human instead of being auto-answered.

## [0.7.0] — 2026-07-02

Promotes the AI assistant to a first-class **AI Agents** section in the
sidebar — it's no longer tucked inside Settings.

### Added

- **AI Agents (sidebar).** A dedicated `/agents` area with two tabs:
  - **Playground** — a test chat to message your agent and see its
    grounded, multi-turn replies (and where it would hand off to a human)
    _before_ it ever answers a real customer. Runs the exact same path as
    the auto-reply bot (knowledge-base retrieval + your provider), and
    works even before you flip the master switch on, so you can try, then
    enable. Backed by `POST /api/ai/playground`.
  - **Setup** — the provider/key, business context, knowledge base, and
    auto-reply controls (moved here from Settings → AI Assistant).

### Changed

- The AI configuration moved out of **Settings → AI Assistant** into the
  new **AI Agents** section. No data change — same account config, new
  home. No migration required.

## [0.6.0] — 2026-07-02

Adds an **AI knowledge base** so the assistant (0.5.0) can answer from
your own content instead of handing off. Paste FAQs, policies, or
product details under **Settings → AI Assistant → Knowledge base**; the
relevant excerpts are retrieved into every draft and auto-reply.

### Added

- **Knowledge base with hybrid retrieval.** Lexical Postgres full-text
  search works for every account with no extra credentials. Optional
  **semantic search** (pgvector, OpenAI `text-embedding-3-small`) turns
  on when you add an **embeddings key** — semantic-primary, topped up
  with lexical to fill the result set. Anthropic-only accounts (Anthropic
  has no embeddings API) keep the lexical path with zero extra setup.
- **Knowledge base manager** in Settings — add/edit/delete documents and
  a **Reindex** action to backfill embeddings after adding a key. Both
  drafts and the auto-reply bot are grounded in the retrieved excerpts,
  and the prompt still instructs the model to hand off (auto-reply) or
  say it will follow up (draft) when the KB doesn't cover the question.
  **Migration required:** apply `supabase/migrations/030_ai_knowledge.sql`
  (enables `pgvector`; adds `ai_knowledge_documents` + `ai_knowledge_chunks`
  and an `embeddings_api_key` column on `ai_configs`).

## [0.5.0] — 2026-07-02

Adds the **AI reply assistant** — bring-your-own-key. Each account
pastes its own OpenAI or Anthropic key under **Settings → AI
Assistant**; wacrm calls the provider directly with that key, so
there's no per-seat AI fee and your conversation data never leaves
your own infrastructure for a wacrm-run service. The key is stored
AES-256-GCM-encrypted at rest (same as WhatsApp tokens) and never
returned to the client after saving.

### Added

- **AI-drafted replies in the inbox.** A ✨ button in the composer
  (agent+) reads the recent conversation and drops a suggested reply
  into the box for the agent to edit and send. Read-only server-side —
  `POST /api/ai/draft` never sends or stores anything. Respects your
  business context / persona from the settings prompt.
- **AI auto-reply bot.** When enabled, inbound messages that no
  deterministic Flow consumed and that have no agent assigned get an
  automatic LLM reply. Bounded by a per-conversation cap
  (`auto_reply_max_per_conversation`, default 3) and a clean human
  handoff: when the model can't confidently help — or the customer
  asks for a person — it stays silent and leaves the message for a
  human, and won't auto-reply on that thread again until re-enabled.
  Flows always win over the bot.
- **Settings → AI Assistant** (admin+ to edit): pick provider + model,
  paste your key, add business context/tone, toggle the assistant and
  auto-reply, set the per-conversation cap, and **Test key** against
  the provider before saving.
- Providers: OpenAI (Chat Completions) and Anthropic (Messages) behind
  one interface; model is a free-text field with sensible defaults, so
  you can point it at any current model your key can access.
  **Migration required:** apply
  `supabase/migrations/029_ai_reply.sql` (adds `ai_configs` +
  per-conversation auto-reply columns on `conversations`).

## [0.4.0] — 2026-07-01

Completes the public API (#245): **outbound event webhooks** so
automations can _react_ to activity instead of polling.

### Added

- **Outbound event webhooks (`/api/v1/webhooks`).** Register an HTTPS
  endpoint (scope `webhooks:manage`) to be POSTed to when an event
  happens in your account — `message.received`, `message.status_updated`,
  or `conversation.created`. Manage endpoints with
  `GET/POST /api/v1/webhooks` and `GET/PATCH/DELETE /api/v1/webhooks/{id}`.
  Each delivery is signed with an `X-Wacrm-Signature`
  (HMAC-SHA256 over `timestamp.body`) so receivers can verify
  authenticity and reject replays; the signing secret is returned once
  at creation and stored encrypted. Delivery is best-effort — an
  endpoint that fails repeatedly is auto-disabled after a threshold of
  consecutive failures. See `docs/public-api.md`.
  **Migration required:** apply
  `supabase/migrations/028_webhook_endpoints.sql`.
  ([#245](https://github.com/ArnasDon/wacrm/issues/245))

## [0.3.0] — 2026-07-01

Multi-user accounts ship. Every wacrm install is multi-tenant on the
database side: a single user's signup creates a fresh "account", and
every row is scoped to that account rather than to the user directly.
This release also opens the user-visible **Members** surface — invite
teammates by link, manage their roles, transfer ownership — to all
users. The `'account_sharing'` beta gate that hid it during
development is removed (mirrors the Flows soft-GA in 0.2.0). Existing
self-hosted instances keep working: every existing user is backfilled
as the sole owner of their own account and sees identical data, and a
solo owner who never invites anyone sees the same single-user app they
always did.

### Added

- **Public REST API (`/api/v1`) — groundwork.** A scoped, revocable
  **API key** system so you can drive wacrm from your own scripts and
  automations. Create keys under **Settings → API keys** (admin+),
  grant only the scopes each integration needs, and authenticate with
  `Authorization: Bearer <key>`. Keys are account-scoped and stored
  hashed (plaintext shown once). This release ships the auth layer,
  scopes, per-key rate limiting, the management UI, and a
  `GET /api/v1/me` probe to verify a key. See
  `docs/public-api.md`. **Migration required:** apply
  `supabase/migrations/026_api_keys.sql`. ([#245](https://github.com/ArnasDon/wacrm/issues/245))
- **Public REST API — data endpoints.** Built on the key auth above,
  so external automations can read and drive the CRM:
  - `POST /api/v1/messages` — send a text / template / media message to
    a phone number; finds-or-creates the contact + conversation
    (`messages:send`).
  - `GET/POST /api/v1/contacts`, `GET/PATCH /api/v1/contacts/{id}` —
    list (search + tag filter), create (find-or-create by phone), read,
    and update contacts, including tags (`contacts:read` /
    `contacts:write`).
  - `GET /api/v1/conversations`, `GET /api/v1/conversations/{id}`, and
    `GET /api/v1/conversations/{id}/messages` — browse conversations and
    their message history with delivery status (`conversations:read` /
    `messages:read`).
  - `POST /api/v1/broadcasts` + `GET /api/v1/broadcasts/{id}` — launch a
    template broadcast to a recipient list and poll its progress
    (`broadcasts:send`).
    All list endpoints share one cursor-pagination contract
    (`{ data, meta: { next_cursor } }`). No migration required — the
    scopes already existed and the tables are unchanged. Outbound event
    webhooks (react to inbound messages) are the remaining roadmap item.
    See `docs/public-api.md`. ([#245](https://github.com/ArnasDon/wacrm/issues/245))

### Changed

- **Tenancy moves from per-user to per-account.** RLS on every
  domain table (contacts, conversations, messages, broadcasts,
  automations, flows, pipelines, templates, tags, …) now checks
  account membership via a new SECURITY DEFINER helper
  `is_account_member(account_id, min_role)` instead of
  `auth.uid() = user_id`. The `user_id` columns stay on every row
  for assignment / audit but no longer enforce isolation.
- **WhatsApp config is one-per-account, not one-per-user.** The
  `whatsapp_config.UNIQUE(user_id)` constraint is replaced by
  `UNIQUE(account_id)`.
- **`flow_runs` idempotency key swaps to `(account_id, contact_id)`**
  so two accounts sharing a contact phone number can each run their
  own flows independently.
- **The signup trigger (`handle_new_user`) now also creates a
  personal account** and links the new profile to it as `owner`.

### Changed

- **Flow-media storage is now account-scoped.** Migration 016
  pathed uploaded files under `auth.uid()/...`, which orphaned
  flow media when a teammate left a shared account. New uploads
  go under `account-<account_id>/...` and any account member
  with the right role can edit them. Legacy paths remain
  writable by the original uploader for backward compatibility.
- **Webhook contact lookup now pre-filters in SQL.** Previously
  pulled every contact in an account just to JS-filter to one
  row by phone — fine when account = one user, painful when
  account = team. Pre-filter by phone suffix on the database
  side; re-apply `phonesMatch` on the (typically 0-2 row)
  candidate set.

### Migration required

- `supabase/migrations/020_account_sharing_followups.sql` —
  composite partial indexes on `automations(account_id,
trigger_type) WHERE is_active` and `flows(account_id) WHERE
status='active'` for the engine dispatch hot path; updated
  `flow-media` storage RLS to allow account-member writes under
  the new path convention. Idempotent.

- **Role-aware UI gating across the app.** The inbox composer's
  send button + textarea, the "New broadcast / automation / flow"
  buttons, the "Add pipeline / deal" buttons, and the "Add /
  Import contact" buttons are now disabled-with-tooltip for
  viewers (and for agents on settings-class actions). Choice:
  show-but-disable rather than hide, so the UI never feels
  silently broken to a teammate looking at a feature they don't
  yet have permission for.
- **Sidebar surfaces the active account** above the user info
  whenever the account name differs from your own — i.e. once
  you've renamed the account or joined a shared one. A default
  solo account is named after you, so the strip stays hidden to
  avoid duplicating your name in the footer.
- **Members is open to all users.** The `account_sharing` beta
  flag that hid the Settings → Members tab and the sidebar
  account strip during development is gone; the multi-user
  surface is now part of the standard app. (Same soft-GA move as
  Flows in 0.2.0.)

### Fixed

- **Inbound WhatsApp messages now land in the shared inbox.** The
  webhook + automations + flows engines used to route inbound
  events by `user_id`, which after the 017 migration only matched
  the WhatsApp config owner's automations / flows — teammates'
  rules never fired. PR 8 of the multi-user series flips every
  lookup to `account_id` so any member of the account sees the
  inbound message and any teammate's automation or flow can react
  to it. Also fixes incipient NOT NULL violations on
  `automation_logs`, `automation_pending_executions`, `flow_runs`,
  and `deals` — those tables gained `account_id NOT NULL` in 017
  but the engines hadn't yet been updated to populate it.

### Added

- **Duplicate phone numbers are now prevented across contacts.** A
  phone number can no longer become more than one contact in the same
  account. Adding a contact whose number already exists is blocked
  with a link to the existing record (and a softer warning for
  near-matches that share their last 8 digits); CSV import de-dupes
  within the file and against existing contacts, reporting
  "X imported, Y duplicates skipped". The rule is enforced by a
  database unique index on the normalized number, so the WhatsApp
  webhook, the form, import, and any future path all agree. Existing
  duplicates are merged into the oldest contact on upgrade (their
  conversations, deals, notes, and tags are re-pointed, nothing is
  lost). Closes #212.
- **Configurable default deal currency.** Each account can now pick
  its default currency under **Settings → Deals** (admin+); the app
  previously hardcoded USD throughout. New deals default to it, and
  pipeline-stage totals, the dashboard "Open Deals Value" card, the
  pipeline-value donut, and automation-created deals all use it.
  Existing deals keep the currency they were saved with — totals are
  shown in the account default with no exchange-rate conversion (one
  currency per account). Full guide:
  [Default currency](https://wacrm.tech/docs/settings#deals).
- **Members tab in Settings.** The user-facing surface for the
  multi-user APIs below, available to everyone (no beta flag). From
  Settings → **Members** an admin or owner can: see who's on the
  account with their role and join date, invite teammates by
  generating a one-time share link (pick the role + optional
  expiry), revoke pending invites, change a member's role, remove a
  member, and — as owner — transfer ownership. Recipients accept via
  a public `/join/[token]` page. Full guide:
  [Members docs](https://wacrm.tech/docs/members).
- **Account & member management API** — server-side endpoints
  backing the Members tab. All routes are role-gated and
  return Supabase-RLS-scoped data.
  - `GET /api/account` — caller's account + role. Any member.
  - `PATCH /api/account` — rename the account. Admin+.
  - `GET /api/account/members` — list members. Email visible to
    admin+ only; agents/viewers see name + avatar + role +
    joined date.
  - `PATCH /api/account/members/[userId]` — change a member's
    role. Admin+. Owner promotion/demotion goes through the
    transfer endpoint instead.
  - `DELETE /api/account/members/[userId]` — remove a member.
    Admin+. The removed user keeps their login and is moved to a
    freshly-created personal account (mirror of the signup flow).
  - `POST /api/account/transfer-ownership` — owner only. Atomic
    swap with the named member.
- **Invitation API + redeem flow** — the no-email, link-only
  invite path that powers the Members tab's "Invite member" button
  and the `/join/[token]` accept page.
  - `GET /api/account/invitations` — list outstanding (admin+).
  - `POST /api/account/invitations` — create an invite, returns
    the plaintext token + share URL **exactly once** (we store
    only the SHA-256 hash on the row). Body
    `{ role, expiresInDays?, label? }`. Admin+.
  - `DELETE /api/account/invitations/[id]` — revoke (admin+).
  - `GET /api/invitations/[token]/peek` — public, per-IP
    rate-limited. Returns `{ ok, account_name, role, expires_at }`
    or `{ ok: false, reason }` so the join page can render
    "You're being invited to <Account> as <Role>".
  - `POST /api/invitations/[token]/redeem` — authenticated.
    Atomically moves the caller's profile to the inviter's
    account and cleans up the orphan personal account. Refuses
    with 409 if the caller's current account already contains
    domain data (no silent data loss).

### Migration required

Apply against your Supabase project before deploying this version:

- `supabase/migrations/017_account_sharing.sql` — introduces the
  `accounts` and `account_invitations` tables plus an
  `account_role_enum` type; adds `account_id` to every
  user-scoped table and backfills it; rewrites every RLS policy;
  replaces the new-user trigger. Idempotent. **No data loss** —
  every existing user is mapped to a freshly-created account
  with role `owner` and every existing row of theirs is linked
  to that account.
- `supabase/migrations/018_account_member_rpcs.sql` — adds three
  `SECURITY DEFINER` RPCs (`set_member_role`,
  `remove_account_member`, `transfer_account_ownership`) that
  back the member-management API. They self-check the caller's
  role and raise SQLSTATE `42501` / `22023` on forbidden / bad
  input so the API layer can map cleanly to 403 / 400.
  Idempotent.
- `supabase/migrations/019_invitation_rpcs.sql` — adds two
  `SECURITY DEFINER` RPCs: `peek_invitation` (anonymous read by
  token hash, returns a fixed-shape JSON envelope) and
  `redeem_invitation` (authenticated atomic move + orphan
  cleanup, with a domain-data safety check). Both bypass the
  RLS that would otherwise block their reads/writes. Idempotent.
- `supabase/migrations/021_account_default_currency.sql` — adds
  `accounts.default_currency` (`TEXT NOT NULL DEFAULT 'USD'`, with a
  3-letter-code `CHECK`) backing the configurable default currency.
  Idempotent; existing accounts backfill to `USD`. **Apply before
  deploying** — the app now reads this column when loading the
  account, so an un-migrated database breaks account loading.
- `supabase/migrations/022_contact_phone_dedup.sql` — adds the
  generated `contacts.phone_normalized` column, **merges existing
  duplicate contacts into the oldest** (re-pointing conversations,
  deals, notes, tags, custom values, and broadcast recipients — no
  data loss), then adds a `UNIQUE (account_id, phone_normalized)`
  index. Idempotent. **Apply before deploying** — CSV import reads
  `phone_normalized`, and the index is what enforces de-duplication
  for every write path. The one-shot merge runs inside the migration.

## [0.2.2] — 2026-05-29

Flow nodes can now send media. Closes the most-requested gap from user
feedback after the v0.2.0 Flows launch — flows were text-only and
couldn't deliver an invoice, receipt, product photo, or short demo
video mid-conversation.

### Added

- **`send_media` flow node.** Send an image (PNG / JPEG / WebP), video
  (MP4 / 3GP), or document (PDF, Word, Excel, PowerPoint, TXT) to the
  customer from any point in a flow. Pick a file in the builder, it
  uploads to the new `flow-media` Supabase Storage bucket, and Meta
  fetches the public URL at send time. Optional caption (1024 char cap,
  supports `{{vars.X}}` interpolation); documents also take an optional
  filename shown in the recipient's chat. Auto-advances after send —
  same suspend semantics as `send_message`.
  ([#156](https://github.com/ArnasDon/wacrm/pull/156))

### Migration required

Apply against your Supabase project before deploying this version:

- `supabase/migrations/016_flow_media.sql` — does two things:
  1. Adds `'send_media'` to the `flow_nodes.node_type` CHECK
     constraint. Without this the `send_media` node fails to save with
     a constraint violation.
  2. Creates the public `flow-media` Supabase Storage bucket (16 MB
     file-size cap, image / video / document MIME allowlist) plus
     per-user RLS policies (path prefix = `auth.uid()`). Without this
     the builder's file picker fails on upload. Same shape as the
     `avatars` bucket from migration 008 — the bucket is **public** so
     Meta can fetch the URL without credentials.

The migration is idempotent and safe to re-run.

## [0.2.1] — 2026-05-26

Bug-fix release. Plugs a silent inbound-message drop that triggered
when two users on the same instance saved the same WhatsApp
`phone_number_id`.

### Fixed

- **Inbound WhatsApp messages no longer silently disappear** when two
  users have claimed the same `phone_number_id`. Previously the
  webhook used `.single()` to look up the owning config, which errors
  `PGRST116` for both 0 rows _and_ ≥2 rows — the second user's save
  put the DB into the ≥2-row state and every inbound message was
  dropped while the log misleadingly reported _"No config found for
  phone_number_id"_. Three layers of fix: `POST /api/whatsapp/config`
  now returns **409** when another user has already claimed the
  number, the webhook lookup distinguishes 0 rows from ≥2 rows and
  logs the conflicting `user_id`s, and a new DB constraint
  (`UNIQUE(phone_number_id)`) prevents the bad state at the storage
  layer. Reported in
  [#136](https://github.com/ArnasDon/wacrm/issues/136), fixed in
  [#143](https://github.com/ArnasDon/wacrm/pull/143).

### Migration required

Apply against your Supabase project before deploying this version:

- `supabase/migrations/013_whatsapp_config_phone_number_id_unique.sql`
  — adds `UNIQUE(phone_number_id)` to `whatsapp_config`. **Fails
  loudly with a copy-pasteable resolution hint** if duplicate rows
  already exist; auto-deduping would destroy encrypted tokens, so
  the operator picks which row keeps the number. To check first:

  ```sql
  SELECT phone_number_id, array_agg(user_id) AS owners, count(*) AS n
  FROM whatsapp_config
  GROUP BY phone_number_id
  HAVING count(*) > 1;
  ```

  If that returns rows, `DELETE` the duplicate row(s) you want to
  drop, then re-run the migration.

### Note on multi-user setups

wacrm is intentionally **single-tenant per WhatsApp number**. RLS on
`conversations`/`messages` is `auth.uid() = user_id`, so a second
user physically cannot read messages routed to a different owner —
two users sharing one number was never supported. If you need
multiple humans handling the same inbox, run them under one shared
account.

## [0.2.0] — 2026-05-22

The **Flows** release. Adds a no-code, branching, button-driven WhatsApp
conversation engine that runs alongside Automations. Also ships a
5-theme color picker in Settings and opens Flows to all users.

### Added

#### Flows — branching chatbot conversations

- **Module + schema.** New `flows`, `flow_nodes`, `flow_runs`,
  `flow_run_events` tables with partial unique indexes that enforce
  one active run per contact. Widened `messages.content_type` CHECK
  to accept `'interactive'`; added `interactive_reply_id` column so
  the inbox can render button/list taps.
  ([#112](https://github.com/ArnasDon/wacrm/pull/112))
- **Runner engine.** `dispatchInboundToFlows` parses every inbound
  webhook, decides whether the message is a reply on an active run
  or a fresh trigger, advances the state machine, and reports back
  to the webhook so consumed messages don't also fire automations.
  Idempotent on Meta's `message_id`.
  ([#114](https://github.com/ArnasDon/wacrm/pull/114))
- **No-code builder UI** at `/flows`. Linear-list editor with
  per-node config forms, live validator, draft/active/archived
  status, and a 5-route REST API (`GET/POST /api/flows`,
  `GET/PUT/DELETE /api/flows/[id]`, `POST /api/flows/[id]/activate`,
  `GET /api/flows/[id]/runs`, `GET /api/flows/templates`).
  ([#115](https://github.com/ArnasDon/wacrm/pull/115))
- **Templates + v1.5 node types.** Three starter templates
  (Welcome menu, FAQ bot, Lead capture) cloneable from the New-flow
  dialog. Three new node types: `collect_input` (capture customer
  text into a variable), `condition` (branch on var / tag / contact
  field), `set_tag` (add or remove a tag). `{{vars.X}}` interpolation
  in send_message + collect_input prompts. Per-flow run-history
  viewer at `/flows/[id]/runs`.
  ([#117](https://github.com/ArnasDon/wacrm/pull/117))
- **Stale-run sweep cron** at `GET /api/flows/cron` — marks runs
  past their configured timeout (default 24h) as `timed_out` so
  abandoned conversations free up the contact for new triggers.
  Reuses `AUTOMATION_CRON_SECRET`.
  ([#114](https://github.com/ArnasDon/wacrm/pull/114))

#### Color themes

- **5 color themes** (Violet default, Emerald, Cobalt, Amber, Rose)
  selectable from a new **Appearance** tab in Settings. CSS variables
  scoped under `html[data-theme="..."]`, applied at runtime via
  `dataset.theme`, persisted to `localStorage`. Inline boot script in
  `layout.tsx` replays the choice before first paint so there's no
  flash of the default.
  ([#132](https://github.com/ArnasDon/wacrm/pull/132))
- **Theme tokenization sweep** — every previously hard-coded
  `violet-*` Tailwind class replaced with `primary` tokens across
  ~49 files. Picking a non-violet theme now themes the whole app,
  not just the chrome.
  ([#133](https://github.com/ArnasDon/wacrm/pull/133))

### Changed

#### Flows — soft-GA

- **Flows is now available to every authenticated user.** The
  per-account beta gate is gone; the sidebar entry + page header
  carry a small "Beta" chip as the only remaining signal.
  ([#134](https://github.com/ArnasDon/wacrm/pull/134))
- **Editor UX**:
  - Internal `node_key` + per-button/row `reply_id` identifiers
    hidden behind a per-node "Show advanced" disclosure.
    ([#118](https://github.com/ArnasDon/wacrm/pull/118))
  - `send_list` nodes can have multiple sections.
    ([#119](https://github.com/ArnasDon/wacrm/pull/119))
  - Collapsed node cards show a 1-line content preview per node
    type (text excerpt, button titles, condition summary, etc.).
    ([#120](https://github.com/ArnasDon/wacrm/pull/120))
  - Validation issues are clickable: jump to + flash the offending
    node.
    ([#121](https://github.com/ArnasDon/wacrm/pull/121))
  - Unsaved-changes "● Edited" indicator + `beforeunload` reload
    guard.
    ([#122](https://github.com/ArnasDon/wacrm/pull/122))
  - New-flow dialog actually widens to fit the 3 template cards
    (was capped at 384px by a baked-in `sm:max-w-sm` from shadcn).
    ([#129](https://github.com/ArnasDon/wacrm/pull/129),
    [#131](https://github.com/ArnasDon/wacrm/pull/131))
  - Validation panel pinned to the viewport bottom so
    activate-readiness follows the user as they scroll through nodes.
    ([#130](https://github.com/ArnasDon/wacrm/pull/130))

#### Engine reliability

- **Atomic `execution_count` increment** via SECURITY DEFINER RPC —
  prevents lost counts when two webhooks start runs concurrently.
  Mirrors the automations engine pattern.
  ([#124](https://github.com/ArnasDon/wacrm/pull/124))
- **Preload all flow_nodes once per dispatch** — one SELECT per
  inbound instead of one per advance-loop iteration. A 5-node
  auto-advance chain now costs 1 round trip, not 5.
  ([#125](https://github.com/ArnasDon/wacrm/pull/125))
- **Wasted re-read dropped** after reprompt reset; `loadActiveRun`
  switched to defensive `.limit(1)` so a migration glitch producing
  duplicates can't crash dispatch.
  ([#126](https://github.com/ArnasDon/wacrm/pull/126))

### Security

- **PII redacted from `reply_received` event payload** — customer
  text is no longer persisted to `flow_run_events.payload`; only
  the length is. A `collect_input` prompt asking "what's your card
  number?" used to leave the PAN sitting in the events table.
  ([#123](https://github.com/ArnasDon/wacrm/pull/123))
- **Constant-time cron-secret compare** on `/api/flows/cron`
  (`crypto.timingSafeEqual`) to close a theoretical
  timing-side-channel on the `x-cron-secret` header check.
  ([#127](https://github.com/ArnasDon/wacrm/pull/127))

### Fixed

- **`/flows` no longer spuriously redirects to `/dashboard`** when
  navigating in. Root cause: `useAuth` flipped `loading: false`
  before the profile fetch resolved. `use-auth` now exposes a
  separate `profileLoading` boolean.
  ([#128](https://github.com/ArnasDon/wacrm/pull/128))

### Migration required

Apply, in order, against your Supabase project:

1. `supabase/migrations/010_flows.sql` — Flows core tables, indexes,
   RLS policies, and the `messages` schema widening.
2. `supabase/migrations/011_profile_beta_features.sql` — adds the
   `profiles.beta_features` column. Surviving for future betas;
   Flows no longer reads it.
3. `supabase/migrations/012_flows_increment_counter.sql` — atomic
   counter RPC. Without this the engine still runs but
   `flows.execution_count` is racy.

Each migration is idempotent — safe to re-run if you're not sure
whether you applied a previous one.

### Removed

- **`src/lib/flows/feature-flag.ts`** + its tests. Flows is open to
  all users; the `profiles.beta_features` column itself survives
  for future beta gates.
  ([#134](https://github.com/ArnasDon/wacrm/pull/134))

---

## [0.1.1] — 2026-05-19

### Added

- Chat actions in the inbox: emoji reactions, reply-with-quote, and
  copy-text on individual messages. Hover on desktop, long-press on
  touch. Outbound reactions and replies forward to WhatsApp via the
  Cloud API; inbound reactions and swipe-replies from customers
  arrive through the webhook and appear in real time.

### Migration required

- Apply `supabase/migrations/009_message_actions.sql` to your
  Supabase project. It adds `messages.reply_to_message_id` and the
  new `message_reactions` table (with RLS and realtime). The
  migration is idempotent — safe to re-run.

### Changed

- The webhook no longer stores inbound customer reactions as fake
  text messages. They are written to `message_reactions` instead,
  so any custom queries that counted reactions as messages will
  need updating.

---

## [0.1.0]

Initial template release. Core CRM: inbox, contacts, pipelines,
broadcasts, automations (with a Wait-step cron drain), WhatsApp
Cloud API integration, Supabase auth + RLS.
