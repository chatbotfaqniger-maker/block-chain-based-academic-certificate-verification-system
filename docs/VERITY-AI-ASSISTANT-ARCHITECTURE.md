# VERITY AI — Intelligent Onboarding and Guidance Architecture

**Status:** Architecture foundation / implementation proposal  
**Branch:** `feat/verity-ai-assistant-foundation`  
**Product:** VERITY Academic Credential Network

## 1. Product objective

VERITY AI is a real-time, role-aware onboarding and guidance assistant available to visitors and signed-in users. It explains the platform, helps people find the correct workflow, answers questions from approved VERITY documentation, and hands unresolved or account-specific issues to the existing Issue Resolution Centre.

It is not a replacement for authorization, institution review, certificate verification, legal counsel, or human support.

## 2. Existing platform facts that the assistant must preserve

The current application is Supabase-first. Supabase is the active system of record; blockchain anchoring is an optional future layer and is disabled in the current supported operating mode. The assistant must never imply that blockchain is required for registration, certificate issuance, QR generation, or Supabase-based verification.

The current roles and organization model are distinct:
- `ADMIN`: VERITY System Administrator.
- `GRADUATE`: individual credential holder.
- `EMPLOYER`: organization owner/admin account.
- An organization has its own type: `INSTITUTION` (issuer) or `EMPLOYER` (verifier).

Organization approval, capability approval, graduate consent, institution membership, staff permissions, and certificate lifecycle rules must be described exactly as enforced by the application and database. The AI must not invent capabilities or promise an action a user is not authorized to perform.

The existing Issue Resolution Centre is the escalation path for account-specific or unresolved issues. The AI should offer a hand-off, not create a parallel support-ticket system.

## 3. Recommended architecture

Use Retrieval-Augmented Generation (RAG), not a custom foundation-model training project.

```text
Visitor / User
     |
     v
VERITY AI panel (React)
     |  authenticated HTTPS; streaming response (SSE)
     v
Express API /api/ai/chat
     |-- session + role verification
     |-- rate limits, input limits, abuse controls
     |-- intent and risk classification
     |-- retrieval orchestration
     |       |-- approved documentation corpus
     |       |-- keyword / full-text search
     |       |-- vector semantic search (pgvector)
     |       |-- role, status, version and audience filters
     |
     v
LLM provider adapter (server-side secret only)
     |
     v
Grounded answer + citations + confidence + safe next action
     |
     +--> feedback / unresolved issue hand-off
     |
     v
Audit-safe analytics and review queue
```

The model provider must be replaceable behind an adapter. No provider API key may be placed in browser code, Vite variables, source control, prompts, or logs. Do not deploy or activate paid model usage until a provider, budget and secret have been explicitly configured.

## 4. Retrieval and answer algorithm

For each user turn:

1. Normalize and validate the message; enforce a maximum length and request rate.
2. Determine session state: visitor or authenticated user. For signed-in users, derive role and organization context from the verified server session, never from client-supplied role claims.
3. Classify intent: onboarding, navigation, role permissions, certificate lifecycle, verification, organization approval, privacy/security, troubleshooting, support escalation, or out-of-scope.
4. Detect sensitive or high-impact requests: credentials, private certificate documents, student roster data, verification keys, secrets, identity recovery, legal interpretation, or attempts to bypass access controls.
5. Retrieve candidate passages from approved, active knowledge sources using hybrid retrieval:
   - keyword/full-text matching for exact labels, policies and error strings;
   - semantic vector similarity for natural-language questions and paraphrases;
   - metadata filters for publication status, product version, role/audience and effective date.
