// Domain entity types — spec §11. All money fields are integer cents (suffix `Cents`),
// multipliers are basis points (suffix `Bp`, 10000 = 1.0). Timestamps are ISO-8601 strings.

export type UUID = string;
export type ISODate = string;

export type EvidenceStatus = 'VERIFIED' | 'REPORTED' | 'ESTIMATED' | 'UNKNOWN';

// Deal defaults live with the maths that consume them; re-exported here so configuration
// types read in one place.
export type { DealDefaults, DealDefaultsConfig, ExitStrategy } from './dealMath';
import type { DealDefaultsConfig, ExitStrategy } from './dealMath';

export interface Provenance {
  evidenceStatus: EvidenceStatus;
  sourceName: string;
  sourceUrlOrReference: string;
  observedAt: ISODate | '';
  enteredBy: string;
  notes: string;
}

export interface SourcedValue<T> extends Provenance {
  value: T | null;
  unit?: string;
}

export interface AuditMeta {
  createdAt: ISODate;
  createdBy: string;
  updatedAt: ISODate;
  updatedBy: string;
}

export type Stage =
  | 'RESEARCH' | 'READY_TO_CALL' | 'CONTACT_ATTEMPTED' | 'CONTACTED' | 'QUALIFIED'
  | 'ANALYSIS' | 'OFFER_MADE' | 'FOLLOW_UP'
  | 'UNDER_CONTRACT' | 'TITLE_DUE_DILIGENCE' | 'DISPOSITION' | 'CLOSING' // V2 placeholders
  | 'CLOSED' | 'DEAD';

export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export type PropertyType =
  | 'SINGLE_FAMILY' | 'MULTI_FAMILY' | 'CONDO' | 'TOWNHOUSE' | 'MOBILE_HOME' | 'LAND' | 'OTHER';

/**
 * What the listing was actually offering when we found it (D-087).
 *
 * A rental listing is a different call to a different person: the owner is a landlord weighing
 * a vacancy against a sale, not a seller who has already decided to sell. Same property record,
 * same pipeline — but the conversation, the objections and the motivation are not the same, so
 * the record has to be able to say which one this is before the call is dialled.
 *
 * Optional on `Property`: every record written before this existed has no answer, and an absent
 * answer is UNKNOWN rather than a guess at FOR_SALE.
 */
export type ListingKind = 'FOR_SALE' | 'FOR_RENT' | 'UNKNOWN';

export type OccupancyStatus = 'OWNER_OCCUPIED' | 'TENANT_OCCUPIED' | 'VACANT' | 'UNKNOWN';

/**
 * Broad acquisition category for a lead. Deliberately only three values: the question it
 * answers is "how do I approach this property today" — an on-market lead goes through the
 * listing agent, an off-market lead goes to the owner after skip tracing. UNKNOWN is a real
 * answer for a record whose origin was never captured, and is rendered as "Unknown", never
 * silently as "Off-Market".
 */
export type LeadChannel = 'ON_MARKET' | 'OFF_MARKET' | 'UNKNOWN';


/**
 * How far a property has travelled toward being an assignable contract. Distinct from
 * `Stage`: the stage tracks the conversation, this tracks the deal. Labels and the
 * filterable list live in `domain/propertyList.ts`.
 */
export type AssignmentStatus =
  | 'NOT_EVALUATED' | 'POTENTIAL' | 'STRONG_CANDIDATE' | 'UNDER_CONTRACT'
  | 'ASSIGNED' | 'DOUBLE_CLOSE' | 'CLOSED' | 'PASSED';

/** How warm the lead is. Advisory triage only — never an input to an offer. */
export type LeadTemperature = 'HOT' | 'WARM' | 'COLD' | 'UNKNOWN';

/** Seller motivation band, summarised from the MCTP capture on calls. */
export type SellerMotivation = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

export interface Property extends AuditMeta {
  id: UUID;
  address1: string;
  unit: string;
  city: string;
  state: string;
  zip: string; // string — preserve leading zeros
  county: string;
  normalizedAddressKey: string;
  apn: string; // string — never numeric-coerce
  propertyType: PropertyType;
  /** For sale or for rent when we found it. Absent on records predating D-087 — read UNKNOWN. */
  listingKind?: ListingKind;
  beds: SourcedValue<number>;
  baths: SourcedValue<number>;
  sqft: SourcedValue<number>;
  lotSize: SourcedValue<number>;
  yearBuilt: SourcedValue<number>;
  occupancyStatus: SourcedValue<OccupancyStatus>;
  askingPriceCents: SourcedValue<number>;
  stage: Stage;
  priority: Priority;
  assignedOperatorId: UUID | '';
  currentStrategyClassificationId: UUID | '';
  currentRecommendedOfferId: UUID | '';
  /** Canonical public listing page (Zillow/Redfin/Propwire/MLS portal). '' when unknown. */
  listingUrl: string;
  market: string;
  campaign: string;
  source: string;
  tags: string[];
  deadReason: string;
  reactivationDate: ISODate | '';
  doNotContact: boolean;
  archived: boolean;
  notes: string;
  rawSourceData: Record<string, string> | null;
  importBatchId: UUID | '';
  /**
   * Deal-side classification, separate from `stage`: the stage says where the conversation
   * is, this says what the deal is worth doing. Optional — records written before this
   * field existed have it inferred at read time (`services/propertyListService.ts`), so no
   * migration is required and nothing is invented on disk.
   */
  assignmentStatus?: AssignmentStatus;
  /** Operator's read on the lead. Optional; derived from call outcomes when unset. */
  leadTemperature?: LeadTemperature;
  /** Operator's read on seller motivation. Optional; derived from MCTP capture when unset. */
  sellerMotivation?: SellerMotivation;
  /**
   * Where the property is, when a source stated it. Optional and absent on almost every
   * record: it exists so a captured comparable can be given a DISTANCE from the subject
   * (D-115), which is the difference between a sale up the street and one across a highway.
   * Never geocoded or inferred — only stored when a source said so.
   */
  latitude?: number | null;
  longitude?: number | null;
  /**
   * The operator kept this lead against its lists' verdict (D-139). `reason` is the verdict reason
   * they saw and overrode — the keep holds only while the verdict still says exactly that, so a
   * newer list with DIFFERENT bad news (sold, auction passed) puts the lead back up for review.
   * Absent = never kept.
   */
  verdictKeep?: { reason: string; at: ISODate; by: string };
  /**
   * Starred as a top prospect, and when. Presence IS the flag — the timestamp costs nothing
   * over a boolean and answers "what did I star this week", which a boolean cannot.
   *
   * The operator's own marker on a lead, not a fact about the house or the conversation, so
   * it carries no provenance and writes no timeline event: starring is triage, and a timeline
   * that logs every star and unstar buries the calls and offers it exists to hold. Absent on
   * every record written before it existed, which reads as not starred.
   */
  favoritedAt?: ISODate | '';
  /**
   * The operator's own answer to "how is this listed" (D-150). Wins over every captured
   * observation until cleared. Absent = no override; the listing evidence decides.
   */
  listingClassification?: { value: 'FSBO' | 'AGENT_LISTED' | 'NOT_LISTED'; at: ISODate; by: string };
  /**
   * County-record facts a source stated about the house (D-156): last sale, tax assessment,
   * property tax, HOA dues. Absent on every record until a Zillow capture fills it; read as
   * "not known", never as zero. See `PublicRecord`.
   */
  publicRecord?: PublicRecord;

  // --- Lead provenance projection (derived, never typed into) -------------------------
  // Recomputed from this property's `propertyLeadSources` records by
  // `services/leadSourceService.syncLeadSourceProjection`. Every field is optional: a
  // record written before provenance existed has none, and the read layer falls back to
  // the legacy free-text `source` (see `domain/propertyList.resolveChannel`) rather than
  // reporting a channel nobody recorded.
  //
  // `source` and `channel` describe the ORIGINAL (first) touch and never churn as new
  // sources arrive — that is what campaign attribution is asked to answer. `latestLeadSource`
  // and `latestChannel` describe the most recent touch, which is what tells the operator how
  // to approach the property today.

  /** Channel of the ORIGINAL lead source. Pairs with the legacy `source` field. */
  channel?: LeadChannel;
  /** When the original source observed this lead. '' when the source carried no date. */
  originalSourceAt?: ISODate | '';
  /** Lead source of the most recent touch. Equals `source` for a single-source property. */
  latestLeadSource?: string;
  /** Channel of the most recent touch. Equals `channel` for a single-source property. */
  latestChannel?: LeadChannel;
  /** When the most recent source observed this lead. */
  latestSourceAt?: ISODate | '';
  /** How many distinct source records this property carries. 0/absent = legacy record. */
  leadSourceCount?: number;
}

/**
 * Public-record facts about a property (D-156) — what the county says, as relayed by a source.
 *
 * Every fact carries its own provenance, because each can come from a different capture on a
 * different day. Written by `services/publicRecordService.mergePublicRecord`, which fills blanks
 * and lets a strictly NEWER fact (a later sale, a later tax year) advance; it never replaces a
 * value with one of the same or an older date. Tax history is append-by-year, never rewritten.
 */
export interface PublicRecord {
  lastSoldPriceCents?: SourcedValue<number>;
  /** YYYY-MM-DD. */
  lastSoldDate?: SourcedValue<string>;
  taxAssessedValueCents?: SourcedValue<number>;
  taxAssessedYear?: number | null;
  /** Property tax for `annualTaxYear`, in cents. */
  annualTaxCents?: SourcedValue<number>;
  annualTaxYear?: number | null;
  hoaMonthlyCents?: SourcedValue<number>;
  /** Whether the source said there is a homeowners association. false is a real answer. */
  hasHoa?: SourcedValue<boolean>;
  /** One row per tax year, newest first. Capped; a year once recorded is never edited. */
  taxHistory?: PublicRecordTaxYear[];
}

export interface PublicRecordTaxYear {
  year: number;
  taxPaidCents: number | null;
  assessedValueCents: number | null;
  sourceName: string;
  observedAt: ISODate | '';
}

/**
 * One recorded appearance of a property in a lead source — a list, a portal, a mailer
 * response, a drive-by. Append-only: the same property surfacing on a code-violation list in
 * August and on Zillow in November is TWO records, not one field overwritten. This is the
 * store that answers "which channels, lists and campaigns actually produced deals".
 *
 * Deliberately separate from the Property: a property fact (square footage, year built) is
 * true regardless of where the lead came from, while "Code Violation List — August 2026" is a
 * fact about the ACQUISITION, not about the house.
 */
