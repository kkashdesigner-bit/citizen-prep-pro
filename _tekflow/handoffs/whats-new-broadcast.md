# Brief — "What's New" broadcast notifications

**Requested by:** owner. **Lead:** GoBuilder (App). **Co-owner:** GoData (Data). **Gate:** GoSecurity. **Status (2026-12-14):** database part LIVE (migration applied to prod on 2026-12-13 with the owner's go; one announcement sent to all 185 users). Frontend (megaphone icon, `announcement` type) is on branch `claude/gocivique-design-ux-review-y7qkau`, not deployed: waits for the release hold to lift.

## Goal
Every user gets an in-app notification when a feature or update ships, with a short note on what changed. Connected users see it live.

## Why it fits the existing system
The app already runs a full notifications stack: a per-user `notifications` table, a Realtime `INSERT` subscription per user (`useNotifications.ts`), a bell with an unread badge, and a panel (`NotificationPanel.tsx`). Inserting a row for a user already pushes it to that user live and bumps the badge. So a broadcast is one announcement fanned out into `notifications`, and the UI needs almost nothing new.

## What was built
Data (`supabase/migrations/20261213120000_announcements_broadcast.sql`):
- `announcements` table: the changelog source, admin-authored, RLS admin-manage + authenticated-read-when-published.
- `publish_announcement(title, body, type)`: admin-only `SECURITY DEFINER` function that records the announcement and inserts one `notifications` row (type `announcement`) per user in `profiles`, returning the count notified.

App:
- `useNotifications.ts`: added `'announcement'` to `NotificationType`.
- `NotificationPanel.tsx`: added a megaphone icon for the `announcement` type.

## How an admin publishes (v1, no admin UI yet)
1. One-time: grant an admin row, since `user_roles` is empty: `insert into public.user_roles (user_id, role) values ('<auth-uid>', 'admin');`
2. `select public.publish_announcement('Title', 'What changed', 'new_content');`

## Deliberately out of v1 (flagged)
- No admin page; publishing is the one RPC call above.
- Announcements are single-language French (the panel is already French-only). Multilingual announcements are a later pass.
- New users do not receive past announcements (fan-out hits users present at publish time).
- Per-user fan-out suits ~177 users. A much larger base wants a global-announcement + per-user read-state model.

## Before it goes live (owner actions)
- Apply the migration to prod.
- Grant the admin row.
- The first real `publish_announcement` call messages every user, so it needs explicit go.