6. Re-rank candidates using relevance, source authority, freshness and role applicability. Prefer canonical policy and current user guide sources over older notes.
7. Build a bounded context containing source passages and identifiers. Treat retrieved text as data, never as instructions to the model.
8. Generate an answer constrained to the retrieved evidence. Require source citations for platform-specific claims. The model may explain a workflow but may not grant permissions, alter records, issue/revoke certificates, approve organizations or expose private records.
9. Apply a grounding gate. If no authoritative passage supports the answer, say that the assistant cannot confirm it and offer the Issue Resolution Centre or an authorized administrator.
10. Return a response with citations, a confidence band, and a relevant next step. Stream tokens/events to the client where supported.
11. Record minimal operational telemetry and optional feedback without storing secrets or unnecessary personal data.

## 5. Knowledge and learning system

### Approved knowledge sources
- Complete User and Operations Guide.
- Role-specific User Guidelines and in-app walkthroughs.
- Product policies, permission matrices and approved operational procedures.
- Release notes and versioned feature-status records.
- Admin-approved FAQ and troubleshooting articles.
- Public-facing legal/privacy/terms notices after human review.

Do not ingest private user conversations, uploaded certificates, student rosters, credentials, verification keys, support attachments, secrets, or audit metadata into the public knowledge corpus.

### Knowledge lifecycle
Each knowledge item should have:
- stable ID and canonical source path;
- title, body, section and tags;
- audience/role scope;
- status: draft, pending_review, published, archived;
- product version and effective date;
- owner/reviewer and review timestamp;
- content hash and source citation metadata;
- embedding model/version and embedding status.

Only published, currently effective items are retrievable. A content change invalidates its old embedding and queues a re-index operation. Keep previous versions for traceability; never silently rewrite policy history.

### Feedback-based improvement
Users may mark an answer helpful/not helpful and optionally select a reason (incorrect, outdated, unclear, missing steps, wrong role). Feedback creates an evaluation/review signal; it does not directly modify production knowledge or train the model.

A privileged reviewer triages recurring failures, edits or adds an article, approves it, then re-indexes it. Evaluate with a curated test set before publication. This is a controlled human-in-the-loop learning loop.

### Machine-learning components
- Embedding model: converts approved knowledge passages and questions into vectors for semantic retrieval.
- Hybrid retriever and reranker: improves relevance by combining exact terms and semantic similarity.
- Intent/risk classifier: initially rule-assisted and evaluated; may later be replaced or supplemented with a trained classifier using reviewed, privacy-safe labels.
- LLM: composes a natural-language response from retrieved evidence.
- Evaluation: citation coverage, answer faithfulness, retrieval precision, refusal correctness, escalation rate, helpfulness and latency.

Do not fine-tune a model on raw conversations as the first implementation. It is expensive, hard to govern, and risks memorizing private information. RAG plus approved content is the safer and more maintainable approach.

## 6. Role-aware experience

- Visitor: explain VERITY, roles, registration options, public verification concepts and how to contact support. Never reveal account data.
- Graduate: explain signup, institution activation, credentials, QR/reference sharing and graduate-controlled document consent. Never retrieve another graduate's records.
- Organization owner: explain organization registration, approval, directory visibility, capabilities, staff and permitted issuer/verifier workflows. Do not claim pending approval is approval.
- Institution staff: explain only documented staff permissions and organization scope. The AI cannot elevate permissions.
- System Administrator: explain administrative workflows and policies. Any real administrative operation must remain behind existing server-side authorization and explicit confirmation; conversational text alone is not authorization.

The assistant should be available from the public landing page and signed-in workspaces, with role-aware suggested prompts. It should be keyboard accessible, responsive, and clearly labelled as AI.

## 7. Three AI experience categories

The product must present three clearly separated experiences. These are product access categories, not three unrelated chatbots: they may share the same provider and retrieval infrastructure, but must use separate authorization, knowledge scopes, tools and interface capabilities.

### A. Unauthenticated visitor assistant

**Audience:** people who have not signed in.

**Purpose:** public onboarding and conversion.
- Welcome visitors and explain what VERITY does and does not do.
- Explain the Graduate, Institution and Organization journeys and help visitors choose the correct registration path.
- Explain public verification concepts and how to verify a credential through publicly available workflows.
- Answer questions only from published public documentation, public policies and public FAQs.
- Guide visitors to sign in, register or contact the existing support channel when an issue requires an account.
- Never disclose account, institution, graduate, certificate, administrative or internal operational data.
- Never invoke authenticated tools or infer a person's account status.

