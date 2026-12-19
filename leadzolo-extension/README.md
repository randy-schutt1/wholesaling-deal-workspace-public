# LeadZolo → WDW — browser extension

One button: send the LeadZolo seller lead you are looking at into the Wholesaling Deal Workspace —
the property, the owner, their phones and emails, and LeadZolo's facts (reason for selling, how
soon, mortgage balance, estimated value and equity).

**Load it:** Chrome → `chrome://extensions` → Developer mode on → **Load unpacked** → select this
`leadzolo-extension` folder. No build step; after an edit, switch the extension off and on.
It is separate from the Zillow "Add to WDW" extension in `../chrome-extension` — green **L** icon
instead of the blue **W** — and both can be installed at once.

**Where leads go:** the deployed workspace by default. Change it in the extension's Options
(Test connection there says whether that workspace is cloud-syncing).

**Using it:** open a lead's detail page on LeadZolo (the one showing Fulladdress, Skip Trace
Phones, Reasonforselling…), click the green L, check the preview, press **Send to WDW**.

What happens to the numbers:
- The Contact card's phone — the number the seller submitted — goes first, labelled `lead form`.
- Skip-trace numbers flagged `[DNC]` are **withheld** (owner rule, D-138). The preview strikes
  them through; the lead-source record lists them under "Do-not-call numbers withheld".
- A lead whose every number is DNC arrives in Research, not on the call list.

If a field comes through blank that the page clearly shows, press **Copy what was read** in the
popup and paste it to whoever maintains this — it is exactly what the reader saw.

```
manifest.json                  MV3. activeTab + scripting + storage + tabs; no LeadZolo host permission.
src/inject/leadzolo-extract.js Reads the page's label/value pairs and the Contact card. No judgement.
                               Tested in tests/unit/leadzolo-extract.test.ts against four layouts.
src/background.js              Injects the reader, finds or opens the WDW tab, calls ingestLead.
src/popup.*                    Preview (with DNC numbers struck through), the button, the result.
src/options.*                  Which workspace.
src/lib/settings.js            Storage helpers (copied from the Zillow extension).
icons/make-icons.py            Regenerates the icons.
```

The meaning of every value is decided in WDW, not here: `src/domain/leadCapture.ts` (the gate,
DNC rule, Distress Stack vocabulary) and `src/services/leadCaptureService.ts` (runs the lead
through the importer — parcel-first dedupe, strictly additive enrichment). Decision D-146.