export interface PropertyLeadSource extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  /** Broad acquisition category. */
  channel: LeadChannel;
  /**
   * Where this specific lead came from. Free text so an unforeseen source is never lost;
   * `domain/propertyList.sourceKey` normalises it to the known vocabulary for filtering and
   * falls back to the raw string for anything unrecognised.
   */
  leadSource: string;
  /** When the SOURCE observed this lead (list run date, listing date). '' when unstated. */
  sourceDate: ISODate | '';
  /** Campaign this source belongs to, e.g. "PBC Campaign #1 — Code Violations". */
  campaign: string;
  /** The specific list/run within the campaign, e.g. "PBC_Code_Violation_Leads_Master.csv". */
  listName: string;
  /** Original filename as uploaded. Kept even when `listName` is given a friendlier name. */
  originalSourceFile: string;
  /** The source's own identifier for this record, e.g. "PBC-CV-0001". '' when none. */
  sourceRecordId: string;
  /** The source's own score/rank, verbatim. '' when the source did not score its rows. */
  sourceScore: string;
  /** The source's own tier/priority band, verbatim, e.g. "A". '' when none. */
  sourceTier: string;
  /** Public URL or citation for this source. */
  sourceUrlOrReference: string;
  evidenceStatus: EvidenceStatus;
  /** The import that created this record. '' for a manually recorded source. */
  importBatchId: UUID | '';
  /** When this record entered the workspace (distinct from `sourceDate`). */
  importedAt: ISODate;
  /**
   * Every column this source carried that has no home on the Property, Contact or on this
   * record, kept verbatim and scoped to THIS source. Deliberately not merged into
   * `Property.rawSourceData`: two lists using the same column name for different things
   * would otherwise silently overwrite each other.
   */
  rawSourceData: Record<string, string> | null;
  notes: string;

  // --- Acquisition classification (D-150) ----------------------------------------------
  // All optional: every source written before D-150 has none of them and reads exactly as
  // before. See `domain/leadIdentity` for how they are read.

  /**
   * This record says the lead was bought pay-per-lead. Absent means UNCLASSIFIED — never "not
   * PPL". Independent of `channel`: a PPL lead can perfectly well be listed on Zillow too.
   */
  acquisitionType?: 'PPL';
  /** The PPL vendor ("LeadZolo"). '' = provider unknown. Mirrored in `leadSource` for filtering. */
  provider?: string;
  /** Who asserted it: the operator ticking "Also a PPL lead", or the provider's own record. */
  assertion?: 'OPERATOR_REPORTED' | 'PROVIDER_RECORD';
  /**
   * A correction: the id of the earlier source record this one corrects. The earlier record is
   * never edited — it stays in history and stops counting (`effectiveLeadSources`).
   */
  supersedes?: UUID;
  /** With `supersedes`: the earlier assertion was wrong and is withdrawn. Not itself a source. */
  retracted?: boolean;
  /** Why the correction was made. Required on every correction. */
  correctionReason?: string;
}

/**
 * Why this owner might sell.
 *
 * Motivation was scattered across six places — the lead-source string, the `tags` array,
 * `occupancyStatus`, days-on-market filters, free-text MCTP narrative and a single
 * `sellerMotivation` band — and a property could carry only one of them properly. It is the
 * question that decides whether a lead is worth a call, so it gets records of its own.
 *
 * Deliberately separate from `PropertyLeadSource`. Where a lead came from and why its owner
 * might sell are different facts that merely correlate: a probate property found on Zillow has
 * probate motivation and a Zillow source, and a code-violation list produces plenty of owners
 * with no intention of selling at all. Conflating them is what made "which signals produce
 * contracts" unanswerable.
 *
 * Append-only in spirit: an observation that was made stays made. A signal that stops being
 * true is RESOLVED with a note, never deleted, because "this was vacant in September" remains
 * a fact about the lead even after somebody moves in.
 */
export type DistressSignalKind =
  | 'CODE_VIOLATION' | 'CODE_LIEN' | 'PRE_FORECLOSURE' | 'TAX_DELINQUENCY' | 'EVICTION'
  | 'VACANT' | 'ABSENTEE_OWNER' | 'OUT_OF_STATE_OWNER' | 'PROBATE_INHERITED'
  | 'TIRED_LANDLORD' | 'MAJOR_REPAIRS' | 'DIVORCE' | 'FINANCIAL_DISTRESS' | 'RELOCATING'
  | 'LONG_DAYS_ON_MARKET' | 'PRICE_REDUCED'
  // Added D-122, because three prepared lists evidence them directly and nothing could
  // record what the source said. The first two are CAPACITY to sell rather than a reason to
  // — an owner with no mortgage can accept a cash number a leveraged owner cannot — and they
  // are weighted accordingly. LONG_TERM_OWNER is the corroborating half of the tired-landlord
  // read, never a reason on its own. FAILED_LISTING is a real event: the house was on the
  // market and did not sell.
  | 'HIGH_EQUITY' | 'FREE_AND_CLEAR' | 'LONG_TERM_OWNER' | 'FAILED_LISTING'
  | 'OTHER';

export interface DistressSignal extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  kind: DistressSignalKind;
  /**
   * What the source actually said, verbatim where there is a source. A list that reports
   * "Possible — violation text cites abandoned/unsecured/vacant condition" has told you both
   * the finding and its own confidence, and paraphrasing that away loses the second half.
   */
  detail: string;
  status: 'ACTIVE' | 'RESOLVED';
  resolvedAt: ISODate | '';
  resolvedNote: string;
  /**
   * The exact input this was derived from, e.g. `leadSource:<id>:Vacancy Indicator`. '' for a
   * signal a person recorded by hand.
   *
   * Two jobs: it makes a derivation run idempotent — re-running produces no duplicates — and
   * it makes derived signals separately identifiable, so a bad run can be undone without
   * touching anything an operator observed themselves.
   */
  derivedFrom: string;
}

export interface ListingPriceHistoryEntry {
  priceCents: number;
  date: ISODate | '';
  note: string;
}

export interface ListingRecord extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  listingUrl: string;
  listingSource: string;
  mlsOrReferenceId: string;
  listingAgentContactId: UUID | '';
  originalPriceCents: number | null;
  currentPriceCents: number | null;
  status: string;
  daysOnMarket: number | null;
  priceHistory: ListingPriceHistoryEntry[]; // append-only
  remarks: string;
  /**
   * What each capture of this listing reported about for-sale-by-owner (D-150), append-only.
   * A capture whose page did not say is not recorded — "did not say" is not "no". Read by
   * `domain/leadIdentity.readListingClassification`. Absent on listings captured before D-150.
   */
  fsboObservations?: { at: ISODate; forSaleByOwner: boolean }[];
}

/**
 * `LENDER` and `VENDOR` join the list because a deal has a money side and a work side that
 * were previously unrecordable (D-107). A transactional funder is not an attorney and a
 * roofer is not "other" — and D-103 made the funding fee a real deduction, which means the
 * funder behind it should be a person you can name and call.
 *
 * Deliberately roles on a Contact rather than modules of their own: the audit's test is
 * whether a thing needs its own screen, and neither does. They appear wherever contacts do.
 */
export type ContactRole =
  | 'SELLER' | 'CO_OWNER' | 'LANDLORD' | 'LISTING_AGENT' | 'BUYER_AGENT' | 'BROKER' | 'ATTORNEY'
  | 'TITLE_CONTACT' | 'LENDER' | 'VENDOR' | 'INVESTOR_BUYER' | 'TENANT' | 'OTHER';

/**
 * Where to physically mail this person. Separate from the property address on purpose: an
 * absentee owner's mailing address is the only address a letter can reach them at, and on a
 * code-violation or probate list it is frequently in another county or state. Optional —
 * a contact captured from a phone call has none.
 */
export interface MailingAddress {
  address1: string;
  city: string;
  state: string;
  zip: string;
}

export interface Contact extends AuditMeta {
  id: UUID;
  firstName: string;
  lastName: string;
  company: string;
  phones: { label: string; number: string }[];
  emails: { label: string; email: string }[];
  preferredChannel: 'PHONE' | 'TEXT' | 'EMAIL' | 'UNKNOWN';
  doNotContact: boolean;
  /** When do-not-contact was set, and why (D-127). Absent on flags set before that existed. */
  doNotContactAt?: ISODate | '';
  doNotContactReason?: string;
  provenance: Provenance;
  notes: string;
  /** Postal address for direct mail. Absent on contacts recorded before this existed. */
  mailingAddress?: MailingAddress;
  /**
   * How the owner holds title, verbatim from the source list — "Individual", "Trust",
   * "Estate / Heirs", "LLC / Corporate Entity". Drives who may actually sign: an LLC needs
   * its officer, an estate needs the personal representative. '' when unrecorded.
   */
  ownershipType?: string;
  /**
   * The canonical `Realtor` record this person is, when they are an agent we track.
   *
   * A Contact is a person attached to one property's transaction; a Realtor is a long-lived
   * relationship that outlives any single deal. The same human is legitimately both — and
   * until now nothing said so. `realtorBackfillService` derives Realtors from these very
   * contacts by matching names, and stored no link, so the moment it ran the same agent
   * existed twice with no way to get from one to the other.
   *
   * Deliberately stored on this side only. A realtor has many contacts (one per property they
   * are on), so this is the many side and the natural place for the key. "Which contacts are
   * this agent" is a filter over contacts, not a list that has to be kept in step — a second
   * copy on the Realtor would be a projection that can drift, which is the failure this field
   * exists to prevent.
   *
   * Absent on every contact written before this existed, and '' means "not an agent, or not
   * matched to one" — never "no agent record exists".
   */
  realtorId?: UUID | '';
}

export interface PropertyContactRole extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  contactId: UUID;
  role: ContactRole;
  isPrimary: boolean;
  ownershipOrDecisionStatus: string;
  agencyRepresentationStatus: string;
  buyerSideParticipationStatus: string;
  brokerApprovalStatus: string;
  requiredDisclosures: string;
  validFrom: ISODate | '';
  validTo: ISODate | '';
  notes: string;
}

// ---------- Scripts ----------

export type ScriptAudience =
  | 'LISTING_AGENT' | 'SELLER' | 'LANDLORD' | 'OBJECTIONS' | 'OFFER_PRESENTATION';
export type ScriptStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type QuestionType =
  | 'TEXT' | 'LONG_TEXT' | 'CURRENCY' | 'NUMBER' | 'DATE' | 'DATETIME'
  | 'SINGLE_SELECT' | 'MULTI_SELECT' | 'BOOLEAN' | 'CONDITION_RATING'
  | 'PHONE' | 'EMAIL' | 'INFORMATION_ONLY';

export type BranchOperator =
  | 'EQUALS' | 'NOT_EQUALS' | 'IN' | 'IS_EMPTY' | 'IS_NOT_EMPTY' | 'GREATER_THAN' | 'LESS_THAN';

export interface BranchCondition {
  field: string; // answer id or binding path
  operator: BranchOperator;
  value?: string | number | (string | number)[];
}

export interface ScriptItem {
  id: string;
  type: QuestionType;
  prompt: string;
  options?: string[];
  fieldBinding?: string; // e.g. "property.sqft", "conversation.hasOtherOffers"
  showWhen?: BranchCondition;
  required?: boolean;
  /**
   * 'PROPOSED' marks a line written by the app that the owner has not reviewed yet (D-152).
   * Absent = no claim either way (every seed line is still D-004 draft wording). Rewording the
   * line in the wording editor clears it — the words are then the owner's.
   */
  wordingStatus?: 'PROPOSED';
}

/**
 * Which conversation a seller section belongs to (D-152). The two are paths through ONE call,
 * not audiences, strategies or offers: choosing one records nothing about the seller.
 */
export type ConversationPath = 'CASH_OFFER' | 'SELLER_FINANCE';

export interface ScriptSection {
  id: string;
  title: string;
  items: ScriptItem[];
  showWhen?: BranchCondition;
  /** Absent = shared by every path. Set = shown only while that path is the one open. */
  path?: ConversationPath;
}

export interface ScriptDefinition extends AuditMeta {
  id: UUID;
  audience: ScriptAudience;
  name: string;
  purpose: string;
  currentPublishedVersionId: UUID | '';
}

export interface ScriptVersion extends AuditMeta {
  id: UUID;
  scriptDefinitionId: UUID;
  version: number;
  status: ScriptStatus;
  sections: ScriptSection[];
  approvalNote: string; // e.g. DRAFT pending owner/legal review
  publishedAt: ISODate | '';
}

// ---------- Calls ----------