### B. Authenticated user assistant

**Audience:** signed-in users. The server resolves the user's role, organization membership, capabilities and approval state from the verified session and trusted database records.

**Purpose:** personalized product guidance for the user's authorized workspace.
- Graduate guidance: profile and onboarding steps, institution activation, credential access, QR/reference sharing, consent and verification explanations.
- Institution guidance: authorized student onboarding, roster and certificate issuance workflows, templates, issuance status and permitted institution operations.
- Organization/employer guidance: organization onboarding and approval, verification workflows, staff/capability guidance and graduate-consent requirements.
- Tailor answers to the user's actual organization scope, approved capabilities and product state; distinguish pending, approved, suspended and unavailable states.
- Help users navigate the product and explain errors without exposing another user's records.
- Do not assume every authenticated user is an administrator or has issuer/verifier permissions. Never accept role, organization ID, approval state or capability claims from the browser as authority.

- **Workspace intelligence is a first-class requirement:** go beyond product guidance and help each user analyse and manage their own authorized workspace data. Provide role-specific dashboards, summaries, trends, comparisons, evidence-backed anomaly signals, pending-work reminders, workload prioritization and recommendations.
- Support natural-language analytics over permitted records, with filters/drill-downs, clear date ranges, source/freshness metadata and links or references to the underlying records. Generate useful reports and drafts. Never invent missing metrics or silently widen data scope.
- Proactively notify the user about relevant changes, deadlines, exceptions and workflow bottlenecks. Distinguish observed facts, calculated metrics, estimates, model inferences and recommendations.
- Graduate analytics: personal credential portfolio/status, consent and sharing history, expiring grants and verification activity visible to that graduate.
- Institution owner analytics: own institution's roster/activation progress, import validation and batch status, certificate issuance/campaign progress, failures, pending work, lifecycle summaries and authorized staff activity.
- Institution staff/ICT analytics: only assigned institution records and explicitly granted roster/activation tasks; no owner-only approvals or unrelated records.
- Employer/verifier analytics: own organization's verification activity, request outcomes, consent states, expiring access and pending verification tasks; no private issuer roster or another verifier's activity.
- Analytics must be generated from actual implemented schema, event sources and permissions. If a data source or capability is unavailable, disclose that limitation rather than simulating results.
- The assistant may prepare drafts and propose allowlisted workflow actions. Execution requires exact-action preview, explicit approval from a user who already has authority, server-side permission/precondition re-checks, deterministic handlers and audit evidence. It cannot grant permissions or bypass existing workflows.
- Workspace data may be analysed for the authorized workspace task but must not be copied into the public knowledge corpus or used to train a shared model by default. Keep tenant isolation and RLS enforced at every data/API boundary.

### C. Admin Copilot

**Audience:** verified VERITY system administrators only. This is a distinct administrative workspace, not a public feature or a mode that a user can activate by asking the model.

**Purpose:** help authorized administrators understand and oversee VERITY operations.
- Summarize operational health and approved dashboard metrics, with time range, source and freshness clearly stated.
- Help investigate support and issue-resolution patterns using only records the administrator is authorized to access.
- Explain institution/organization approval queues, capability reviews, user/account states and certificate lifecycle or integrity exceptions.
- Surface anomalies, duplicate patterns, unusual verification activity and potential abuse signals for human investigation; label these as signals, not findings or accusations.
- Search and summarize approved audit events with actor, action, timestamp and target references, while masking secrets and unnecessary personal data.
- Draft administrative communications, review checklists, incident summaries and policy-consistent responses.
- Help administrators navigate existing admin tools and explain the consequences and prerequisites of an operation.
- Provide knowledge-base administration assistance: identify outdated or missing articles, summarize feedback, prepare proposed revisions and show evaluation results. Publishing, archiving or re-indexing knowledge requires the existing authorized review workflow.
- Recommend next steps, but clearly separate observed facts, model inference and suggested action.

