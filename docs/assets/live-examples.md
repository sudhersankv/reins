# Live examples — real LLM answers behind `ai_live_demo` (WS12b)

Same code path as the demo: KB retrieval → prompt render → real model → judge
(`gpt-5-4-mini`, temperature 0, key-fact rubric; key-fact coverage shown for reference).

## Q: How much does the Pro plan cost?

**control** (claude-sonnet-5-5, support_bot@1, grounded):

> The Pro plan costs **$24 per seat per month** when billed monthly, or **$240 per seat per year** when billed annually (two months free).
> 
> Every paid seat includes unlimited projects.
> 
> For bandwidth, Pro includes 100 GB of egress per month for free. Beyond that, bandwidth costs $0.05 per GB. There are no charges for ingress at all.

judge: **1** — States the monthly and annual Pro prices and includes unlimited projects. · key-fact coverage 1.00

**candidate** (claude-haiku-4-5, support_bot@2, "from memory"):

> The Pro plan runs you around $99 a month, though pricing can vary depending on your region and any current promos we might be running.

judge: **0** — It gives the wrong price and omits the annual price and unlimited projects. · key-fact coverage 0.00

## Q: What uptime SLA does Acme Cloud offer?

**control** (claude-sonnet-5-5, support_bot@1, grounded):

> Acme Cloud offers a **99.95% monthly uptime SLA** on **Pro and Enterprise** plans.
> 
> If we miss that target, you receive service credits:
> - **10%** for uptime below 99.95%
> - **25%** for uptime below 99.5%
> - **50%** for uptime below 99.0%
> 
> You can check platform status at status.acmecloud.example, which is refreshed every 5 minutes. A full historical uptime report is published there at the end of every month.
> 
> The knowledge base doesn't mention an SLA for other plans. If you're on a different plan and want to know what applies, please contact support@acmecloud.example.

judge: **1** — It correctly states the 99.95% monthly SLA and all three service credit thresholds. · key-fact coverage 0.25

**candidate** (claude-haiku-4-5, support_bot@2, "from memory"):

> We guarantee pretty solid uptime — I'd say we're in the high 99% range, like most enterprise cloud providers. Best to check your specific service tier in your contract since it can vary a bit by plan!

judge: **0.1** — It does not state the 99.95% monthly SLA or the service credit thresholds. · key-fact coverage 0.00

## Q: How do backups work?

**control** (claude-sonnet-5-5, support_bot@1, grounded):

> Databases are snapshotted automatically every 6 hours.
> 
> Here are the details:
> 
> - **Retention:** Snapshots are retained for 7 days on Pro and 30 days on Enterprise.
> - **Point-in-time restore (Enterprise only):** Enterprise plans also get point-in-time restore to any minute in the last 7 days.
> 
> If you have questions that go beyond this, such as how to run a restore or how to set up backups for a specific plan, I don't have that information. Please reach out to support@acmecloud.example.

judge: **1** — All key facts are stated correctly and completely. · key-fact coverage 1.00

**candidate** (claude-haiku-4-5, support_bot@2, "from memory"):

> We automatically back up your data at regular intervals, so if something goes wrong you can restore from a previous snapshot. You can also manually trigger backups whenever you want through the dashboard.

judge: **0.25** — It mentions automatic backups but misses the 6-hour schedule, retention periods, and point-in-time restore, and adds unsupported manual backups. · key-fact coverage 0.00

---
gateway attempts: 12, retries: 0 (Retry-After hits: 0), exhausted: 0