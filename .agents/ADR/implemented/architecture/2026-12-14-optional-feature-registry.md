# ADR: Optional Feature registry and Settings → Features

Status: implemented

## Problem

Taskora keeps its core Things-style interface quiet and uncluttered, while upcoming capabilities (starting with [Project Board View](../feature/2026-12-14-project-board-view.md)) are optional workflows not every user wants exposed in the default chrome. Adding ad-hoc top-level boolean columns to `UserPreferences` and scattering switches across Settings General does not scale cleanly when more optional features are introduced.

## Decision

Taskora uses a centralized, typed **Optional Feature** registry and a dedicated **Settings → Features** tab:

- **Shared registry (`packages/shared/src/features.ts`)**: Defines `FeatureId`, `OptionalFeatureDefinition`, `OPTIONAL_FEATURES`, `isFeatureId`, `resolveFeatureEnabled`, and `normalizeFeatureFlags`. First registered entry: `projectBoard` (`defaultEnabled: false`).
- **Account-level persistence (`UserPreferences.features`)**: Stored as `Partial<Record<FeatureId, boolean>>` inside `User.preferences`, synced across devices via `PUT /users/me/preferences` and included in `Data Package` export/import. `UpdatePreferencesDto` validates keys against `isFeatureId` and boolean values; `UsersService.updatePreferences` shallow-merges incoming updates so toggling one feature never overwrites another.
- **Client API (`packages/api/src/hooks/useFeatureEnabled.ts`)**: Exposes `useFeatureEnabled(id)` and `useToggleFeature()` with optimistic updates and error rollback through `usePreferencesStore`.
- **Settings UI (`packages/ui/src/components/settings/SettingsFeatures.tsx`)**: Dedicated `features` tab in both desktop `SettingsModal` and mobile `MobileSettings`, rendering switches straight from `OPTIONAL_FEATURES`.
- **Non-destructive gating**: Disabling an optional feature hides its UI entry points and shortcuts and falls back to core behavior without mutating or deleting any underlying entity data.

## Alternatives considered

- **Placing switches at the bottom of Settings → General**: Rejected — General already houses language, timezone, week start, bucket grouping, logging mode, and review intervals; future optional features would bloat it and force a later navigation move.
- **Individual top-level boolean fields on `UserPreferences` per feature**: Rejected — requires repeating DTO/store/service boilerplate for every new optional feature.
- **Device-local feature flags in `localStorage`**: Rejected — enabling a workflow capability like Project Board View is an account-level choice that should follow the user across desktop, web, and mobile.
- **Opt-out (`defaultEnabled: true`) for `projectBoard`**: Rejected — opt-in keeps the default Things-style experience clean for users who do not need Kanban boards.

## Consequences

- Adding future optional features requires only appending an entry to `OPTIONAL_FEATURES` plus zh/en i18n strings; backend validation, shallow-merge persistence, `useFeatureEnabled`, and both desktop/mobile Settings UI pick it up automatically.
- `SettingsShortcuts` filters out shortcuts gated by disabled features (starting with `toggleProjectViewMode`), and `KeyboardShortcuts` ignores those actions when disabled.
- With only one entry initially, the Features tab is intentionally concise; `CONTEXT.md` records `Optional Feature` in the domain glossary.
