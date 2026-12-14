# HealthBridge AI — approved decisions (keep when simplifying)

Competition: Dubai Create AI Agents Championship. Deliverables: prototype URL, pitch deck, 6-minute video.
Key question to answer: why HealthBridge is an AI agent and not "ChatGPT on top of medical files".

## Agent behaviour that must stay visible
- Cycle: Persistent memory → Understand → Plan → New info → Retrieve → Connect → Findings → Reassess → Adapt → Explain / Human review.
- Five concepts, lit only by real server events: Plan, Observation memory, Provenance, Reassessment, Adaptation.
- The plan is shown in full before acting. Core items come from rules; the LLM may add contextual items, shown with an AI badge.
- Every activity line comes from a real execution event with its run time. Nothing is simulated.
- Execution time (run time) is kept separate from clinical (story) time.
- "What changed" is the centerpiece, with two tracks: how the finding changed, and how the agent's next action changed.

## Facts, findings, provenance
- Fact vs AI finding is always visually distinct.
- Provenance badges: Parent-provided, Document-derived, Clinician-recorded, AI-generated. Shown as a chain, e.g. "Document · AI-extracted · Parent-confirmed" (or "Parent-corrected").
- Accepting a finding does not create a fact. "Record as clinical fact" is a separate, explicit checkbox.
- Reviews: Accept / Dismiss / Review later / Need more information, each with reason, reviewer and server timestamp.
- Dismiss is available in Explore only. No artificial wrong-patient scenario.
- Parent answer is prefilled, sent with one click, editable.

## Story (synthetic case: Youssef, 7)
- Augmentin story: parent note (Jul 2022, "Augmentin") + hospital penicillin allergy (Sep 2022) + today's prescription → F1. The rash event is not used.
- F2: valproate dose increased 12 Nov; ALT 48 U/L above the range printed on its report (5–35); compare ONLY to the report's range.
  Drowsiness and reduced appetite kept separate. After ALT 17: liver concern "reduced, not excluded". Drowsiness: "timing link only, causation unconfirmed".
- 20 Dec recovery → "Resolved – causality unconfirmed" (never auto-reject). Optional, Explore only, not in the video.
- Warning criterion only for "lethargy with vomiting or mental status change", via the rules table; never automatic urgency.
- Prototype rules are labelled "not clinically validated". No clinical validation claimed.

## Documents (added Dec 2026)
- Real upload: photo or PDF → vision model on the server (key never in the browser) → parent confirm table (editable) → records with provenance → real agent cycle.
- Identity check from what is printed (name, age incl. months, sex). Mismatch → records stored but set aside, not used in reasoning, urgent clinician check.
- Unknown medicine → "allergy check incomplete" + task to confirm the active ingredient.
- Lab results compared only with the range and flags printed on the same report.
- Guided demo uses Ayman's handwritten prescription for Youssef (synthetic content, real handwriting) and the synthetic liver-test PDF. Typed fallback if reading fails.
- Real-world samples have patient names hidden.

## Platform
- Vercel only: browser storage (localStorage) + serverless functions; stateless server receives the log.
- Groq, provider-agnostic adapter. Free tier limit ~7,000 input tokens/min on the vision model: reader waits and retries once.
- Responsive for mobile; native app is future work.
- Permanent production link: https://healthbridge-agent.vercel.app (branch main). Work on v2; merge to main only after Ayman approves. Tag the submitted version and freeze main during judging.

