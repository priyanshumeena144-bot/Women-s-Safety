# Security & Privacy Architecture — SafeCircle

SafeCircle is designed with a **defense-in-depth** security model so sensitive personal safety data (live GPS coordinates, trusted contact phone numbers, and emergency evidence recordings) remains strictly confidential.

## 1. Encryption Model

| Data Type | Storage | Encryption |
|---|---|---|
| Emergency contact phone numbers | Room (`emergency_contacts`) | AES-256-GCM with hardware-backed `AndroidKeyStore` key |
| Group encryption keys | Room (`safety_groups`) | Wrapped locally via `AndroidKeyStore` AES-256-GCM |
| Live group locations | Firestore (`groups/{groupId}/locations/{uid}`) | Group-scoped AES-256-GCM payload (`encryptedPayload`, random 96-bit IV, 128-bit auth tag) |
| Evidence audio/video files | App-private `filesDir/evidence/` | Excluded from Android Auto Backup & device-transfer rules |

## 2. Role-Based Access Control (RBAC)

- **Roles**: `ADMIN` (group creator or promoted member) and `MEMBER`.
- **Domain-layer enforcement**: `ManageGroupUseCase` validates actor role before issuing repository updates.
- **Server-side enforcement (`firebase/firestore.rules`)**:
  - `groups/{groupId}/locations/{memberUid}` is readable **strictly** by verified members of `groupId`.
  - Users can **only** write their own location document and must include `encryptionAlg == 'AES-256-GCM'`.
  - Only `ADMIN` members can change roles or remove other members.
  - Joining via `joinCodes/{code}` enforces regex validation (`^[A-HJ-KM-NP-Z2-9]{6}$`), blocks bulk listing (`allow list: if false`), and always assigns the `MEMBER` role on join.
  - `auditLogs` is append-only via Firebase Admin SDK inside Cloud Functions.

## 3. Cloud Functions & Auditability

- `onSosCreated`: High-priority FCM fanout to verified members of the sender's private circles + writes `SOS_FANOUT` audit entry.
- `onMemberRoleChanged`: Writes immutable `ROLE_CHANGED` entry whenever a member is promoted or demoted.
- `checkOverdueSafeTimers`: Server-side scheduled safeguard (every 1 minute) that escalates overdue Safe-Arrival timers even if the user's phone loses power.
- Stale FCM registration tokens are automatically pruned after send failures.

## 4. Play Store Privacy Readiness Notes

Before publishing to Google Play, prepare a Privacy Policy and Permissions Declaration covering:
- `ACCESS_BACKGROUND_LOCATION` (foreground service + live emergency tracking)
- `SEND_SMS` and `CALL_PHONE` (user-triggered offline SOS safety alerts)
- `RECORD_AUDIO` / `CAMERA` (optional emergency evidence capture)