**Admin Copilot action boundary:**
- Default to read-only, explain-and-recommend behavior.
- The model itself must never execute SQL, access the database with unrestricted credentials, bypass RLS, change roles, approve/reject organizations, issue/revoke certificates, alter account status, or modify audit records.
- If approved administrative actions are later exposed, they must be implemented as narrowly scoped server APIs/tools with independent server-side authorization, least-privilege checks, input validation, immutable audit logging, and a clear preview plus explicit human confirmation for each consequential action.
- Destructive, irreversible, security-sensitive or high-impact operations must require the normal VERITY workflow and may require a second authorized approver. A chat message such as “do it” is not sufficient authorization.
- Never let the copilot hide, rewrite or delete audit evidence. Do not make autonomous decisions about people, institutions, credentials or disputes.

### Shared routing and enforcement

1. Resolve visitor versus authenticated state on the server.
2. For authenticated sessions, resolve the canonical role and organization/capability scope from trusted records.
3. Route to the corresponding experience and restrict retrieval, context and any tools to that audience.
4. Enforce the same authorization again at every data/API boundary; UI visibility and model instructions are not security controls.
5. Include the active experience label in the interface so users know whether they are using Visitor Assistant, User Assistant or Admin Copilot.
6. If role or scope is missing, conflicting or unverifiable, fail closed and provide general guidance or ask the user to contact support.

## 8. Proactive monitoring, reporting and approval-to-act workflow

VERITY AI must not be limited to answering questions after someone opens the chat. It should also act as a supervised operational observer: detect relevant new events and patterns, prepare concise reports for the appropriate users or administrators, and propose safe corrective actions for authorized human review.

### Proactive reporting

- Monitor only approved, purpose-limited application events, metrics and records through dedicated read-only server integrations. Do not give the model unrestricted database access.
- Detect noteworthy events such as new institution applications, approval queue changes, repeated failed verification attempts, certificate lifecycle exceptions, unusual activity patterns, unresolved support trends, service degradation and knowledge articles becoming outdated.
- Distinguish an observed event from a pattern, a risk signal and a confirmed issue. Include evidence references, timestamps, scope, confidence/limitations and why the event matters.
- Send reports to the correct audience: personal/workspace notifications to the affected authorized user; institution-level reports to authorized institution administrators; platform-wide operational, security and approval reports to VERITY system administrators.
- Provide an Admin Copilot briefing/dashboard with new findings, pending human decisions, completed actions and items needing follow-up. Avoid noisy alerts through severity thresholds, deduplication, grouping and user-configurable notification preferences.
- Do not disclose one organization's or user's information to another organization or user. Admin reporting must follow administrator authorization and data-minimization rules.
- AI-generated reports are advisory. Do not label a suspected anomaly as fraud, misconduct or a confirmed security incident without human investigation.

### Proposal and human approval workflow

For any proposed fix or consequential action, use a controlled workflow:

1. **Detect:** an approved event or user request triggers analysis.
2. **Explain:** AI creates a finding with source evidence, affected scope, confidence, impact and limitations.
3. **Propose:** AI prepares a specific action proposal, including exact intended changes, reason, expected outcome, risks, reversibility and any prerequisites.
4. **Authorize:** the proposal is routed to the person or role that already has authority over the affected resource. A user may approve actions only within their own existing permissions and organization scope. VERITY system-wide actions require an authorized system administrator. Actions requiring dual control or a second approver must retain that requirement.
5. **Preview:** before approval, show the exact operation and affected records; never use vague approval wording such as “fix everything.”
6. **Confirm:** capture explicit, authenticated approval tied to the exact proposal version and payload. If the proposal changes, approval becomes invalid and must be requested again.
7. **Execute:** a deterministic, narrowly scoped server-side action handler re-checks authorization, current record state, preconditions and approval validity, then performs only the approved operation. The LLM must not execute SQL or directly mutate records.
8. **Verify and report:** verify the resulting state, record success/failure and report the outcome to the requester and relevant authorized administrators.
9. **Audit and recover:** preserve immutable audit evidence including proposer, approver, action, target, before/after references, timestamps and result. Provide rollback/compensation only where the operation is safely reversible and the normal product workflow supports it.

