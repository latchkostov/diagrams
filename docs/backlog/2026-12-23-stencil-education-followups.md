## Stencil education: P9 families and remaining catalogue coverage

P8 shipped the shared lazy education module (`src/stencils/education.ts`),
`StencilAbout` component, and the first ten entries (`generic.service`,
`aws.api-gateway`, `f5.bigip`, `aws.sqs`, `kafka.topic`, `postgres`,
`redis.cache`, `aws.lambda`, `client.browser`, `generic.external-api`).
Follow-ups:

- **Remaining catalogue (P9 families):** add family-level entries and product
  overrides across the remaining catalogue (language service variants, non-partitioned
  pub/sub topics, other queues and streams, NoSQL/object/search/warehouse stores,
  CDN/WAF/DNS/network devices, telemetry sinks, and config/secret/identity
  dependencies).
- **Rich About metadata:** consider adding concise key-concept glossaries and
  one curated publisher overview link per family once P9 family files exist.
- **Translations:** translate the new `stencil.education.*` and `inspector.about`
  keys into the shipped locales during the Languages pass.
- **Hover-to-About link:** consider an optional "About…" jump from a pinned node
  hover card to the inspector's About disclosure if user research shows people
  want a direct shortcut from hover.