export type CallOutcome =
  | 'NO_ANSWER' | 'VOICEMAIL_LEFT' | 'WRONG_NUMBER' | 'DO_NOT_CONTACT' | 'AGENT_REACHED'
  | 'SELLER_REACHED' | 'CALLBACK_REQUESTED' | 'NOT_INTERESTED' | 'INTERESTED_NEEDS_ANALYSIS'
  | 'VERBAL_OFFER_MADE' | 'COUNTER_RECEIVED' | 'WRITTEN_OFFER_REQUESTED'
  | 'FOLLOW_UP_REQUIRED' | 'PROPERTY_UNAVAILABLE' | 'PASS' | 'OTHER'
  // Added D-109. Most dials do not reach a decision maker, and until now every one of those
  // endings collapsed into NO_ANSWER or OTHER — which made an attempt log that could not
  // distinguish a dead number from a number nobody is answering.
  | 'VOICEMAIL_NO_MESSAGE' | 'NUMBER_UNREACHABLE' | 'GATEKEEPER_REACHED';

export interface MctpCategory {
  summary: string;
  details: string;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH' | '';
  evidenceStatus: EvidenceStatus;
  sourceContactId: UUID | '';
  unresolvedQuestions: string;
}

export interface MctpCapture {
  motivation: MctpCategory;
  condition: MctpCategory;
  timeframe: MctpCategory;
  price: MctpCategory;
  authorityDecisionMakers: string;
  occupancy: string;
  payoffLiensKnown: string;
  titleProbateHoaClues: string;
  preferredContactMethod: string;
  bestNextStep: string;
}

export interface CallSession extends AuditMeta {
  /** Explicit operator confirmation: reached an agent and collected property data. */
  qualityConversation?: boolean;
  id: UUID;
  propertyId: UUID;
  contactId: UUID;
  contactRole: ContactRole;
  direction: 'OUTBOUND' | 'INBOUND';
  status: 'IN_PROGRESS' | 'INCOMPLETE' | 'COMPLETED';
  startedAt: ISODate;
  endedAt: ISODate | '';
  scriptVersionId: UUID | '';
  scriptAudience: ScriptAudience | '';
  scriptVersionNumber: number | null;
  outcomes: CallOutcome[];
  contactResponse: string;
  summary: string;
  rawNotes: string;
  answers: Record<string, string | string[] | number | boolean | null>;
  confirmedBindings: string[]; // bindings the caller confirmed to apply
  mctp: MctpCapture;
  nextActionTaskId: UUID | '';
  terminalReason: string;
  operatorId: string;

  // --- Calls workspace (D-127) --------------------------------------------------------
  // All optional: every session recorded before the Calls page existed has none of them, and
  // an absent value means "not recorded", never a guess.

  /** The number actually rung. '' or absent when the call was not dialled from WDW. */
  phoneNumber?: string;
  /** 1 for the first outbound attempt on this property, counted at dial time. */
  attemptNumber?: number;
  /** The calling sitting this dial belonged to (`CallingSessionState.id`). */
  dialSessionId?: string;
  /** Why the queue put this lead in front of the operator, e.g. OVERDUE_FOLLOW_UP. */
  queueReason?: CallQueueReason;
  /** The offer recorded on this call, so a retried close-out never records it twice. */
  offerEventId?: UUID;

  /**
   * The seller conversation path open on this call (D-152). Absent = none chosen, which is
   * every call made before the paths existed. What was actually DISCUSSED is derived from the
   * answers (`domain/conversationPaths.discussedPaths`), never from this.
   */
  conversationPath?: ConversationPath;

  // --- Physical attempt and provider lifecycle (D-150) -----------------------------------
  // One CallSession is one physical attempt. All optional; absent = not recorded. `endedAt`
  // stays the operator's close-out time — these are what the phone itself reported.

  /** The dialer that placed it ('system-tel', or a provider id). */
  providerId?: string;
  /** The provider's own call id. Never set by the system phone, which cannot see the call. */
  providerCallId?: string;
  /** When the number was handed to something that rings it. Absent = never handed off. */
  handedOffAt?: ISODate | '';
  providerStartedAt?: ISODate | '';
  providerConnectedAt?: ISODate | '';
  providerEndedAt?: ISODate | '';
  /** The provider's terminal reason, verbatim class: COMPLETED, NO_ANSWER, BUSY, FAILED, CANCELED. */
  providerEndReason?: string;
  /**
   * The logical dial (one press of Call) this record belongs to (D-150 audit F11). A retry of
   * the same press before anything rang reuses it; a deliberate new dial — even to the same
   * number — gets a new key and therefore a new record. Absent on records written before it.
   */
  dialAttemptKey?: string;
}

/**
 * Why a lead is in today's call queue (D-127). Ordered by priority: the queue sorts on the
 * position in `CALL_QUEUE_REASONS`, and the first nine are mandatory (ADDED since D-139).
 */
export type CallQueueReason =
  | 'OVERDUE_CALLBACK' | 'OVERDUE_FOLLOW_UP' | 'CALLBACK_TODAY' | 'FOLLOW_UP_TODAY'
  | 'NEGOTIATION' | 'OFFER_FOLLOW_UP' | 'INTERESTED' | 'RETRY' | 'ADDED'
  | 'NEW_QUALIFIED' | 'NEW_LEAD';

/**
 * The one live calling sitting — Start Calling to End Session (D-127).
 *
 * Stored on the configuration record rather than in a store of its own. It is a single piece of
 * operational state, not history: the history of a sitting is the call sessions that carry its
 * id and the skip events on the timeline. Keeping it here also means no new IndexedDB store,
 * which would stall cloud sync until a Supabase migration admitted it.
 */
export interface CallingSessionState {
  id: UUID;
  operatorId: string;
  /** The operator's day it was started on (`dayKey` in `config.timezone`). */
  day: string;
  status: 'ACTIVE' | 'PAUSED' | 'ENDED';
  startedAt: ISODate;
  pausedAt: ISODate | '';
  endedAt: ISODate | '';
  /** The lead on screen, so a refresh mid-call returns to the same seller. '' between leads. */
  currentPropertyId: UUID | '';
  /** Leads the operator asked for beyond the daily target ("Call More Leads"). */
  extraLeads: number;
}

export interface CallingConfig {
  /** Dials the day's queue is filled up to. Mandatory calls are never cut to fit it. */
  dailyTarget: number;
  /** Local hours (0–23) at the lead's location inside which a lead is offered for dialling. */
  callWindowStartHour: number;
  callWindowEndHour: number;
  session?: CallingSessionState;
  /**
   * Today's skips, as the queue's working set — pruned to the current day on every write. The
   * durable record of a skip is its timeline event; this copy exists so building the queue does
   * not scan the whole timeline store on every refresh.
   */
  skips?: CallingSkip[];
  /**
   * Leads the operator put into Calls by hand (D-139). Each is in the queue — ahead of untouched
   * leads and never cut by the daily goal, though it takes a place in it (D-144) — until a call on it
   * is closed out after `at`; from then the ordinary rules decide.
   */
  added?: CallingPick[];
  /**
   * The Calls backlog (D-139): leads the operator took out of Calls. Out of every day's queue,
   * follow-ups included, until the operator adds them back.
   */
  backlog?: CallingPick[];
  /**
   * Fill untouched leads up to the daily goal automatically (D-144). Absent reads as on, which is how
   * Calls behaved before the choice existed. Off: the queue is follow-ups and the operator's picks,
   * and the open places are offered to fill on request.
   */
  autoFill?: boolean;
  /**
   * Leads sent back to the property list, as today's working set — pruned to the current day on every
   * write (D-144). Out of that day's queue only; unlike the backlog, tomorrow's rules apply again.
   */
  removed?: CallingRemoval[];
  /**
   * Which leads Calls prepares (D-150): a view over the records, never a stored lead list.
   * Absent reads as the All view, which is how Calls behaved before views existed.
   */
  scope?: CallingScope;
  /** Named views the operator saved. Configuration only; each re-reads the records when used. */
  savedScopes?: { id: string; name: string; scope: CallingScope }[];
  /** Seconds of wrap-up after a call ends before the next lead (D-150). Absent = 60. */
  wrapUpSeconds?: number;
}

export type CallingView = 'ALL' | 'DUE' | 'PPL' | 'ZILLOW_FSBO' | 'PPL_ZILLOW_FSBO' | 'REVIEW';

export interface CallingScope {
  view: CallingView;
  /** PPL providers to keep ('' = provider unknown). Empty = any. */
  providers?: string[];
  markets?: string[];
  /** Contact roles to keep, by the role the queue would ring. Empty = any. */
  roles?: ContactRole[];
  search?: string;
  /**
   * Narrow promised callbacks and due follow-ups to the view as well. Off (the default), every
   * commitment from every source is kept and only NEW leads come from the view — and when on,
   * the commitments left out stay counted on screen.
   */
  strict?: boolean;
  /** Among new (non-mandatory) leads, PPL leads with a real received date go first, newest first. */
  freshPplFirst?: boolean;
}

export interface CallingSkip { day: string; propertyId: string; reason: string; at: ISODate }

export interface CallingRemoval { day: string; propertyId: UUID; at: ISODate; by: string }

export interface CallingPick {
  propertyId: UUID;
  at: ISODate;
  by: string;
  /** The day it is planned for (`dayKey`), when that is later than the day it was added (D-144). */
  day?: string;
}

// ---------- Valuation / repairs / analysis ----------

export interface Comp extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  address: string;
  distanceMiles: number | null;
  saleDate: ISODate | '';
  salePriceCents: number | null;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  features: string;
  adjustmentsNotes: string;
  included: boolean;
  inclusionReason: string;
  /** Public listing page for this comp. '' when unknown; falls back to sourceUrlOrReference. */
  listingUrl: string;
  /**
   * What this comparable evidences. RENOVATED sales support the after-repair value; AS_IS
   * (unrenovated/distressed) sales support what the property would fetch without a rehab.
   * UNKNOWN when the condition at sale was not established — it supports neither number.
   */
  compBasis: CompBasis;
}

export type CompBasis = 'RENOVATED' | 'AS_IS' | 'UNKNOWN';

/**
 * A property photo. Images are stored as Blobs in IndexedDB — local-first, never uploaded.
 * A photo is evidence of condition, so it carries the same provenance as any other material
 * value: who captured it, from what source, and when it was observed.
 */
export interface PropertyPhoto extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  caption: string;
  /** Ascending display order within the property. */
  sortOrder: number;
  /** Downscaled image shown in the slideshow. */
  image: Blob;
  /** Small preview for grids, list rows, and the workspace header. */
  thumbnail: Blob;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  /** The picture that represents this property everywhere it is shown small. */
  isCover: boolean;
  originalFileName: string;
  originalByteSize: number;
}

/**
 * What kind of paperwork a property document is.
 *
 * Deliberately the categories a wholesaling deal actually produces, not a generic file
 * taxonomy. The point of a category here is to answer "where is the signed contract" without
 * reading ten filenames.
 */
export type PropertyDocumentCategory =
  | 'CONTRACT' | 'ASSIGNMENT' | 'ADDENDUM' | 'TITLE' | 'INSPECTION' | 'DISCLOSURE'
  | 'PROOF_OF_FUNDS' | 'CLOSING_STATEMENT' | 'CORRESPONDENCE' | 'OTHER';

/**
 * A document attached to a property — the signed contract, the assignment agreement, a title
 * commitment, an inspection report.
 *
 * Deliberately NOT a `Resource`. The Resource Library is the operator's shelf: templates,
 * guides and blank contracts consulted *while* working. This is evidence *on a deal* — a
 * specific signed agreement for a specific address, which belongs to the property's record the
 * way a photograph of its roof does. Mixing them would fill a reference shelf with a thousand
 * deal files and give a signed contract the lifecycle of a bookmark.
 *
 * Modelled on `PropertyPhoto` for exactly that reason: property-scoped evidence, carrying
 * provenance, with the file body in its own store so listing the documents never deserialises
 * a stack of PDFs.
 *
 * The blob is stored LOCALLY in IndexedDB. It is mirrored to the owner's own private cloud
 * storage when sync is on, the same way photos and resource files are, and is never sent
 * anywhere else.
 */