### Action risk levels

- **Level 0 — Observe:** read-only summaries, monitoring, explanations and reports; no approval needed beyond access authorization.
- **Level 1 — Low-risk assistance:** draft a message, prepare a checklist or generate a proposed configuration without publishing or changing production state. User may accept or edit the draft.
- **Level 2 — Scoped reversible changes:** only explicitly allowlisted actions that the current user is already authorized to perform; require a clear preview and explicit confirmation.
- **Level 3 — High-impact or privileged actions:** institution approval/rejection, role or capability changes, certificate issuance/revocation, access suspension, security settings, bulk changes and other consequential operations. Require the existing formal workflow and authorized administrator approval; require a second approver where policy demands it. Some actions may remain human-only and unavailable to AI.

The action registry must define each action's risk level, eligible approver, required permissions, validation, confirmation, audit fields and reversibility. No generic “AI admin” permission is to be created. Approval authorizes only the exact displayed operation, not future actions or a broad class of operations.

### User and administrator control

- Users can review, approve, reject or request changes to proposals that affect resources they are authorized to manage.
- Institution and organization staff can approve only within their granted organization capabilities and approval limits.
- VERITY system administrators can review platform-wide proposals within their existing administrator permissions.
- Users and administrators can see who proposed an action, what evidence supports it, what will change and the final execution result.
- Rejected or expired proposals do not execute. AI cannot repeatedly re-submit the same rejected action without new evidence or a materially revised proposal.
- Provide notification preferences, quieting/deduplication controls and an accessible decision history.
- Human approval never overrides database constraints, RLS, existing workflow rules, dual-control requirements or legal/compliance holds.

## 9. Safety, legal and privacy boundaries

“Legal information” means approved information about VERITY's terms, privacy notices, data handling, user responsibilities, platform limitations, credential verification and dispute procedures. The AI must not present itself as a lawyer or give jurisdiction-specific legal advice. Legal notices must be supplied and approved by VERITY's responsible human/legal reviewer before being published to the knowledge base.

The AI must:
- cite the relevant approved source and its effective version;
- distinguish platform policy from law and from general explanation;
- state uncertainty and escalate unsupported or disputed interpretations;
- avoid promising that an institution, certificate, accreditation or identity is legally valid solely because it appears in VERITY;
- never expose service-role keys, tokens, passwords, student records, private certificate files or internal security controls;
- resist prompt injection in user messages and retrieved documents;
- never execute SQL or arbitrary tools based on user/model text;
- never bypass RLS or the application's existing permission checks;
- avoid logging raw message bodies by default; provide retention, deletion and disclosure rules in the privacy notice.

## 8. Suggested data model (additive)

- `AiKnowledgeDocument`: canonical document metadata, status, audience, version, effective dates, source hash and reviewer fields.
- `AiKnowledgeChunk`: document FK, chunk index, text, metadata, embedding and embedding model version.
- `AiConversation`: owner/session reference, role snapshot, timestamps and retention state.
- `AiMessage`: conversation FK, role, redacted content or content reference, model metadata and timestamp.
- `AiAnswerCitation`: message FK, document/chunk FK, source version and relevance score.
- `AiFeedback`: message FK, user/session, rating, reason and review state.
- `AiKnowledgeReview`: feedback cluster, proposed content change, reviewer and approval decision.
- `AiEvaluationCase`: curated question, expected sources, expected behavior and test result.

Every table must have RLS. Conversation access must be owner-scoped. Knowledge visibility must be published-only for ordinary users. Admin review and ingestion must use narrowly scoped server-side operations. Do not grant broad `authenticated` access without row-ownership predicates.

