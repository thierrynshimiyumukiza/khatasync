# 0007 — Photos travel beside the operation log, and the log only carries their identifiers

**Status:** accepted

## Context
Product photos, the shop logo and the owner's photo must reach every phone in the shop. A photo
is about 10–20 KB after shrinking to a 192 px square JPEG; a typical operation is under 100 bytes
in the compact wire format (decision 0005). The shop profile (shop name, owner, contact details)
must also reach every phone, and two phones may edit it while offline.

## Alternatives considered
| Option | Log size | Data used | Conflicts | Complexity |
|---|---|---|---|---|
| A. Keep photos on the phone that took them (first version) | unchanged | none | none | lowest, but other phones never see them |
| B. Put the image inside the operation | +100× per photo, kept forever | photo re-sent with every full pull, checkpoint and export | merged as a field | low |
| **C. Store each photo once under a content identifier; operations carry only the identifier** | +64 bytes per photo change | each photo sent once per phone | the identifier merges as a field; the image itself never changes | moderate |

## Decision
Option C.
- **Identifier.** The SHA-256 of the image data (`client/src/photos.js`). The same picture always
  gets the same identifier, so it is stored and sent only once. Pages without `crypto.subtle`
  (plain-http LAN addresses) use a random identifier; this loses de-duplication, not correctness.
- **Reference.** `product.create` may carry `photo`, and `product.update` may change `photo`
  (null removes it). The shop profile is a new operation, `shop.update`, whose fields (`shopName`,
  `ownerName`, `phone`, `address`, `note`, `logo`, `ownerPhoto`) are registers with the same
  total-order rule as product fields (decision 0003). Concurrent edits of different fields are both
  kept; concurrent edits of one field settle the same way on every phone. The new type code is
  appended to the wire table, so existing codes keep their meaning.
- **Transfer.** After the entries are exchanged, the phone uploads photos it added that the server
  lacks (`PUT /api/photos/:id`) and downloads referenced photos it lacks (`GET /api/photos/:id`).
  The server stores a photo once per shop and never replaces it (`INSERT OR IGNORE`), accepts only
  JPEG/PNG/WebP data URLs up to 80,000 characters, and serves them only to devices of that shop.
  A photo failure never fails the sync of entries; it is retried at the next sync.
- **Cost first.** The sync screen shows how many photos will be sent and received and their size
  before anything is sent, like entries. A per-phone setting chooses when to download photos from
  other phones: always (default), only on Wi-Fi, or never. Photos added on a phone are always sent.
- **Profile editing.** Only the owner's phone shows the edit form. This is enforced in the app,
  not by the server: rejecting a pushed operation would leave a gap in that phone's sequence and
  block its later entries. Signed or role-checked operations are future work.
- **Migration.** Photos saved by option A are moved on start: each gets an identifier and a
  `product.update` that records it, so they reach the other phones at the next sync.

## Verification
- `core/test/shop.test.js`: profile validation, concurrent edits of different and of the same
  field converge, wire round trip, ledgers saved before profiles existed, photo references.
- `server/test/relayContract.test.js`: a photo is stored once, never replaced, only served within
  its shop, malformed and oversized uploads are refused (memory relay and SQLite server).
- `client/test/photoSync.test.js`: over real HTTP, a product photo and the profile with a logo
  added on the owner's phone appear on a staff phone after a sync, survive a restart, are not sent
  twice; "never" defers downloads; old this-phone-only photos are migrated.
- `client/test/redesign.test.js`: the photo appears on Home, Stock, Sales and Sell; the owner
  saves the profile and Home greets them; staff phones see it read-only; setup records the shop
  name and owner name.