export interface PropertyDocument extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  /**
   * The transaction this belongs to, when it is contract paperwork. '' when the document is
   * about the property generally. Set automatically when a document is added from the
   * Contract & Closing panel.
   */
  transactionId: UUID | '';
  /** What the operator calls it. Defaults to the file name, and is editable. */
  title: string;
  category: PropertyDocumentCategory;
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** `notes` is inherited from `Provenance` and carries the operator's note on the document. */
  archived: boolean;
}

/**
 * The stored body of a property document. Its own store so the document list stays fast —
 * the same split `Resource` / `ResourceFile` uses. `id` equals the owning document's id.
 */
export interface PropertyDocumentFile {
  id: UUID;
  blob: Blob;
}

export interface ValuationInput extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  method: 'COMPS' | 'AGENT_OPINION' | 'SELLER_STATED' | 'AVM' | 'OPERATOR_ESTIMATE' | 'OTHER';
  arvLowCents: number | null;
  arvLikelyCents: number | null;
  arvHighCents: number | null;
  compIds: UUID[];
  confidence: 'LOW' | 'MEDIUM' | 'HIGH' | '';
}

export type RepairItemCondition = 'NOT_ASSESSED' | 'NEEDS_WORK' | 'GOOD_NO_WORK';

/**
 * Which of the two repair figures a deal's offer is built from — the live rate on the deal
 * workspace state, or the latest stored `RepairEstimate`. See `DealWorkspaceState.repairBasis`.
 */
export type RepairBasis = 'RATE' | 'ESTIMATE';

export interface RepairLineItem {
  id: string;
  category: string;
  description: string;
  /** Estimated cost. Ignored in totals when the condition is GOOD_NO_WORK. */
  amountCents: number;
  /** Actual cost once known. Optional — line items written before this field existed omit it. */
  actualCents?: number | null;
  condition?: RepairItemCondition;
  /** True for one of the twelve standard categories seeded on every property. */
  isStandard?: boolean;
}

export interface RepairEstimate extends AuditMeta, Provenance {
  id: UUID;
  propertyId: UUID;
  method: 'RATE_PER_SQFT' | 'ITEMIZED';
  sqftValue: number | null; // for rate method — snapshot of sqft used
  sqftSourceNote: string;
  ratePerSqftCents: number | null;
  lineItems: RepairLineItem[];
  contingencyPct: number | null;
  totalCents: number | null;
  estimatorName: string;
}

export interface ScenarioCell {
  multiplierBp: number;
  repairRateCentsPerSqft: number;
  estimatedRepairsCents: number;
  /**
   * The estimated assignment fee deducted in this cell. Optional: cells frozen before the
   * fee joined the canonical formula (2026-09-01) omit it and are read as 0, which is
   * exactly what they were computed with.
   */
  assignmentFeeCents?: number;
  /**
   * Closing and carrying costs deducted in this cell, in cents. Optional for the same
   * reason as the fee: cells frozen before these joined the canonical formula
   * (2026-09-03) omit them and are read as 0, which is what they were computed with.
   */
  closingCostCents?: number;
  carryingCostCents?: number;
  /**
   * The double-close stack deducted in this cell. Optional for the same reason as every term
   * before it: cells frozen before D-103 omit them and are read as 0, which is exactly what
   * they were computed with.
   */
  secondClosingCostCents?: number;
  transactionalFundingFeeCents?: number;
  formulaOfferCents: number;
  isCustom: boolean;
}

export interface CalcOptionConfig {
  mode: 'RANGE' | 'EXPLICIT';
  min: number;
  max: number;
  increment: number;
  explicitOptions: number[];
}

export interface CalculatorConfig {
  multiplier: CalcOptionConfig; // values in basis points
  repairRatePerSqft: CalcOptionConfig; // values in cents
  allowCustomValues: boolean;
  currency: 'USD';
}

export interface AnalysisRun extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  runNumber: number;
  selectedArvCents: number;
  arvProvenance: Provenance;
  arvValuationInputId: UUID | '';
  selectedSqft: number;
  sqftProvenance: Provenance;
  multiplierOptionsBp: number[];
  repairRateOptionsCents: number[];
  /** Fee applied to every cell of this run. Absent on runs frozen before the fee existed. */
  assignmentFeeCents?: number;
  cells: ScenarioCell[];
  selectedCell: { multiplierBp: number; repairRateCentsPerSqft: number } | null;
  recommendedOfferId: UUID | '';
  configurationVersion: number;
  warnings: string[];
  unresolvedInputs: string[];
  frozen: boolean; // true once saved; immutable afterwards
}

export interface RecommendedOffer extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  analysisRunId: UUID | '';
  selectedFormulaOfferCents: number | null;
  recommendedAmountCents: number;
  overrideReason: string;
  rationale: string;
  risks: string;
  reviewStatus: 'DRAFT' | 'REVIEWED';
  fullEconomicsNotes: string;
}

export type OfferChannel = 'VERBAL' | 'EMAIL' | 'LOI' | 'FORMAL_WRITTEN';

/**
 * How an offer is structured — what the buyer side actually does to acquire the property.
 *
 * Distinct from `DealWorkspaceState.exitStrategy`, and the distinction matters. That is a
 * *pricing assumption* on the live deal: it decides which cost stack the MAO carries, and only
 * ASSIGNMENT and DOUBLE_CLOSE are costed (D-103). This is a *recorded fact* about one offer,
 * append-only like everything else on an `OfferEvent`, and it can name structures the formula
 * does not price — a seller-financed purchase has terms this workspace does not model, and
 * saying so is better than implying it does.
 *
 * They are not merged for that reason: one is what we assumed when pricing, the other is what
 * we actually proposed. A deal can be priced as an assignment and offered subject-to.
 */
export type DealStructureKind =
  | 'ASSIGNMENT' | 'DOUBLE_CLOSE' | 'CASH_PURCHASE' | 'SELLER_FINANCE' | 'SUBJECT_TO'
  | 'NOVATION' | 'OTHER';

export interface DealStructure {
  kind: DealStructureKind;
  /**
   * The contact funding it, when someone else is — a transactional lender for a double close,
   * a private lender for a cash purchase. '' when it is our own money or unrecorded. Points at
   * a Contact holding the LENDER role on this property.
   */
  fundingSourceContactId: UUID | '';
  /**
   * The shape of the money in the operator's own words — "12% interest-only, 3-year balloon",
   * "existing loan stays in place at 4.1%". Free text on purpose: the workspace does not model
   * creative terms, and a structured field it cannot compute with would be a promise it cannot
   * keep. It is a note, and it says so.
   */
  terms: string;
}
/**
 * `PREEMPTIVE_REJECTION` is the one that is not an offer: the seller or their agent refused to
 * hear a number before one was presented — commonly on learning the caller is an investor.
 *
 * It is recorded because the work happened and the outcome is worth knowing, and it is counted
 * SEPARATELY from offers because it is not one (owner, 2026-09-09, D-104). Folding it into the
 * offer count would stop that number answering "how many prices did I put in front of people",
 * which is the question it exists to answer. Carries `amountCents: 0` — there was no number.
 */
export type OfferKind =
  | 'OFFER' | 'COUNTER' | 'ACCEPTANCE_VERBAL' | 'REJECTION' | 'WITHDRAWAL'
  | 'PREEMPTIVE_REJECTION';

export interface OfferTerms {
  earnestMoneyCents: number | null;
  dueDiligenceDays: number | null;
  closingDate: ISODate | '';
  closingTimeframeDays: number | null;
  /** Legacy free text, predating `OfferEvent.dealStructure`. Never inferred from it. */
  financingType: string;
  closingCompany: string;
  contingencies: string;
  additionalTerms: string;
}

export interface OfferEvent extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  direction: 'OUTBOUND' | 'INBOUND';
  channel: OfferChannel;
  kind: OfferKind;
  amountCents: number;
  terms: OfferTerms;
  analysisRunId: UUID | '';
  recommendedOfferId: UUID | '';
  contactId: UUID | '';
  statusOrResponse: string;
  /**
   * How this offer was structured. Absent on every offer recorded before D-107 — read as
   * unstated, never as ASSIGNMENT, because plenty of those offers were something else and
   * nobody was asked.
   */
  dealStructure?: DealStructure;
  occurredAt: ISODate;
  operatorId: string;
}

/**
 * The executed contract, from signature through funding.
 *
 * Until this existed a signed contract was ONE timeline event carrying a date and a line of
 * free text (`services/progressService.recordDealMilestone`). That is enough to score a
 * milestone and move a stage, and it is nothing at all for running the deal: no earnest money,
 * no inspection deadline, no title company, no record of what the assignment actually paid.
 * A missed due-diligence date costs real money, and nothing in the workspace could see one
 * coming.
 *
 * One per attempt on a property, and its own id rather than the property's: a contract that
 * falls apart and is replaced by a second one later is two transactions, not one record
 * overwritten. `propertyId` is the link; nothing here assumes it is unique.
 *
 * The milestone timeline events are UNCHANGED and still drive the progress score. This record
 * sits beside them. Nothing that counted before counts differently now.
 */
export type TransactionStatus =
  | 'UNDER_CONTRACT' | 'DUE_DILIGENCE' | 'CLEAR_TO_CLOSE' | 'CLOSED' | 'TERMINATED';

/**
 * The dated obligations a contract creates. Each one generates a follow-up task when set, and
 * reschedules it when moved — the key is what ties a deadline to the task it produced, so
 * changing a date never leaves two.
 */
export type TransactionDeadlineKey =
  | 'inspection' | 'dueDiligence' | 'financing' | 'scheduledClose';

export interface Transaction extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  status: TransactionStatus;

  // --- the contract itself ---
  /** Date-only, as the milestone records it. The day it was fully signed. */
  contractSignedAt: ISODate;
  purchasePriceCents: number | null;
  /** Document name, closing reference or confirmation — carried from the milestone. */
  documentReference: string;

  // --- earnest money ---
  emdAmountCents: number | null;
  /** Who is holding it — a title company, an attorney's escrow. Free text until Parties exist. */
  emdHeldBy: string;
  emdReceivedAt: ISODate | '';

  // --- the dates that cost money when missed ---
  inspectionDeadline: ISODate | '';
  dueDiligenceDeadline: ISODate | '';
  financingDeadline: ISODate | '';
  scheduledCloseAt: ISODate | '';

  // --- the closing team ---
  titleCompany: string;
  /** A contact holding the TITLE_CONTACT or ATTORNEY role on this property. '' when none. */
  closingContactId: UUID | '';

  // --- the exit ---
  /** The buyer taking the assignment, when one has been chosen. */
  assignedBuyerId: UUID | '';
  /** What the assignment is expected to pay. */
  assignmentFeeCents: number | null;
  /**
   * What it actually paid. The one number that says whether the business works, and the only
   * one here that is not a plan — it is filled in after funding, and stays null until then.
   */
  feeReceivedCents: number | null;
  actualCloseAt: ISODate | '';

  notes: string;

  /**
   * Deadline key → the id of the follow-up task it generated. Kept so moving a date
   * reschedules the existing task instead of leaving a stale one beside a new one.
   */
  deadlineTaskIds: Partial<Record<TransactionDeadlineKey, UUID>>;
}

export type Strategy =
  | 'WHOLESALE_ASSIGNMENT' | 'FIX_AND_FLIP' | 'TURNKEY' | 'CREATIVE_FINANCING'
  | 'RETAIL_BUYER' | 'PASS_DEAD' | 'UNCLASSIFIED';

