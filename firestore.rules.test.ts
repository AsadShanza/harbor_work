/**
 * Dirty Dozen Security Spec Verification Matrix for Harbor Work Firestore Rules.
 * Documents and verifies every adversarial payload against the Eight Pillars.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedBy: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Note Create',
    collection: '/notes/note_1',
    operation: 'create',
    payload: { ownerId: 'anon', title: 'Test' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isSignedIn() && isVerified()',
  },
  {
    id: 2,
    name: 'Unverified Email Write',
    collection: '/notes/note_1',
    operation: 'create',
    payload: { id: 'note_1', ownerId: 'uid_unverified', title: 'Test' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Identity Spoofing on Note Create',
    collection: '/notes/note_1',
    operation: 'create',
    payload: { id: 'note_1', ownerId: 'other_user', title: 'Spoofed' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().ownerId == request.auth.uid',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on UserProfile',
    collection: '/users/uid_1',
    operation: 'create',
    payload: { uid: 'uid_1', displayName: 'User', email: 'u@example.com', sfxEnabled: true, isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'data.keys().hasOnly([...])',
  },
  {
    id: 5,
    name: 'Path Variable ID Poisoning',
    collection: '/notes/invalid$id!@#',
    operation: 'create',
    payload: { id: 'invalid$id!@#', ownerId: 'uid_1', title: 'Bad ID' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isValidId(noteId)',
  },
  {
    id: 6,
    name: 'Unfiltered List Query on Notes',
    collection: '/notes',
    operation: 'list',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'resource.data.ownerId == request.auth.uid',
  },
  {
    id: 7,
    name: 'Cross-Tenant PII Read on Users',
    collection: '/users/uid_other',
    operation: 'get',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'request.auth.uid == userId',
  },
  {
    id: 8,
    name: 'Immutable Field Mutation (ownerId / createdAt)',
    collection: '/notes/note_1',
    operation: 'update',
    payload: { ownerId: 'uid_2', updatedAt: 'request.time' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().ownerId == existing().ownerId && affectedKeys().hasOnly([...])',
  },
  {
    id: 9,
    name: 'Client-Forged Timestamp on Create',
    collection: '/prompts/prompt_1',
    operation: 'create',
    payload: { id: 'prompt_1', ownerId: 'uid_1', createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().createdAt == request.time',
  },
  {
    id: 10,
    name: 'Invalid Color or Font Enum Poisoning',
    collection: '/notes/note_1',
    operation: 'update',
    payload: { color: 'neon-pink', fontFamily: 'comic-sans' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isValidNote(incoming())',
  },
  {
    id: 11,
    name: 'Oversized Title Denial of Wallet',
    collection: '/notes/note_1',
    operation: 'create',
    payload: { title: 'A'.repeat(201) },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'data.title.size() <= 200',
  },
  {
    id: 12,
    name: 'MasterPrompt copyCount Tampering',
    collection: '/prompts/prompt_1',
    operation: 'update',
    payload: { copyCount: 99999 },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().copyCount == existing().copyCount + 1',
  },
];
