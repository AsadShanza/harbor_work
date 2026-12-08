# Harbor Work — Firestore Security Specification

## 1. Data Invariants
1. **User Profile & Saved YouTube Accounts Isolation (PII Protection)**: `/users/{userId}` documents contain user email addresses, studio preferences, default Chrome `authuser` settings, and bounded `youtubeAccounts` (max 20 items). Only the authenticated, email-verified owner (`request.auth.uid == userId`) may read (`get`), create, or update their own profile. List queries and deletes on `/users` are strictly denied.
2. **Note Ownership & Integrity**: Every document in `/notes/{noteId}` must belong to an authenticated, email-verified user (`ownerId == request.auth.uid`), have `id == noteId` matching `^[a-zA-Z0-9_\-]+$`, enforce strict color and font allowlists, and preserve immutable `ownerId` and `createdAt` fields. Cross-user reads, list queries, updates, and deletes are blocked.
3. **Master Prompt Ownership & Copy Integrity**: Every document in `/prompts/{promptId}` must belong to `request.auth.uid` (verified), initialize `copyCount == 0`, only increment `copyCount` by `+1` on copy updates, and preserve immutable `ownerId` and `createdAt`. Cross-user access is blocked.
4. **YouTube Channels & Videos Isolation**: Every document in `/channels/{channelId}` and `/channels/{channelId}/videos/{videoId}` must belong to `request.auth.uid` (verified). Subcollection operations verify `ownsParentChannel(channelId)` and `channelId` consistency.
5. **Server Timestamp Enforcement**: All `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. **Query Enforcement**: All `list` rules on `/notes`, `/prompts`, `/channels`, and `/channels/{channelId}/videos` enforce `isVerified()` and `resource.data.ownerId == request.auth.uid`, preventing cross-tenant scraping.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Note Read/Write**: `request.auth == null` attempting to read or create `/notes/note-1` -> `PERMISSION_DENIED`.
2. **Unverified Email Read/Write**: `request.auth.token.email_verified == false` attempting to read or create `/notes/note-1` -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Note Create**: Authenticated user `uid_A` submits `ownerId: "uid_B"` -> `PERMISSION_DENIED`.
4. **Shadow / Ghost Field Injection**: User submits `isAdmin: true` or `extraField: "x"` in `/users/{uid}` or `/notes/{id}` -> `PERMISSION_DENIED` (`hasOnly` rejects).
5. **ID Poisoning**: Path variable `{noteId}` contains invalid characters (`note$invalid!`) or exceeds 128 chars -> `PERMISSION_DENIED` (`isValidId` rejects).
6. **Cross-User Note List Scrape**: User `uid_A` runs `collection(db, 'notes')` without `where('ownerId', '==', 'uid_A')` -> `PERMISSION_DENIED` (`resource.data.ownerId == request.auth.uid`).
7. **Cross-User PII Read**: User `uid_A` attempts `get(/users/uid_B)` or `list(/users)` -> `PERMISSION_DENIED`.
8. **Immutable Field Mutation**: User attempts to modify `createdAt` or `ownerId` during `update` on `/notes/{id}` -> `PERMISSION_DENIED`.
9. **Client-Forged Timestamp**: Client sends `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()` (`request.time`) -> `PERMISSION_DENIED`.
10. **Invalid Enum Poisoning**: Client submits `color: "neon-pink"` or `fontFamily: "comic-sans"` on `/notes/{id}` -> `PERMISSION_DENIED`.
11. **Oversized Payload (Denial of Wallet)**: Client submits `title` of 500 chars (> 200), `promptText` > 100,000, or > 20 `youtubeAccounts` -> `PERMISSION_DENIED`.
12. **CopyCount Tampering**: Client updates `/prompts/{id}` setting `copyCount: 99999` instead of `existing().copyCount + 1` -> `PERMISSION_DENIED`.