export interface StrategyClassification extends AuditMeta {
  id: UUID;
  propertyId: UUID;
  strategy: Strategy;
  status: 'PRELIMINARY' | 'REVIEWED' | 'REJECTED';
  rationale: string;
  evidenceReferences: string;
  risksOpenQuestions: string;
  deadReasons: string[];
  /** Extra repair scope categories the operator added beyond the standard twelve. */
  customRepairCategories?: string[]; // required when PASS_DEAD
  classifiedBy: string;
  classifiedAt: ISODate;
}

// ---------- Follow-up / comms / timeline / import ----------

export type FollowUpType = 'CALL' | 'TEXT' | 'EMAIL' | 'RESEARCH' | 'WAIT_FOR_DOCS' | 'OTHER';

/**
 * What a follow-up is about.
 *
 * The queue was property-only, and a task on an agent relationship ("ask Sarah about the
 * 33461 fixer") has no address to hang off. Rather than inventing a placeholder property,
 * a task names the entity it belongs to. `SELLER` and `BUYER` are declared here so the
 * queue's vocabulary is settled before those modules need it; only `PROPERTY` and
 * `REALTOR` are produced today.
 */
export type FollowUpEntityType = 'PROPERTY' | 'SELLER' | 'BUYER' | 'REALTOR';

export interface FollowUpTask extends AuditMeta {
  id: UUID;
  /**
   * '' on a task that is not about a property. Every task written before entity types
   * existed has a real property id, which is why `entityType` defaults to PROPERTY.
   */
  propertyId: UUID;
  /** Absent on pre-existing records; read as 'PROPERTY'. */
  entityType?: FollowUpEntityType;
  /** Set when `entityType` is REALTOR. '' otherwise. */
  realtorId?: UUID | '';
  /** Set when `entityType` is BUYER. '' otherwise. */
  buyerId?: UUID | '';
  contactId: UUID | '';
  sourceDraftId?: UUID;
  type: FollowUpType;
  reason: string;
  sequenceNumber: number;
  dueAt: ISODate;
  assignedOperatorId: string;
  preferredChannel: string;
  status: 'OPEN' | 'COMPLETED' | 'CANCELLED';
  completedAt: ISODate | '';
  outcomeNote: string;
  nextTaskId: UUID | '';
  terminalReason: string;
}

export type EmailTemplateType =
  | 'OFFER_SUMMARY' | 'LOI_COVER' | 'REQUEST_INFO' | 'REQUEST_WALKTHROUGH'
  | 'REQUEST_COUNTER' | 'GENERAL_FOLLOW_UP' | 'CONTRACT_COVER' | 'GENERAL_EMAIL'
  | 'COLD_SELLER_OUTREACH';

export interface EmailTemplate extends AuditMeta {
  id: UUID;
  type: EmailTemplateType;
  name: string;
  currentPublishedVersionId: UUID | '';
}

export interface EmailTemplateVersion extends AuditMeta {
  id: UUID;
  templateId: UUID;
  version: number;
  status: ScriptStatus;
  subject: string;
  body: string;
  approvalNote: string;
}

export type DraftStatus = 'DRAFT_PREPARED' | 'OPENED_IN_EMAIL_CLIENT' | 'SENT_EXTERNALLY_CONFIRMED';

export interface CommunicationDraft extends AuditMeta {
  purpose?: EmailTemplateType;
  id: UUID;
  propertyId: UUID;
  contactId: UUID;
  recipientEmail: string;
  templateId: UUID | '';
  templateVersionId: UUID | '';
  offerEventId: UUID | '';
  renderedSubject: string;
  renderedBody: string;
  unresolvedVariables: string[];
  reviewed: boolean;
  reviewedAt: ISODate | '';
  status: DraftStatus;
  openedAt: ISODate | '';
  sentConfirmedAt: ISODate | '';
  sentConfirmedNote: string;
  handoffMethod: 'MAILTO' | 'GMAIL' | 'COPY' | '';
  operatorId: string;
}

export type TimelineEventType =
  | 'PROPERTY_CREATED' | 'PROPERTY_UPDATED' | 'PROPERTY_IMPORTED' | 'STAGE_CHANGED'
  | 'CONTACT_LINKED' | 'CALL_STARTED' | 'CALL_COMPLETED' | 'CALL_INCOMPLETE'
  | 'NOTE_ADDED' | 'ANALYSIS_RUN_SAVED' | 'RECOMMENDATION_SAVED' | 'OFFER_EVENT'
  | 'STRATEGY_CLASSIFIED' | 'FOLLOW_UP_SCHEDULED' | 'FOLLOW_UP_COMPLETED'
  | 'FOLLOW_UP_CANCELLED' | 'EMAIL_DRAFT_PREPARED' | 'EMAIL_OPENED_IN_CLIENT'
  | 'EMAIL_SENT_CONFIRMED' | 'MARKED_DEAD' | 'REACTIVATED' | 'DO_NOT_CONTACT_SET'
  | 'FIELD_VALUE_UPDATED' | 'CORRECTION' | 'BACKUP_RESTORED' | 'OTHER';

export interface TimelineEvent {
  id: UUID;
  propertyId: UUID;
  eventType: TimelineEventType;
  occurredAt: ISODate;
  operatorId: string;
  summary: string;
  linkedEntityType: string;
  linkedEntityId: UUID | '';
  metadata: Record<string, unknown>;
}

export interface DuplicateDecision {
  rowIndex: number;
  normalizedAddressKey: string;
  existingPropertyId: UUID | '';
  decision: 'SKIP' | 'MERGE_BLANK_FIELDS' | 'IMPORT_SEPARATE';
  reason: string;
}

export interface ImportBatch extends AuditMeta {
  id: UUID;
  originalFilename: string;
  sheetName: string;
  mapping: Record<string, string>; // source column -> field key
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  mergedCount: number;
  errorCount: number;
  validationErrors: { rowIndex: number; message: string }[];
  duplicateDecisions: DuplicateDecision[];
  importedPropertyIds: UUID[];
  operatorId: string;
}

/**
 * Live working state of the call-command workspace for one property.
 *
 * These are the operator's *current* assumptions while the phone is in their hand: the ARV
 * they are working from, where the two sliders sit, the assignment fee, and which components
 * they believe need work. Deliberately separate from AnalysisRun, which is a frozen,
 * immutable snapshot taken when the operator decides to record one. `id` is the property id,
 * so there is exactly one live state per property.
 */
export interface DealWorkspaceState extends AuditMeta {
  id: UUID; // === propertyId
  propertyId: UUID;
  /** Operator's working ARV. Null falls back to the latest frozen run, then the latest opinion. */
  arvOverrideCents: number | null;
  multiplierBp: number;
  repairRateCentsPerSqft: number;
  /**
   * True once the operator moves the repair slider away from the Upgrade Needs
   * recommendation. Their number then survives further upgrade edits until they press
   * "Use recommended".
   */
  repairRateOverridden: boolean;
  /**
   * Which repair figure this deal's offer is built from.
   *
   * Two representations have always coexisted: the live rate on this record (rate × sqft,
   * recommended from Upgrade Needs) and the `RepairEstimate` records the Repairs tab writes,
   * which may be itemised. Only the rate ever reached the MAO, while the property list showed
   * the stored estimate — so one property could carry two repair numbers with nothing saying
   * which one the offer used.
   *
   * `RATE` is the default and is exactly what every deal did before this field existed, so an
   * absent value changes no offer. `ESTIMATE` uses the latest stored `RepairEstimate` total,
   * and is only ever set by the operator choosing it on the Repair Estimate card. Neither
   * basis edits the other: switching does not overwrite the itemised scope, and editing the
   * scope does not move the slider.
   */
  repairBasis?: RepairBasis;
  /**
   * Which exit this deal is priced for (D-103, owner-approved).
   *
   * Absent reads as `WHOLESALE_ASSIGNMENT`, which is what every deal did before this existed,
   * so no stored deal changes price. Only `DOUBLE_CLOSE` applies the second closing and the
   * transactional funding fee — the two costs a double close pays and an assignment does not.
   */
  exitStrategy?: ExitStrategy;
  /**
   * The double-close rates for THIS deal, resolved from the configured defaults when the state
   * is created and adjustable per deal like the others. Only ever deducted on a DOUBLE_CLOSE
   * exit; absent reads as the shipped default, never as zero.
   */
  secondClosingCostBp?: number;
  transactionalFundingFeeCents?: number;
  assignmentFeeCents: number;
  /**
   * Closing and carrying cost rates for this deal, in basis points of ARV. Optional: a state
   * written before D-040 has neither, and is read as the defaults rather than as 0% — nobody
   * decided this deal had no closing costs.
   */
  closingCostBp?: number;
  carryingCostBp?: number;
  /**
   * Whether the operator set these three themselves, rather than inheriting whatever the
   * configured default happened to be (D-075). Same idea as `repairRateOverridden` above.
   *
   * `true` means a person chose this number and it is never substituted. `false` means it is
   * still following the configured default and moves when that moves. `undefined` means the
   * record predates the flags, and only there does the reader fall back to guessing from the
   * value itself. Every state written from D-075 onward carries all three, so the guess
   * applies to a closed, shrinking set of old records and never to anything typed since.
   */
  assignmentFeeOverridden?: boolean;
  closingCostOverridden?: boolean;
  carryingCostOverridden?: boolean;
  /** Upgrade Needs category id → true when work is believed to be needed. */
  upgradeNeeds: Record<string, boolean>;
  /** Category id → where the belief came from, e.g. "Seller reported (call)". */
  upgradeNeedSources: Record<string, string>;
  /** Version of the weighting methodology that produced the current recommendation. */
  weightModelVersion: number;
}

export interface Operator {
  id: string;
  name: string;
  phone: string;
  email: string;
}

export interface SavedView extends AuditMeta {
  id: UUID;
  name: string;
  filters: Record<string, string>;
}

export interface ProgressGoal {
  metric: 'leads' | 'calls' | 'quality' | 'offers' | 'contracts' | 'closings';
  period: 'day' | 'week' | 'month';
  target: number;
}

export interface AppConfiguration {
  progress?: { view: 'goals' | 'points'; goal?: ProgressGoal };
  /** Calls workspace settings and the live calling sitting (D-127). Absent reads as defaults. */
  calling?: CallingConfig;

  id: 'config';
  schemaVersion: number;
  configurationVersion: number;
  calculator: CalculatorConfig;
  /**
   * Starting multiplier / repair rate / assignment fee for a newly opened deal workspace,
   * globally and optionally per market. Absent on configs written before the call workspace
   * existed; `resolveDealDefaults` falls back to the shipped globals.
   */
  dealDefaults?: DealDefaultsConfig;
  operators: Operator[];
  currentOperatorId: string;
  markets: string[];
  campaigns: string[];
  deadReasons: string[];
  /** Extra repair scope categories the operator added beyond the standard twelve. */
  customRepairCategories?: string[];
  timezone: string;
  legalNotice: string;
  /** Saved import column mappings keyed by a signature of the sorted source headers. */
  savedImportMappings?: Record<string, Record<string, string>>;
  /**
   * Saved per-file lead-source settings (channel, source, campaign) keyed by the same header
   * signature, so re-running a monthly list does not mean re-typing its provenance. Every
   * value is a string, matching the mapping map's shape.
   */
  savedImportDefaults?: Record<string, Record<string, string>>;
  /** Human-readable local dataset identity shown in the persistent workspace switcher. */
  workspaceName?: string;
  /**
   * Ids of bundled buyer packs (private-data/buyer-packs) already merged into this workspace. A
   * pack is applied once; after that a bundled buyer the operator deletes stays deleted.
   */
  appliedBuyerPacks?: string[];
  lastBackupAt: ISODate | '';
  updatedAt: ISODate;
}

