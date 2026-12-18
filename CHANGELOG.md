# Changelog

All notable changes to Tabsy are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) once the first
release ships.

## [Unreleased]

### Added

- Initial database schema (`supabase/migrations/0001_initial_schema.sql`):
  profiles, groups, group members (including placeholders without accounts),
  expenses and splits, settlements, currencies, FX rates and group-locked trip
  rates, invitations, append-only activity log, and allow-listed product
  events.
- Row Level Security on every table, with direct client writes revoked on all
  ledger tables. Every mutation goes through a `SECURITY DEFINER` RPC that
  checks membership and role, validates money invariants (including exact
  FX conversion), is idempotent where retries are plausible, and writes the
  activity log in the same transaction.
- Balance functions `group_balances` and `group_pair_debts`.
- Product documentation: product spec, architecture, design system, security
  model and permission matrix, metrics, human setup checklist, and the
  decisions log.
- Analytics queries for weekly active groups, activation, invite funnel,
  settling speed and retention (`supabase/analytics/metrics.sql`).
- CI workflow: typecheck, lint, unit tests, build and `npm audit`.
