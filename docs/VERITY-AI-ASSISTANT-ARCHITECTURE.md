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

## 7. Safety, legal and privacy boundaries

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