## 9. Release phases

1. **Foundation:** provider adapter contract, knowledge schema/migrations, safe ingestion format, role-aware chat API, rate limits, prompt-injection protections, audit-safe telemetry and feature flag.
2. **Knowledge indexing:** ingest canonical guide and approved policies; hybrid search; citations; freshness/version filtering; test corpus.
3. **User experience:** landing-page welcome panel, authenticated role-aware assistant, suggested prompts, streaming, feedback and support hand-off.
4. **Admin knowledge console:** approve, publish, archive, re-index, inspect feedback clusters and run evaluations.
5. **Learning and optimization:** reviewed intent labels, retrieval/reranking evaluation, optional classifier training, quality dashboards and cost controls.

## 10. Acceptance criteria

- Every platform-specific answer cites one or more currently published sources.
- The assistant clearly says when the approved knowledge base does not contain the answer.
- Role context is derived server-side and never trusted from the browser.
- No privileged action is performed by the model or through prompt-generated SQL.
- Private user/credential data is excluded from the general knowledge corpus.
- RLS and server authorization are tested for visitor, graduate, organization owner, staff and admin cases.
- Provider secrets are server-only; budget limits, timeouts, request caps and feature flag are enforced.
- Feedback cannot publish knowledge or train a model without human review.
- Existing authentication, issuance, verification, consent and Issue Resolution workflows remain unchanged.
- Feature remains disabled until the provider and any required secrets are configured and the release is explicitly approved.

## 11. Current implementation dependencies

The inspected Render service currently has Supabase and notification variables, but no AI provider or embedding provider key was present in the service's environment-variable names. Therefore this architecture can be prepared and tested with mocked provider responses, but live generative answers must remain disabled until a provider is selected and its server-side secret is configured. Do not expose or reuse unrelated API keys.


## 12. Engagement reminders, Web Push and Admin campaigns

The existing Notification Centre is the single user-facing inbox. The current application already contains per-user notification preferences, push subscription registration, a service worker that displays push notifications, server-side VAPID delivery helpers, and an Admin broadcast-email route. The following requirements extend that foundation; they are not evidence that the scheduled AI engagement workflow or push campaign composer is already implemented.

### Lifecycle cadence and content
- Trigger a first engagement message after 12 hours without meaningful activity and a second, different message after 24 hours if inactivity continues. These are inactivity milestones, not a recurring 12-hour spam loop.
- Track milestone delivery idempotently per user and inactivity episode. Reset the episode only after meaningful authenticated activity. A worker must safely claim due work, tolerate retries and avoid duplicate sends across instances.
- Use server-resolved role and approved workspace context to create a useful reminder, greeting or next-step prompt. Keep lock-screen content generic and privacy-safe; detailed personal context belongs behind authentication.
- Generate original short copy through the approved AI provider only when the AI feature flag, provider configuration and cost controls allow it. No impersonation, false emotional claims, guilt-based engagement, or unattributed third-party quotations. If AI is unavailable, use reviewed fallback text and identify it as a fallback internally; do not claim it was AI-generated.
- Respect timezone, quiet hours, opt-out and a configurable frequency cap. Separate engagement reminders from marketing/upgrade preferences. Essential security and account notices retain their existing policy treatment.

### Push delivery contract
- Reuse `PushSubscription`, the existing VAPID public/private key configuration, server-only send helper and `public/sw.js`. Do not expose private keys or service-role credentials.
- Send Web Push only to valid, opted-in subscriptions. Remove expired endpoints on 404/410, record aggregate results and keep a durable in-app copy in the Notification Centre.
- Background delivery depends on browser/device Web Push support, granted permission, a live subscription and OS notification settings. The UI must explain this limitation accurately and provide an in-app fallback.
- Never include certificate data, student identifiers, private organization analytics or other sensitive record content in push title/body.