// ---------------------------------------------------------------------------
// Resource Library — the operator's reference shelf
// ---------------------------------------------------------------------------
//
// Scripts, contracts, offer sheets, guides, checklists, title-company info, saved research,
// and the web tools a wholesaler reaches for during a session (doubleclose.com, calculators).
// A resource is either a LINK (an outbound URL, opened in a new tab) or a FILE (a document
// stored LOCALLY as a Blob in this browser — it never leaves the device and is never
// deployed). Metadata lives in the light `resources` store so the library list stays fast;
// the file body lives in `resourceFiles`, keyed by the same id, and is read only on open.

export type ResourceCategory =
  | 'SCRIPT' | 'CONTRACT' | 'OFFER_SHEET' | 'GUIDE' | 'CHECKLIST' | 'TEMPLATE'
  | 'TITLE_COMPANY' | 'TOOL_WEBSITE' | 'TRAINING' | 'RESEARCH' | 'OTHER';

export type ResourceKind = 'LINK' | 'FILE';

export interface Resource extends AuditMeta {
  id: UUID;
  title: string;
  category: ResourceCategory;
  kind: ResourceKind;
  /** Set when `kind` is LINK. '' otherwise. Only ever an http(s) URL is rendered clickable. */
  url: string;
  /**
   * Set when `kind` is FILE. A FILE resource may exist with `hasFile: false` as a catalogued
   * placeholder — the operator knows the document exists and where it belongs, but has not
   * yet imported the local copy. `fileName` is the expected/imported name either way.
   */
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** A FILE resource whose body is stored in `resourceFiles`. False for a placeholder. */
  hasFile: boolean;
  description: string;
  tags: string[];
  /** Free-text origin, e.g. "Jerry's Resources", "REIA meeting", "self". */
  source: string;
  favorite: boolean;
  archived: boolean;
}

/**
 * The stored body of a FILE resource. Kept in its own store so listing the library never
 * deserialises megabytes of PDF. `id` equals the owning `Resource.id` (1:1).
 */
export interface ResourceFile {
  id: UUID;
  blob: Blob;
}

// ---------------------------------------------------------------------------
// Day tasks — the operator's own to-do list on the dashboard
// ---------------------------------------------------------------------------
//
// A `DayTask` is a standalone personal task the operator adds to Today's Priorities and
// orders by hand. Unlike a `FollowUpTask` it belongs to no property, buyer or realtor — it is
// a quick to-do ("email the title company", "pull three comps for the 33461 list"). Property
// follow-ups still flow into the same card automatically; these are the manual additions.

export interface DayTask extends AuditMeta {
  id: UUID;
  operatorId: string;
  title: string;
  /** Ascending manual order within the operator's list; drag-and-drop rewrites it. */
  sortOrder: number;
  done: boolean;
  completedAt: ISODate | '';
}

// ---------------------------------------------------------------------------
// Realtors — the agent relationship graph
// ---------------------------------------------------------------------------
//
// A Realtor is not a Contact with a job title. A Contact is a person attached to one
// property's transaction; a Realtor is a long-lived relationship that outlives any single
// deal — it sources opportunities, supplies comps and market reads, and introduces buyers.
// It therefore gets its own canonical record, and properties REFERENCE it rather than
// copying a name and a phone number onto themselves.
//
// Everything here follows the workspace conventions: money in integer cents, timestamps
// ISO-8601, and `UNKNOWN` as a first-class answer that is never rendered as "No".

/** Where the relationship stands. `PREFERRED` is a manual judgement, never auto-awarded. */
export type RealtorStatus = 'NEW' | 'ACTIVE' | 'PREFERRED' | 'INACTIVE' | 'DO_NOT_CONTACT';

/** What the agent does. An agent may hold more than one — a broker who also lists. */
export type AgentType =
  | 'LISTING_AGENT' | 'BUYER_AGENT' | 'INVESTOR_AGENT' | 'COMMERCIAL_AGENT'
  | 'LAND_AGENT' | 'BROKER' | 'TEAM_LEAD' | 'OTHER';

/** The niches an agent actually works. Multiple per realtor. */
export type RealtorSpecialty =
  | 'LISTING' | 'BUYER' | 'INVESTOR' | 'COMMERCIAL' | 'RESIDENTIAL' | 'LAND'
  | 'MULTIFAMILY' | 'PROBATE' | 'LUXURY' | 'REO_FORECLOSURE' | 'OTHER';

/**
 * Yes / No / Unknown.
 *
 * `UNKNOWN` is the default and is displayed as "Unknown", never silently as "No". Most of
 * what we believe about an agent starts as unestablished, and a working preference we have
 * not asked about must not read as one we have.
 */
export type TriState = 'YES' | 'NO' | 'UNKNOWN';

export type ContactMethod = 'CALL' | 'TEXT' | 'EMAIL' | 'OTHER';

/**
 * A coarse read on how workable an agent is for investor business. Deliberately a band and
 * not a number: a numeric score implies a calibrated model, and there is none yet. When the
 * operator has not judged it, it is derived from the recorded working preferences and
 * labelled as derived — see `domain/realtor.deriveInvestorFriendlyScore`.
 */
export type InvestorFriendlyScore = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

/** How the deal type reaches us through this agent. */
export type RealtorDealType =
  | 'ON_MARKET' | 'OFF_MARKET_REFERRAL' | 'POCKET_LISTING' | 'AUCTION_REO'
  | 'WHOLESALE_ASSIGNMENT' | 'OTHER';

/**
 * What we believe about how this agent works with investors. Every field is tri-state so
 * "we have not asked" stays distinguishable from "we asked and the answer was no".
 */
export interface RealtorPreferences {
  investorFriendly: TriState;
  cashBuyersOkay: TriState;
  assignmentsFamiliar: TriState;
  fixerUppersOkay: TriState;
  mlsOnly: TriState;
  prefersFastClosings: TriState;
  openToAsIsDeals: TriState;
  // --- architected now, surfaced later (spec: "additional future fields") ---
  doubleCloseFamiliar: TriState;
  wholesaleFriendlyTitleCompany: TriState;
  comfortableWithLowOffers: TriState;
  canProvideComps: TriState;
  canSendPocketListings: TriState;
  worksWithLandlords: TriState;
  worksWithFlippers: TriState;
  hasInvestorBuyers: TriState;
  openToJvOrReferral: TriState;
}

/**
 * A brokerage, kept separate from the agents inside it.
 *
 * Not every realtor has one on file, and several realtors can share one — so the office
 * phone, website and address live here rather than being copied onto each agent. A Realtor
 * carries `brokerageName` as well as `brokerageId` so a record captured from a business card
 * ("Mitchell Realty Group") is usable before anyone has created the Brokerage row.
 */
export interface Brokerage extends AuditMeta {
  id: UUID;
  name: string;
  officePhone: string;
  officeEmail: string;
  website: string;
  address: string;
  markets: string[];
  notes: string;
}

export interface Realtor extends AuditMeta {
  id: UUID;

  // Identity
  firstName: string;
  lastName: string;
  /** What the list and profile show. Falls back to "First Last" when empty. */
  displayName: string;
  /** Data URL or object URL for an avatar. '' when none — the UI draws initials instead. */
  avatarUrl: string;
  brokerageId: UUID | '';
  brokerageName: string;
  licenseNumber: string;

  // Contact
  phone: string;
  mobilePhone: string;
  officePhone: string;
  email: string;
  officeEmail: string;
  secondaryEmail: string;
  website: string;
  assistantName: string;
  assistantEmail: string;
  preferredContactMethod: ContactMethod[];
  bestTimeToCall: string;
  respondsBestBy: ContactMethod[];

  // Coverage
  agentTypes: AgentType[];
  specialties: RealtorSpecialty[];
  markets: string[];
  zipCodes: string[];
  propertyTypes: PropertyType[];
  dealTypes: RealtorDealType[];
  /** Working price band, integer cents. Null at either end means unbounded/unknown. */
  minPriceCents: number | null;
  maxPriceCents: number | null;
  /** Free-text colour on the coverage — never a substitute for the structured fields. */
  coverageNotes: string;

  // Relationship
  status: RealtorStatus;
  preferences: RealtorPreferences;
  /**
   * Operator's explicit judgement. `null` means "not judged" and the UI falls back to the
   * value derived from `preferences`, labelled as derived.
   */
  investorFriendlyScore: InvestorFriendlyScore | null;
  /**
   * Deals materially worked with this agent, as recorded by the operator. `null` means not
   * recorded — the profile then reports the number of linked properties instead, and says
   * that is what it is counting.
   */
  dealsTogether: number | null;
  /** Typical time to hear back, in minutes. Null = not measured; never guessed. */
  averageResponseMinutes: number | null;
  /** Newest activity timestamp, maintained by `services/realtorService`. */
  lastActivityAt: ISODate | '';

  // Follow-up projection — recomputed from open REALTOR follow-up tasks, never typed
  // directly. Kept on the record so the list can sort and filter without loading tasks.
  nextFollowUpAt: ISODate | '';
  followUpReason: string;
  followUpPriority: Priority | '';
  followUpOwner: string;

  // Provenance / housekeeping
  leadSource: string;
  tags: string[];
  notes: string;
  archived: boolean;
}

/**
 * How a Realtor relates to a Property. Many-to-many by construction.
 *
 * A realtor is connected to dozens of properties and a property can have several realtors
 * (the listing agent, the agent who referred it, the agent who supplied comps). Storing a
 * `realtorId` on the Property would collapse all of that into one slot and lose the reason
 * for the connection, which is the part that matters when deciding who to call.
 */
export type RealtorPropertyRelationshipType =
  | 'LISTING_AGENT' | 'SELLER_AGENT' | 'BUYER_AGENT' | 'REFERRAL_SOURCE' | 'PROPERTY_SOURCE'
  | 'COMP_SOURCE' | 'INTRODUCED_BUYER' | 'MARKET_CONTACT' | 'OTHER';

export interface RealtorPropertyRelationship extends AuditMeta {
  id: UUID;
  realtorId: UUID;
  propertyId: UUID;
  relationshipType: RealtorPropertyRelationshipType;
  /** The agent to call first about this property. At most one primary per property. */
  isPrimary: boolean;
  notes: string;
}

/**
 * A meaningful interaction with an agent.
 *
 * Append-only history, the same rule the property timeline follows: a correction is a new
 * event. Optionally tied to a property, because "spoke about 2205 Pine Rd" and "asked what
 * is moving in 33461" are both real and only one of them has an address.
 */
export type RealtorActivityType =
  | 'REALTOR_CREATED' | 'REALTOR_UPDATED' | 'NOTE_ADDED' | 'CALL_STARTED' | 'CALL_COMPLETED'
  | 'CALL_INCOMPLETE' | 'EMAIL_DRAFT_PREPARED' | 'EMAIL_OPENED_IN_CLIENT'
  | 'EMAIL_SENT_CONFIRMED' | 'COMP_REQUEST_SENT' | 'LEAD_SHARED' | 'OPPORTUNITY_RECEIVED'
  | 'OFFER_SUBMITTED_THROUGH_AGENT' | 'COMPS_PROVIDED' | 'BUYER_INTRODUCED'
  | 'PROPERTY_LINKED' | 'PROPERTY_UNLINKED' | 'FOLLOW_UP_SCHEDULED' | 'FOLLOW_UP_COMPLETED'
  | 'STATUS_CHANGED' | 'OTHER';

export interface RealtorActivity {
  id: UUID;
  realtorId: UUID;
  /** '' for a general relationship event with no property in play. */
  propertyId: UUID | '';
  activityType: RealtorActivityType;
  occurredAt: ISODate;
  operatorId: string;
  summary: string;
  details: string;
  linkedEntityType: string;
  linkedEntityId: UUID | '';
  metadata: Record<string, unknown>;
}

