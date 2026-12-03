# CC-02A — operation boundary (inactive)

Following CC-01 / PR #711. This is an additive policy and typed query foundation, not authorization of live access or release of the Cessão pipeline.

## Findings in existing main
- lib/rbac.ts getLeadScopeForRole uses assignee only.
- app/api/pipelines/route.ts GET lists every tenant pipeline and counts.
- lib/inbox/number-access.ts and number-access-rules.ts treat no marked numbers as all and do not restrict Instagram. That behavior is unsuitable for an explicitly restricted membership; keep legacy behavior for other tenants.
- app/api/leads/route.ts POST deduplicates by tenant/contact and treats last stage as won. Both must change for the credit operation before activation. Do not change historical commercial leads.
- lib/inbox/access.ts combines assignee, unassigned and legacy number rules; operation constraint must intersect, never replace, these and RBAC.

## New policy
Tenant-bound restricted membership, explicit pair of pipeline/WhatsApp, no fallback when grants disappear or config fails; existing membership without restriction excludes reserved operations if operation config is enabled. Owner sees tenant-wide resources, not across tenants. No expansion based on developer or platform claim. Restricted agent retains own-lead ownership checks as a separate conjunct. For initial version, deny conversations without an explicitly linked lead for restricted members; new inbound on reserved number needs safe routing/linking or owner triage. No new financial operations for an agent. Generalization to manager/admin with specific operation grants is a separate product decision.
 
## Remaining CC-02B gate — persistence and runtime
- Add tenant-bound operation/assignment data with tenant-consistent DB constraints, explicit restrictive membership state that survives grant deletion, revocation, inactive membership and reactivation; separate enabled/disabled/unavailable states. Server loader resolves verified membership, tenant pipeline, active WhatsApp connection and legacy number; never trust caller-supplied scope. No silent fallback on missing schema or errors; disconnected reserved number still stays reserved.
- Enforce intersections with existing RBAC, ownership, plan and tenant predicates via AND in all queries and direct object lookups. Never spread user filters over a scope; never trust UI hiding. Revalidate in mutations and asynchronous jobs, consider revocation races, consistent transactions. Use separate technical grant for configuration without customer record access.
- Inventory: pipelines/stages and counts; Kanban/lead lists, details, create/edit/move, assignment, duplicate contact paths, CPF search, notes/tasks, messages/send/media/attachments, Direct, inbox numbers, notification counters, user dashboards, revenue, reports/exports, integrations and API/M2M access, AI agents, search, webhooks, background jobs, forms/auto-routing. Validate cross-operation relationship integrity; no cross-number conversation linkage or contact dedup leakage. Block restricted users on any unreviewed path. Use owner-only activation after whole route coverage, not a per-route production switch.
- Define explicit stage outcome instead of inferring last stage: won only on approved evidence, lost on rejection, payment tracked separately. Sales pipeline semantics preserved. Financial recognition separate from lead status.
- Configuration UI: owner assigns operational access; Developer configures integration with existing MFA/grants. Never change role or clear restriction to fix access. No real migration, pipeline, user grant or number created in this PR.
- Tests: pure policy included in existing test:360:ts; add actual PostgreSQL two tenants, two operations, same CPF/phone, direct ID, null/legacy connection, number disconnect, grant revoke, stage/lead changes, owner totals, exports, send denial, SSR pages and role matrix before activation. CI and staging review required.
- Rollout OFF/NO-GO. No data imports, messages, network calls or deployments. CC-03 may develop in parallel offline, but must not import real clients before CC-02B passes.
