# Wholesaling Deal Workspace — Stable

A local-first, property-centered workspace for a real house-wholesaling phone-call
workflow: import lead lists, run scripted calls with MCTP qualification, analyze offer
scenarios with a decimal-safe matrix, record offers and strategies, draft human-reviewed
emails, and manage follow-up — with every material value carrying an evidence status and
the full history preserved.

> This is an operational tool, not legal, brokerage, title, tax, construction, or
> investment advice. Seed scripts and email templates are **drafts pending owner and
> local professional review**. Scenario calculations are sensitivity estimates only.

## Install and run

Requires Node.js 22+.

```bash
npm install
npm run dev        # development server (http://localhost:5173)
```

Production build + local launch:

```bash
npm run build
npm run preview    # serves the built app at http://localhost:4173
```

The app now has one workspace: the operator's records. Settings → Testing utilities →
**Add comps & recommendations** can load the bundled Zillow candidate comps, estimated ARV,
repair planning allowance, analysis run, and draft recommendation for the original 28 records.
The action downloads a recovery backup first and will not duplicate research.
These are provisional research records—not verified appraisals, closed-sale dates,
renovation assessments, contractor bids, or buyer commitments.

## Tests and checks

```bash
npm run typecheck   # TypeScript
npm run lint        # oxlint
npm test            # unit + integration (Vitest, fake-indexeddb)
npm run test:e2e    # browser end-to-end (Playwright; run `npm run build` first,
                    # and `npx playwright install chromium` once)
```

## Where your data lives and how it follows you

- IndexedDB is the immediate/offline working copy. When Supabase is configured and you sign
  in, every repository save/delete is also placed in a durable local outbox and mirrored to
  owner-scoped cloud records. Interrupted uploads retry automatically.
- A newly signed-in browser with no deal data restores the validated cloud workspace
  automatically. An open browser receives changes from another browser through Supabase
  Realtime. Sign in once in each browser profile; authentication sessions then persist.
- If both a browser and Supabase already contain pre-sync deal data, Settings asks which copy
  should initialize sync. Neither is silently overwritten. Point-in-time cloud snapshots and
  the optional local snapshot folder remain available as additional recovery layers.
- It is **not encrypted** beyond what your OS/browser provide. Use a device with login and
  disk encryption; avoid shared or public computers.
- Clearing one browser's site data removes that local copy and its Supabase session, but it
  does not remove the cloud workspace. Sign in again to recover it. Manual restore still
  validates the file and downloads a pre-restore backup before replacing anything.
- The operator selector is an attribution label. Supabase authentication is the security
  boundary for the cloud workspace.
- Simultaneous edits to the exact same record use last-arrival-wins. Separate call, offer,
  lead-source, and timeline records retain their append-only history.

### Supabase setup

1. Apply `supabase/migrations/*` to the project after running the read-only preflight.
2. Add `wholesaling` to the project's Data API exposed schemas.
3. Put the project URL and **publishable** key (never a secret/service-role key) in `.env`.
4. Create/sign in to the operator account from Settings → Cloud sync & recovery.

### Same build in every browser

The `stable/auto-snapshot` branch is the production candidate. Every verified push runs
typecheck, unit/integration tests, and a production build in GitHub Actions. The connected Vercel
project deploys that same branch. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as encrypted
Vercel environment variables for Production, Preview, and Development. Private property data is
never committed to GitHub or stored in Vercel; authenticated records remain in Supabase.

## What V1 does

Dashboard queue · property list/pipeline/saved views · CSV/XLSX import with mapping,
validation, parcel-aware duplicate decisions and enrichment · Channel (On/Off-Market) and
Lead Source on every property, with append-only multi-source provenance (campaign, list,
source date, the list's own ranking, and every column it carried) · multi-contact roles with neutral
agency/representation fields · versioned agent/seller scripts with declarative branches ·
structured call sessions (MCTP, outcomes, completion gate) · comps/ARV opinions ·
property photos with cover thumbnail and slideshow (local working copy; private cloud mirror
when signed in) ·
rate-based and itemized repair estimates · live configurable offer matrix
(`Formula Offer = ARV × multiplier − rate × sqft`, defaults 0.60–0.80 × $35–$50) · frozen
immutable analysis runs · recommendations with override reasons · append-only offer
events and strategy classifications · human-reviewed email drafts (mailto/copy handoff —
**V1 never sends email**) · follow-up queues · append-only timeline · JSON backup/restore
and CSV export.

Still out of scope: automated communications, contracts/e-sign, land analysis, and unattended
AI/API actions. Cloud sync was pulled forward by owner request; it does not change the human
review gates or house/land safety boundary.

Photos are downscaled in the browser and stored as Blobs in IndexedDB alongside every other
record. They are **included in JSON backups** as base64, so a backup grows by roughly 1.4x
the stored photo bytes — the Photos tab shows the current total per property.

## Importing a lead list

**Imports → choose a file**, or start from a prepared list in `private-data/campaigns/`. You describe
the list once — channel, lead source, campaign, source date, default state/county, and whether
the file writes names as `John Smith` or `SMITH JOHN` — then map its columns; the mapping and
these settings are remembered for the next file with the same headers.

Nothing is written until you confirm. The preview reports new properties, properties already in
the workspace, invalid rows and missing data. A property already present is **enriched** by
default: it keeps every value it already answers, gains only its blanks, and records the new
list as an additional lead source. Columns you do not map are preserved verbatim on that source
record and shown on the property's **Lead source history** card — nothing in the file is thrown
away.

To add a prepared campaign, drop the CSV/XLSX in `private-data/campaigns/` and add an entry to
`manifest.json`. No code change is required.

## Capturing a listing from the browser

A Chrome extension puts an **Add to WDW** button on the Zillow listing you are looking at: one
click captures the property — address, price, beds, baths, square footage, the listing agent,
the price history — into this workspace, ready to call. Capturing the same house twice is safe:
it fills blanks and never touches anything you entered yourself.

There is no server involved. The extension hands the capture to the running app, which
validates and stores it exactly as the Import page would. Load it from `chrome-extension/` —
setup, captured fields, deduplication rules and troubleshooting are in
[`docs/chrome-extension.md`](docs/chrome-extension.md).

## Documentation

`docs/` — requirements, architecture, data model, security, design brief, decision log,
risk register, QA checklist, UAT plan, traceability, backlog, status, changelog,
release notes, browser extension. The authoritative specification is
`../WHOLESALING_DEAL_WORKSPACE_V1_PRODUCT_BUILD_SPEC.md`.


## Connected goals and communication workflow (2026-09-05)

The dashboard now tracks confirmed activity with switchable Goals/Points views, a teal daily
offer calendar, streaks and milestones. Default targets are 5 new offers/day and 35/week.
Choose additional goals on the dashboard. Record signed contracts and closings on the property
with actual dates; their points and metrics derive from those confirmations.

Send Email starts with an email type, uses saved profile details and selected offer terms,
and opens your reviewed message in your default mail app. Configure Apple Mail as default
and you@example.com as the default sending account. Add contract attachments in Mail.
Confirming an offer was sent credits one new property offer and creates next-day follow-up.
See [the implementation plan](docs/progress-implementation-plan.md) for counting rules and checks.

The Call button can launch Apple's phone handler. On iPhone, enable Calls on Other Devices
and allow the Mac; use Apple's audio controls for iPhone or Mac microphone/speakers.
Starting a session is not a completed call. Save the outcome and explicitly confirm when
you reached an agent and collected property data. No external communications are automated.