/**
 * A conversation with an agent.
 *
 * Shares the property call flow's shape and vocabulary — outcomes, a completion gate that
 * demands either a next action or a terminal reason, and read-only once completed — but not
 * its property binding: most agent calls are relationship calls with no single address, and
 * the ones that do have an address record it in `propertyId`.
 */
export interface RealtorCallSession extends AuditMeta {
  qualityConversation?: boolean;
  id: UUID;
  realtorId: UUID;
  /** '' for a general relationship call. */
  propertyId: UUID | '';
  direction: 'OUTBOUND' | 'INBOUND';
  status: 'IN_PROGRESS' | 'INCOMPLETE' | 'COMPLETED';
  startedAt: ISODate;
  endedAt: ISODate | '';
  outcomes: CallOutcome[];
  notes: string;
  summary: string;
  /** Free-text next action agreed on the call; the dated task lives in followUpTasks. */
  nextAction: string;
  nextActionTaskId: UUID | '';
  terminalReason: string;
  createdBy: string;
}

// ---------------------------------------------------------------------------
// Buyers — the demand side of the marketplace
// ---------------------------------------------------------------------------
//
// Properties answer "what do we have". Buyers answer "who wants it". A Buyer is therefore
// not a Contact with a label: it is a standing statement of DEMAND — where they buy, what
// they buy, at what price, with what money, and how reliably they have performed.
//
// Three rules shape everything below, and they are the same three the Realtor graph follows:
//
//   1. **Structured, not prose.** The buy box is fields, not a paragraph. A paragraph cannot
//      be matched against a property, filtered, or migrated to a real backend without a
//      text-mining pass that will get it wrong.
//   2. **Many-to-many with Property.** `BuyerPropertyRelationship` carries the status, so one
//      buyer can be INTERESTED in a house another has PASSED on. A `property.buyerId` would
//      collapse that into one slot and destroy the disposition history.
//   3. **UNKNOWN is a real answer.** "We have not asked whether they take HOA properties" and
//      "they avoid HOA properties" are different facts and stay different.

/** Where the relationship stands. `PREFERRED` is a manual judgement, never auto-awarded. */
export type BuyerStatus = 'NEW' | 'ACTIVE' | 'PREFERRED' | 'INACTIVE' | 'DO_NOT_CONTACT';

/** What kind of buyer this is. A buyer may hold several — a flipper who also holds rentals. */
export type BuyerType =
  | 'CASH_BUYER' | 'FLIPPER' | 'LANDLORD' | 'WHOLETAILER' | 'DEVELOPER' | 'BUILDER'
  | 'LAND_BUYER' | 'INSTITUTIONAL' | 'FUND' | 'WHOLESALER' | 'OTHER';

/** What they do with the property after they buy it. Multiple per buyer. */
export type BuyerStrategy =
  | 'FLIP' | 'BUY_AND_HOLD' | 'BRRRR' | 'WHOLETAIL' | 'SHORT_TERM_RENTAL' | 'MID_TERM_RENTAL'
  | 'LONG_TERM_RENTAL' | 'DEVELOPMENT' | 'NEW_CONSTRUCTION' | 'LAND_HOLD' | 'COMMERCIAL'
  | 'OTHER';

/**
 * How much work they will take on, as an ordered band. Ordered on purpose: a buy box is a
 * RANGE ("light to heavy"), and matching a property's repair level against it is a
 * comparison, not an equality test. `domain/buyer.REHAB_RANK` holds the order.
 */
export type RehabTolerance = 'TURNKEY' | 'LIGHT' | 'MODERATE' | 'HEAVY' | 'FULL_GUT';

/**
 * A coarse read on how much this buyer can actually absorb right now. Deliberately a band,
 * not a number: a number implies a calibrated model of their balance sheet and there is
 * none. Derived from the recorded evidence when the operator has not judged it — see
 * `domain/buyer.deriveBuyingCapacity`.
 */
export type BuyingCapacity = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

/** How the purchase is funded. Several may apply. */
export type PurchaseMethod =
  | 'CASH' | 'HARD_MONEY' | 'PRIVATE_MONEY' | 'CONVENTIONAL_DSCR' | 'OTHER';

/**
 * Proof of funds is a document workflow, not a boolean.
 *
 * "The buyer says they have cash" and "we have seen and verified a statement" are different
 * claims, and only one of them should let a deal be awarded. The statuses keep them apart.
 */
export type ProofOfFundsStatus =
  | 'NOT_REQUESTED' | 'REQUESTED' | 'RECEIVED' | 'VERIFIED' | 'EXPIRED' | 'REJECTED';

/**
 * The answer set for buying criteria. Wider than `TriState` because "Avoid" is a real and
 * common answer that is neither yes nor no — a buyer who will look at an HOA property under
 * protest is not the same as one who refuses outright.
 */
export type CriteriaAnswer = 'YES' | 'NO' | 'AVOID' | 'UNKNOWN';

/**
 * What a buyer will and will not take. Every field is a `CriteriaAnswer`, defaulting to
 * UNKNOWN. The catalogue (labels, which appear on the profile card, which way each answer
 * points) lives in `domain/buyer.CRITERIA_DEFS` — add a key here and a def there, and the
 * form, the profile card and the matching engine all pick it up.
 */
export interface BuyerCriteria {
  // --- shown on the profile card ---
  cashOnly: CriteriaAnswer;
  ownerOccupiedOkay: CriteriaAnswer;
  vacantOkay: CriteriaAnswer;
  hoa: CriteriaAnswer;
  prefersThreeTwoPlus: CriteriaAnswer;
  interestedInPriceDrops: CriteriaAnswer;
  wantsOffMarketFirstLook: CriteriaAnswer;
  // --- architected now, surfaced in the edit drawer ---
  tenantOccupiedOkay: CriteriaAnswer;
  financingAllowed: CriteriaAnswer;
  foundationIssuesOkay: CriteriaAnswer;
  moldOkay: CriteriaAnswer;
  roofReplacementOkay: CriteriaAnswer;
  hvacReplacementOkay: CriteriaAnswer;
  floodZoneOkay: CriteriaAnswer;
  poolOkay: CriteriaAnswer;
  septicOkay: CriteriaAnswer;
  wellOkay: CriteriaAnswer;
  landBuildableOnly: CriteriaAnswer;
  landUtilitiesRequired: CriteriaAnswer;
  landInfillOnly: CriteriaAnswer;
  landRuralOkay: CriteriaAnswer;
}

/**
 * How this buyer wants deals presented. Stored as a list rather than a wall of booleans
 * because it is read as a list ("send photos, comps and the repair estimate") and because a
 * future disposition engine will iterate it to decide what a package must contain.
 */
export type BuyerDealPreference =
  | 'OFF_MARKET_IMMEDIATELY' | 'ANALYZED_DEALS_ONLY' | 'REQUIRES_REPAIR_ESTIMATE'
  | 'REQUIRES_ARV_COMPS' | 'REQUIRES_PHOTOS' | 'REQUIRES_WALKTHROUGH_VIDEO'
  | 'REQUIRES_INSPECTION_BEFORE_COMMIT' | 'FEE_DISCLOSED_UP_FRONT' | 'PREFERS_TEXT_ALERTS'
  | 'PREFERS_EMAIL_PACKAGES' | 'PREFERS_BULK_LISTS';

/**
 * The buy box: exactly what this buyer purchases.
 *
 * Structured fields, never one text blob — this object is the left-hand side of every match,
 * so each bound has to be readable by a machine as well as by an operator. `null` at either
 * end of a range means unbounded/unknown and never participates in a match.
 */
export interface BuyBox {
  markets: string[];
  counties: string[];
  cities: string[];
  zipCodes: string[];
  propertyTypes: PropertyType[];
  minBeds: number | null;
  minBaths: number | null;
  minSqft: number | null;
  maxSqft: number | null;
  minPurchasePriceCents: number | null;
  maxPurchasePriceCents: number | null;
  minArvCents: number | null;
  maxArvCents: number | null;
  /** Ordered band; min is the lightest they will take, max the heaviest. */
  rehabToleranceMin: RehabTolerance | null;
  rehabToleranceMax: RehabTolerance | null;
  /** The smallest spread that makes a deal worth sending them, in cents. */
  minimumAssignmentSpreadCents: number | null;
  preferredCloseDaysMin: number | null;
  preferredCloseDaysMax: number | null;
  minYearBuilt: number | null;
  maxYearBuilt: number | null;
  /** Colour on the box — never a substitute for the structured bounds above. */
  notes: string;
}

/** How the money works. Modelled fully; only the headline reaches the profile card. */
export interface BuyerFundingProfile {
  purchaseMethods: PurchaseMethod[];
  fundingSource: string;
  lender: string;
  maxPurchaseCapacityCents: number | null;
  typicalEmdCents: number | null;
  typicalInspectionDays: number | null;
  typicalCloseDays: number | null;
}

/**
 * The proof-of-funds record on file.
 *
 * Kept as a structured value on the Buyer rather than its own store: there is exactly one
 * current PoF per buyer, and every change is already written to the append-only
 * `buyerActivities` history, which is where "what did it say in March" is answered.
 */
export interface ProofOfFunds {
  status: ProofOfFundsStatus;
  /** Where the document lives — a filename, a drive link, "in email 2026-08-14". */
  documentReference: string;
  verifiedAmountCents: number | null;
  verifiedAt: ISODate | '';
  expiresAt: ISODate | '';
  verifiedBy: string;
  notes: string;
}

/**
 * The company behind a buyer, kept separate from the buyer record itself.
 *
 * Same reasoning as `Brokerage`: several buyer records can share one entity (an acquisitions
 * arm and a rental arm), and the entity's own details should not be copied onto each. A
 * Buyer carries `organizationName` as well as `organizationId` so a record captured at a
 * REIA meeting is usable before anyone creates the organisation row.
 */
export interface BuyerOrganization extends AuditMeta {
  id: UUID;
  name: string;
  entityType: string;
  website: string;
  officePhone: string;
  officeEmail: string;
  address: string;
  markets: string[];
  notes: string;
}

/**
 * A person at a buyer. Multiple per buyer from day one — the acquisitions manager who takes
 * the deals and the principal who signs are rarely the same human, and a model that allows
 * only one forces the operator to choose which of them to lose.
 */
export interface BuyerContact extends AuditMeta {
  id: UUID;
  buyerId: UUID;
  firstName: string;
  lastName: string;
  /** "Acquisitions Manager", "Principal", "Assistant". Free text. */
  role: string;
  phone: string;
  mobilePhone: string;
  officePhone: string;
  email: string;
  secondaryEmail: string;
  isPrimary: boolean;
  preferredContactMethod: ContactMethod[];
  bestTimeToCall: string;
  notes: string;
  doNotContact: boolean;
}

export interface Buyer extends AuditMeta {
  id: UUID;

  // Identity
  /** The company or person as they appear everywhere. */
  displayName: string;
  organizationId: UUID | '';
  organizationName: string;
  /** Data URL or object URL for a logo. '' when none — the UI draws initials instead. */
  logoUrl: string;
  primaryContactId: UUID | '';
  website: string;

  // Classification
  buyerTypes: BuyerType[];
  strategies: BuyerStrategy[];
  status: BuyerStatus;

  // Demand
  buyBox: BuyBox;
  criteria: BuyerCriteria;
  dealPreferences: BuyerDealPreference[];

  // Money
  funding: BuyerFundingProfile;
  proofOfFunds: ProofOfFunds;
  /**
   * Operator's explicit judgement of buying capacity. `null` means "not judged" and the UI
   * falls back to the value derived from the recorded evidence, labelled as derived.
   */
  buyingCapacity: BuyingCapacity | null;