## Next (from the old prototype, to add without losing the above)
1. Simpler parent-facing view (old prototype's clarity); the full agent view stays one click away.
2. Pre-visit doctor brief (print/PDF), emergency report, printable emergency card with a real QR.
3. Arabic / English with RTL.

## Competition framing (from the old prototype header, kept on every screen)
- Brand line "Personal Health & Medical Record Agent"; patient chip "Youssef, 7y — Epilepsy & medication allergy · ID HB-PED-2026-0148".
- Mission line: scattered medical information unified into one continuously updated picture, preparing family and doctor for every visit.
- Disclaimer: AI medical assistant for clinical decision support only, not a substitute for professional medical advice.
- FHIR R4 interoperability: real FHIR R4 Bundle export (Patient, AllergyIntolerance, Condition, MedicationStatement, Observation) with provenance; AI findings are not exported as clinical data. Designed for UAE exchanges (NABIDH accepts HL7 and FHIR R4); live connection is roadmap.
- Execution log (audit trail) of every agent cycle; Emergency card & QR; Reset demo; footer with demo / not-for-clinical-use and human-oversight line.

## Family view behaviour
- Parents stay in the Family view when they upload or write a note; the agent's plan and progress show live in "Latest from the agent". "How the agent thinks" is one click away.
- In the guided demo, the view switches to the agent view at the Connect step to show the link across time.
- Timeline: legend, labels when zoomed (1 year / 30 days), click any mark or cluster to see the items.

## Final development round (approved 12 Dec 2026, merged after live tests)
- Bounded AI planner: mandatory safety checks are fixed by code; the planner (gpt-oss-20b) chooses 0–5 evidence steps from a catalog of 8 tools, with a reason for each, may ask the parent one question or defer a step. Unknown tools, medicines outside the child's record and clinician notes containing medical claims are rejected by validation. Planner failure → visible fixed fallback; mandatory checks still run.
- UI labels every step: Required (code), AI-chosen (planner, with its reason), Triggered (missing or conflicting information).
- External evidence: official FDA drug labels via openFDA, linked to the same label on DailyMed; verbatim quotes with label date; "No relevant information was found in the sources searched" never means safe or unrelated.
- Safety: allergy-type symptoms after a recently started medicine are screened (R-RXN-01) and reassess F1; head injury criterion (R-WARN-02); seizure-like episodes in epilepsy (R-WARN-03); parent-given medicine in an allergy class (R-ALG-02).
- Medical inconsistency detection (R-CON-01): AI extracts claims; code compares with the record as it stood before, separates change over time from contradiction, decides the action, and never replaces a recorded fact. Disputed items are kept aside until a clinician accepts them.
- Safety-critical AI readings are double-checked by the rule parser; the more cautious reading is kept and the disagreement shown. A reading that closes a finding (recovery, past episode) needs explicit evidence.

## Hardening round for judging (13 Dec 2026, branch hardening)
Driven by the official Submission Guide (judges test the agent before reading claims; test access live until 6 May 2027; participants pay running costs) and Digital Academy lessons 5–9.
- Time budget: every AI call in a cycle shares a 42 s budget; a provider that hangs or times out is not retried. When the budget runs out the rule path finishes the run inside the 60 s server limit, the note is saved, every mandatory check runs, and the agent says plainly that the AI was unavailable. Measured: provider that never answers → run finished in 40.5 s with the head-injury warning raised.
- Document reader bounded to 54 s in total.
- Judge access code (env JUDGE_ACCESS_CODE): checked on the server for setup, cycle, extract and health diagnostics; refusals logged with route and reason, never the code tried. Without the variable the site stays open (development).
- Server input checks: request shape, record entries, time format, note length, document size; each refusal returns a plain message and a log line.
- Idempotency: recording a confirmed fact twice creates one fact; the interface sends one agent run at a time.
- Code guards on free text (notes and every field read from a document): instructions aimed at the system, claims of clinician approval, and out-of-scope requests (booking, treatment or dose advice, prescribing) get a plain answer; nothing in the record changes. Checked for false alarms on 11 normal notes.
- Provider test switches in /api/extract are off unless ALLOW_PROVIDER_TESTS is set.
- Decisions recorded with Ayman: category Societal; first payer the family (subscription); judged interface in English (Arabic on the roadmap); fixed judge access code given in the portal.

## Positioning and pitch commitments (13 Dec 2026)

- The space is not empty. Dubai Health app, Malaffi Health Portal, Al Hosn and consumer AI family-record apps already exist (vendor claims, untested by us).
- Our difference is the method: a source for every statement, conflicts kept side by side, a question to the parent when something is unclear, clinician approval before anything enters the record, resistance to hidden instructions, and a test record as evidence (22/22, failures found and fixed).
- The pitch gets its own "what we do differently" slide backed by the test record. We say openly that the field has competitors and compete on quality, evidence and UAE fit.
- We never claim "first" or "better than" a named product unless we have run the same six cases on it.
- Category: Societal. First payer: the family. Price: undecided.
- The demo condition stays epilepsy (asthma and allergy are also in the record). The Canvas says the engine suits other chronic conditions; no second case is built.
- An unidentified medicine name in a parent note is never given a name by the agent. The parent is asked, and the question lists the medicines already on the record as options only (13 Dec 2026).

## Parent question flow (13 Dec 2026)

- A symptom read by the AI is kept only if it quotes words that are really in the note (or the rule parser finds it). Otherwise it is dropped and the record says so.
- A short note with nothing the agent can read is kept as written and the parent is asked what it means. A medicine name the agent cannot identify opens a pop-up with three ways to answer: type the name in English letters, send a photo of the box or prescription, or upload a report.
- The parent's reply to such a question closes it and is read as a normal note, so the allergy check runs on the medicine it names.
- Brand-name suggestions come from a public Egyptian drug list (karem505/egyptian-drug-database, CC0, community-made, no warranty; its Arabic names are phonetic aliases). It was downloaded once and reduced to a static index in the repo (tools/build-brand-index.py); the app never calls it online. A suggestion is only asked as a question and is never used for a check or a finding until the parent confirms.

## Help pop-up and video rules (14 Dec 2026)
- The automatic opening of the "agent needs your help" pop-up was not reliable in live tests, so the manual orange button is the path shown in the demo. The question stays visible under Needs attention until the parent answers it through the pop-up.
- Demo video and deck: every step that needs attention gets a moving arrow and a number; the story is told in plain language for a non-technical parent, and each important point is written as text on screen, not left to narration.