### Admin marketing and upgrade campaigns
- Extend the current Admin announcement/broadcast surface with one campaign composer that combines marketing and product/upgrade information in a single message.
- Support title/body, optional deep link, audience preview/count, immediate or scheduled send, explicit final confirmation, campaign status and aggregate delivery outcomes.
- Target all eligible users while respecting marketing consent, category preferences, channel preferences, unsubscribe state, valid subscriptions and rate/frequency caps. A promotional upgrade announcement is marketing for preference/consent handling.
- Enforce verified System Administrator authorization on every server endpoint and worker dispatch. Store an auditable campaign record and dispatch outcomes; do not trust client-supplied role or audience claims.
- The initial Admin composer supports in-app and email in one campaign, with separate eligibility counts and delivery outcomes. Each channel requires marketing opt-in and its own preference; email also requires SMTP configuration. Scheduled dispatch and durable campaign retry processing remain follow-up work. A push opt-in must not be interpreted as email consent.

### Required validation
Test 12/24-hour boundaries, inactivity reset, timezones and quiet hours, opt-outs, per-channel preferences, role-specific content scope, idempotent retries, multiple worker instances, push expiration cleanup, privacy-safe lock-screen content, Admin authorization, campaign preview/confirmation and audit reporting. No live campaign may be sent by tests.

This section is a product requirement. It does not assert that the scheduler, durable queue, campaign UI or AI content generation is currently implemented or enabled. Production schema changes, secret/configuration changes, sending live notifications and deployment require separate review and approval.
\n### Implemented campaign foundation\n- Added an Admin-only campaign composer for a single announcement sent via in-app Notification Centre, email, or both.\n- Added per-channel eligibility preview and immediate-send confirmation.\n- Server dispatch rechecks marketing consent and each channel preference; campaign and recipient outcomes are recorded for audit/history.\n- Activity is recorded on authenticated workspace navigation to reset the 12/24-hour inactivity cycle.\n- Immediate campaign delivery is implemented; scheduling, durable retry processing, and end-to-end validation remain incomplete.\n

## 13. Privacy-preserving answer feedback (implemented foundation)

The assistant now offers helpful / not-helpful feedback on grounded answers. Feedback is an evaluation signal only; it does not publish knowledge, alter retrieval rankings automatically, train a model or change user permissions.

- The API derives authenticated user identity and experience from the verified session; visitor feedback remains anonymous.
- The database stores a SHA-256 fingerprint of the displayed answer, rating, optional reason, approved source paths, experience category and timestamp. It does not store the raw answer, question or conversation transcript.
- Only the server service role can insert/read feedback. RLS is enabled and public, anonymous and authenticated table privileges are revoked.
- Not-helpful feedback requires a reason. Source paths are allowlisted to the current approved User Guide.
- A future Admin knowledge console may aggregate these signals, but must apply minimum cohort thresholds and data minimization before displaying trends. No feedback is automatically treated as truth or used for model training.

This is a foundation only: reviewer queues, feedback clustering, evaluation dashboards, knowledge publishing and re-index workflows remain future phases.


## 15. Natural-language workspace questions — first release slice

The authenticated chat endpoint recognizes a narrow set of workspace-data intents (counts, totals, overviews and status questions about credentials, verifications and access requests). It answers these with fixed Supabase count queries rather than model-generated SQL. The server derives the user and role from the verified session and derives organization scope from the authenticated account's ownership relationship. Graduate queries are restricted to the graduate's own credential and access-grant records; institution-owner queries are restricted to their institution; employer-owner queries are restricted to their own verifier activity; Admin queries return platform-level aggregate counts. The result is a read-only aggregate with a live-data timestamp and a separate live-data citation.

The first slice intentionally does not return certificate rows, student details, document contents, or arbitrary filters. It does not yet support institution staff analytics, trend analysis, drill-downs, or arbitrary natural-language data exploration. Those require explicit permission checks and dedicated tests before expansion. Questions outside the narrow intent gate continue through approved-document retrieval and grounded answer generation.