  // Communication
  preferredContactMethod: ContactMethod[];
  bestTimeToCall: string;
  assistantName: string;
  assistantEmail: string;
  /** Where deal packages go, when it differs from the primary contact's inbox. */
  acquisitionsEmail: string;
  /** Where contracts/assignments go. Architected; not on the initial card. */
  dispositionEmail: string;
  titleCompany: string;
  attorney: string;

  // Performance — recorded, never inferred from an activity count.
  /** Deals actually closed with this buyer, as recorded by the operator. Null = not recorded. */
  dealsClosed: number | null;
  /** Average assignment fee EARNED on deals sold to this buyer, in cents. Null = unknown. */
  averageAssignmentFeeCents: number | null;
  /** Newest activity timestamp, maintained by `services/buyerService`. */
  lastActivityAt: ISODate | '';

  // Follow-up projection — recomputed from open BUYER follow-up tasks, never typed directly.
  nextFollowUpAt: ISODate | '';
  followUpReason: string;
  followUpPriority: Priority | '';
  followUpOwner: string;

  // Researched intelligence — set by the enrichment pipeline, never typed by hand. Absent on
  // a buyer that was only ever entered manually; see `BuyerIntel`.
  intel?: BuyerIntel;

  // Provenance / housekeeping
  leadSource: string;
  tags: string[];
  notes: string;
  archived: boolean;
}

/**
 * Verification tier. A = deed-verified active end buyer; B = probable (business presence
 * plus some transaction evidence); C = claims only; JV = wholesaler / JV partner, never
 * counted as an end buyer.
 */
export type BuyerIntelTier = 'A' | 'B' | 'C' | 'JV';

export type BuyerActiveStatus =
  | 'VERY_ACTIVE' | 'ACTIVE' | 'POSSIBLY_ACTIVE' | 'HISTORICAL' | 'UNKNOWN';

export type InferenceConfidence = 'VERIFIED' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

/**
 * One inferred value with the evidence behind it. Kept beside — never instead of — the
 * operator's own `buyBox`: an inference is a suggestion the matcher may read, an operator's
 * bound is a fact. `null`/`[]` means nothing could be inferred.
 */
export interface InferredValue<T> {
  value: T;
  confidence: InferenceConfidence;
  evidenceCount: number;
  /** Where the inference came from — "6 recorded purchases", "SFR Analytics property mix". */
  basis: string;
  lastVerifiedAt: ISODate | '';
}

/** A price or size band, in the unit of the field that holds it. */
export type InferredBand = [number, number] | null;

/**
 * What the research pipeline learned about a buyer. Every number here is derived from
 * public records and third-party aggregators, and every field says how it was derived, so
 * a later re-enrichment can replace it safely and an operator can see what is evidence and
 * what is a guess.
 */
export interface BuyerIntel {
  tier: BuyerIntelTier;
  activeStatus: BuyerActiveStatus;
  /** 0–100 operational ranking. Not a probability. */
  activityScore: number;
  /** Deed-backed purchases in the operator's target ZIPs, from `buyerTransactions`. */
  verifiedPurchases: number;
  /** Purchases later resold within ~18 months — flip evidence. */
  flipsObserved: number;
  purchasesLast12Months: number;
  latestVerifiedPurchaseAt: ISODate | '';
  /** Third-party aggregate (e.g. SFR Analytics): recorded acquisitions since 2022. */
  aggregateAcquisitions: number | null;
  aggregateVolumeCents: number | null;
  aggregateAvgPriceCents: number | null;
  cashPurchasePct: number | null;
  /** Florida Division of Corporations record, when resolved. */
  sunbiz: { documentNumber: string; status: string; filedAt: string; principalAddress: string } | null;
  /** Names and roles from public filings — "BARBOZA, ANDRES (President)". */
  principals: string[];
  /** Other entities the same people buy through. */
  relatedEntities: string[];
  buyBoxInference: {
    counties: InferredValue<string[]>;
    cities: InferredValue<string[]>;
    zipsPrimary: InferredValue<string[]>;
    zipsSecondary: InferredValue<string[]>;
    propertyTypes: InferredValue<string[]>;
    purchaseBandCents: InferredValue<InferredBand>;
    purchaseMinCents: InferredValue<number | null>;
    purchaseMaxCents: InferredValue<number | null>;
    arvBandCents: InferredValue<InferredBand>;
    sqftBand: InferredValue<InferredBand>;
    rehab: InferredValue<string>;
    strategy: InferredValue<string>;
    funding: InferredValue<string>;
  };
  sources: { url: string; label: string; accessedAt: ISODate }[];
  /** Automated research notes — kept apart from the operator's `notes`. */
  researchNotes: string;
  enrichedAt: ISODate;
  enrichmentRun: string;
}

/**
 * A recorded purchase by a buyer, from public deed/assessor records. Distinct from
 * `BuyerPropertyRelationship` rows at CLOSED, which are deals closed WITH US; these are the
 * deals they closed with anyone, and are the evidence the tier and buy-box inference rest on.
 */
export interface BuyerTransaction {
  id: UUID;
  buyerId: UUID;
  /** The grantee name exactly as recorded — may be a related entity, not the display name. */
  granteeName: string;
  address: string;
  city: string;
  zip: string;
  county: string;
  parcelId: string;
  propertyType: PropertyType | 'OTHER';
  purchaseDate: ISODate | '';
  purchasePriceCents: number | null;
  financing: 'CASH' | 'FINANCED' | 'UNKNOWN';
  deedType: string;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  lotSqft: number | null;
  yearBuilt: number | null;
  /** The sale before this purchase, when the record shows one — "2025-11-19|$170,000|Warranty Deed". */
  priorSale: string;
  resaleDate: ISODate | '';
  resalePriceCents: number | null;
  holdDays: number | null;
  strategyInferred: string;
  sourceUrls: string[];
  confidence: InferenceConfidence;
  /** How the row was derived — "BCPA parcel record: current owner + last sale". */
  basis: string;
  recordedAt: ISODate;
}

/**
 * Where a property stands WITH ONE BUYER.
 *
 * This status belongs to the pair, never to the property: on the same house, Sunrise Equity
 * can be INTERESTED while Atlas has PASSED. Putting it on the Property would force one of
 * those two facts to overwrite the other, and the whole disposition history with it.
 */
export type BuyerDealStatus =
  | 'NOT_SENT' | 'SENT' | 'VIEWED' | 'INTERESTED' | 'WALKTHROUGH_REQUESTED' | 'OFFER_RECEIVED'
  | 'COMMITTED' | 'PASSED' | 'NO_RESPONSE' | 'BUYER_SELECTED' | 'CLOSED';

/**
 * Why a buyer passed. Captured as an enum because it is evidence: enough PASSED-on-price
 * rows against one buy box is a reason to ask the buyer whether their box has moved. The
 * platform never edits a buy box off the back of it — that stays an operator decision.
 */
export type PassedReason =
  | 'PRICE_TOO_HIGH' | 'REPAIRS_TOO_HEAVY' | 'AREA' | 'HOA' | 'TOO_SMALL' | 'TOO_LARGE'
  | 'ARV_UNSUPPORTED' | 'LOW_RENTAL_RETURN' | 'FOUNDATION' | 'ROOF' | 'MOLD' | 'FLOOD_ZONE'
  | 'NO_INTEREST_AT_PRICE' | 'OWNS_TOO_MUCH_NEARBY' | 'FINANCING' | 'CLOSING_TIMELINE'
  | 'OTHER';

export interface BuyerPropertyRelationship extends AuditMeta {
  id: UUID;
  buyerId: UUID;
  propertyId: UUID;
  /** 0–100 at the time it was recorded. Null when the pair was linked by hand. */
  matchScore: number | null;
  matchReasons: string[];
  /** Whether the engine proposed this pair or an operator created it. */
  matchBasis: 'AUTOMATIC' | 'MANUAL';
  status: BuyerDealStatus;
  /** How the package went out — 'EMAIL', 'TEXT', 'CALL', 'IN_PERSON', 'OTHER'. */
  channel: string;
  sentAt: ISODate | '';
  viewedAt: ISODate | '';
  respondedAt: ISODate | '';
  offerAmountCents: number | null;
  buyerNotes: string;
  walkthroughAt: ISODate | '';
  committedAt: ISODate | '';
  emdAmountCents: number | null;
  emdReceivedAt: ISODate | '';
  passedReason: PassedReason | '';
  passedNote: string;
  // --- closed-deal facts, which turn this row into purchase history ---
  closedAt: ISODate | '';
  purchasePriceCents: number | null;
  assignmentFeeCents: number | null;
}

/** A meaningful interaction with a buyer. Append-only; a correction is a new event. */
export type BuyerActivityType =
  | 'BUYER_CREATED' | 'BUYER_UPDATED' | 'NOTE_ADDED' | 'CALL_STARTED' | 'CALL_COMPLETED'
  | 'CALL_INCOMPLETE' | 'EMAIL_DRAFT_PREPARED' | 'EMAIL_OPENED_IN_CLIENT'
  | 'EMAIL_SENT_CONFIRMED' | 'DEAL_SENT' | 'DEAL_VIEWED' | 'BUYER_INTERESTED'
  | 'MORE_INFO_REQUESTED' | 'WALKTHROUGH_SCHEDULED' | 'OFFER_RECEIVED' | 'BUYER_COMMITTED'
  | 'EMD_RECEIVED' | 'BUYER_PASSED' | 'DEAL_CLOSED' | 'BUY_BOX_UPDATED'
  | 'PROOF_OF_FUNDS_UPDATED' | 'PROPERTY_LINKED' | 'PROPERTY_UNLINKED'
  | 'FOLLOW_UP_SCHEDULED' | 'FOLLOW_UP_COMPLETED' | 'STATUS_CHANGED' | 'OTHER';

export interface BuyerActivity {
  id: UUID;
  buyerId: UUID;
  /** '' for a general relationship event with no property in play. */
  propertyId: UUID | '';
  activityType: BuyerActivityType;
  occurredAt: ISODate;
  operatorId: string;
  summary: string;
  details: string;
  linkedEntityType: string;
  linkedEntityId: UUID | '';
  metadata: Record<string, unknown>;
}

/**
 * A conversation with a buyer.
 *
 * Same shape and same completion gate as the realtor call: a call that ends with neither a
 * dated next step nor a stated reason to stop is how a buyer relationship goes quiet. A
 * property is optional — plenty of buyer calls are buy-box conversations with no address.
 */
export interface BuyerCallSession extends AuditMeta {
  id: UUID;
  buyerId: UUID;
  /** '' for a general relationship call. */
  propertyId: UUID | '';
  contactId: UUID | '';
  direction: 'OUTBOUND' | 'INBOUND';
  status: 'IN_PROGRESS' | 'INCOMPLETE' | 'COMPLETED';
  startedAt: ISODate;
  endedAt: ISODate | '';
  outcomes: BuyerCallOutcome[];
  notes: string;
  summary: string;
  /** Free-text next action agreed on the call; the dated task lives in followUpTasks. */
  nextAction: string;
  nextActionTaskId: UUID | '';
  terminalReason: string;
  createdBy: string;
}

/** What a buyer call actually produced. */
export type BuyerCallOutcome =
  | 'BUY_BOX_UPDATED' | 'INTERESTED' | 'PASSED' | 'OFFER_MADE' | 'WALKTHROUGH_REQUESTED'
  | 'COMMITTED' | 'FOLLOW_UP' | 'NO_ANSWER' | 'VOICEMAIL_LEFT' | 'WRONG_CONTACT'
  | 'INACTIVE_BUYER' | 'OTHER';
