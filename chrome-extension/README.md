# Add to WDW — browser extension

One button: capture the Zillow listing you are looking at into the Wholesaling Deal Workspace.

**Load it:** Chrome → `chrome://extensions` → Developer mode on → **Load unpacked** → select
this `chrome-extension` folder. No build step; after an edit, press the reload arrow on the
extension's card.

**It needs WDW running** at `http://localhost:4173` (`./start.sh` in the project root). Change
the address in the extension's Options if you work somewhere else.

Full documentation — architecture, captured fields, deduplication rules, permissions,
troubleshooting, roadmap — is in [`../docs/chrome-extension.md`](../docs/chrome-extension.md).

```
manifest.json            MV3. activeTab + scripting + storage + tabs, one host permission.
src/inject/zillow-extract.js   Reads the listing page. Injected on click. Unit-tested against
                               fixtures in tests/unit/zillow-extract.test.ts.
src/background.js        Injects the reader, finds or opens the WDW tab, calls its bridge.
src/popup.*              Preview, the button, the result.
src/options.*            Where WDW is.
src/lib/settings.js      Storage helpers and the "is this a property page" test.
icons/make-icons.py      Regenerates the icons. No dependency to install.
```

The extension holds no credentials and duplicates no database logic. It calls
`window.__wdwCapture.ingest` in a WDW tab; the app validates, deduplicates and stores.

## 1.6.0 — "From a PPL provider": provider buttons and the seller (D-151)

The PPL box is now **From a PPL provider**. Tick it and choose the provider — **LZ** (LeadZolo), **iSL**
(iSpeedToLead), **PL** (PropertyLeads) or **Other** (type the vendor) — then type the **seller name** and
**seller phone** exactly as the provider shows them. That is what lets you match the WDW lead back to the
provider's record.

- The seller is linked to the property as a **Seller** contact, sourced to the provider, with the number
  labelled "<provider> lead form", and becomes the **primary** contact — on a new property or one already in WDW —
  so Calls rings them first. Whoever was primary before stays linked.
- If a contact on the property already has that number (or that name), it is the same person: the number fills a
  blank, they become primary, and nothing is renamed or re-roled.
- The name and number are also written into the PPL source record's note ("Seller per LeadZolo: …").
- The phone must be 10 digits (a leading 1 is dropped); the popup refuses anything else rather than guessing.

Needs capture bridge v5. An older WDW tab saves the property and the PPL mark but not the seller, and the popup
says so.

## 1.5.0 — "Also a PPL lead" and "Who is this contact?" (D-150)

The preview now asks two optional questions before **Add to WDW**:

- **Who is <name>?** Owner · Listing agent · Not sure. Pre-selected from what the page says (an FSBO page that
  labels the owner suggests Owner; an agent listing suggests Listing agent; anything unclear suggests Not sure,
  which keeps the number out of Calls until you confirm it). Your choice is sent only if you change it; otherwise
  WDW applies its own evidence rule.
- **Also a PPL lead** — off every time the popup opens. Tick it for a lead you bought (LeadZolo, another vendor,
  or provider unknown); optionally add their lead ID or link and the real date you received it. Leave the date
  blank if you do not know it — WDW never fills one in.

If the property saves but the PPL mark does not, the result says so and offers **Retry PPL mark**, which marks
only PPL. Needs a WDW build with capture bridge v4 — an older WDW tab ignores the PPL choice and the popup says so.
After updating this folder, turn the extension off and on at `chrome://extensions` (the reload arrow can leave
the old background worker running).
