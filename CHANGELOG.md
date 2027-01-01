# Changelog

## 3.8.1 — 2027-01-01

- Require a rollback release with Account session checks (3.8.0 or later) for both automatic selection and reviewed pins.
- Pass the verified rollback digest to the build without resolving the tag a second time.
- Test reconnecting after Account restarts with one revoked device and one active device.

## 3.8.0 — 2026-12-30

- When the Account channel is configured, check the individual session before each private operation. Sign in once to replace an older session.
- Keep transfer links and upload data. Retry a private request when the check becomes available again.

## 3.7.0 — 2026-12-28

- Resume incomplete uploads from Transfers in English, Spanish, French and German. Choose the original file to verify saved chunks. Encrypted uploads still require the original browser key.
- Show reserved and available space separately and account for simultaneous uploads and limited disk space without counting partial files twice.
- Retry stalled chunks, guard against duplicate uploads across tabs and check for progress from another device before discarding a transfer.
- Preserve active downloads and their limits during long transfers, interrupted requests and cleanup. Recover the private maintenance socket after an abrupt stop when its identity can be verified.
- Keep existing files, links, counters and the on-disk format. No data migration is required.

## 3.6.5 — 2026-12-27

- Keep search and transfer actions in place when switching applications. Support keyboard navigation and carry language and appearance to the next product.

## 3.6.4 — 2026-12-23

- Keep search accessible on desktop and mobile when the shared application header is regenerated.
- Report active transfers and configured storage limits through the local drain control.

## 3.6.3 — 2026-12-21

- Add Games to the app switcher in all four languages.

## 3.6.2 — 2026-12-21

- Add OneLeft to the app switcher in all four languages.

## 3.6.1 — 2026-12-17

- Add a private, lease-based deployment check for in-flight transfers and
  pending resumable uploads. Existing links and storage formats are unchanged.

## 3.6.0 — 2026-12-17

- Browse sent and received files in a searchable library with favorites,
  filters, storage usage, transfer progress and recent link history. Use grid
  or list views in English, Spanish, French or German on desktop and mobile.
- Create and revoke named upload requests. Review guest uploads and recover
  encrypted files locally with their complete download links.
- Share 2–32 files with one expiring link. Keep encryption keys in the link
  fragment, use independent recipient links and revoke a group without changing
  original links or copying file contents.
- Edit expiry and download limits while preserving spent downloads. Confirm
  deletions, undo pending ones and remove local keys across open tabs.
- Reuse the file index, skip unchanged library responses, confirm incoming
  mobile shares separately and protect concurrent sign-ins and older tabs
  when accounts change. Preserve existing upload checkpoints and file formats.

## 3.5.0 — 2026-12-17

- Preview shared images, video, audio, PDFs, plain text and ZIP listings.
  Browse file details, generate QR codes locally and get help with expired
  or incomplete links in English, Spanish, French and German.
- Keep encrypted previews in the browser after verified decryption. Wait for
  the downloaded copy before showing text with a download limit. Saving a
  retained copy in the same tab uses no additional download.
- Pause and resume downloads managed by DocDrop in the open tab. Retry
  interrupted streams at verified byte ranges and keep the existing upload
  checkpoints, stored files, expiry rules and download counters.

## 3.4.0 — 2026-12-17

- Resume interrupted uploads, including those started with v3.3.2. Verify
  stored parts before reusing them and keep progress through temporary
  failures. Recover the existing link if the final response was lost.
- Pause and retry from the queue, see confirmed progress after a reload
  and use larger touch controls in English, Spanish, French and German.
  Limit mobile upload concurrency and reuse buffers for large files.
- Retry interrupted encrypted downloads by range while the tab stays open.
  Check offsets and lengths before continuing decryption.

## 3.3.2 — 2026-12-16

- Open the StatusDrop dashboard from the app switcher. Keep System status on
  the public board for visitors and signed-in users in all four languages.
- Pin the release builder to the patched Go 1.27.5 multi-platform image.

## 3.3.1 — 2026-12-15

- Remember the selected language and theme when opening KaiCorp Account and
  switching between hosted tools. Keep sign-in URLs and session handling
  unchanged.

## 3.3.0 — 2026-12-14

- Redesign the landing page, upload workspace, guest invitations and downloads
  for desktop and mobile, with light and dark themes.
- Use DocDrop in English, Spanish, French or German. Changing languages
  preserves ongoing transfers, link settings and encrypted download links.
- Search and sort recent files, check their time and downloads remaining,
  and copy or share links from the file list.
- Cancel a queued file before its transfer starts and retry it when ready.
  The storage format, deployment settings and API are unchanged.

## 3.2.1 — 2026-12-14

- Pass language and appearance to the other tools from the app switcher.
  Keep shared download and invitation URLs unchanged.

## 3.2.0 — 2026-12-14

- Use the common KaiCorp app switcher and appearance controls, with English,
  Spanish, French and German navigation. Keep the current upload in progress
  when changing language. Self-hosted installations retain the existing
  setting for showing links to other KaiCorp tools.
- Keep the landing preview inside the viewport on small screens.

## 3.1.7 — 2026-12-08

Dependency updates that Renovate merged after CI passed. No change to
DocDrop's own code, storage format (`go-json-v1`), API, sessions or runtime
configuration. `release/deploy.json` is `auto`.

- Update menores y parches de Actions (#36)
- Update dependency lucide-react to v1.87.0 (#35)

## 3.1.6 — 2026-12-06

- The KaiCorp app switcher and the footer list TripPanel
  (`trippanel.kaicorplabs.com`), after LinkUp, as the KaiCorp Labs home page
  does. Signed in, the switcher link carries `/?sso=1` like the other tools.
- No Go source changes; the Go HTTP and `go-json-v1` store formats are
  unchanged. Released by hand because the change reaches the image, which the
  automatic release counts as human. `release/deploy.json` stays `auto`.

## 3.1.5 — 2026-12-04

- Rebuild the runtime on the Alpine fixes for busybox (CVE-2026-140044) and
  OpenSSL (CVE-2026-107494, CVE-2026-124709); 3.1.4 carries the affected
  packages. CI now always rebuilds the runtime stage without cache, so
  `apk upgrade` is never reused from an older layer.
- Build the frontend with Node 26 and refresh compatible build/test
  dependencies (Vite 8.4.1, Playwright 1.65.2, PostCSS and js-yaml overrides).
  No Go source changes; the Go HTTP and `go-json-v1` store formats are
  unchanged.
- Test every candidate against the previous published release, resolved from
  the tags and its signed publication run. `release/deploy.json` declares the
  CD lane.

## 3.1.4

- Refresh compatible frontend/build dependencies and CI pins; the Go HTTP and
  `go-json-v1` store formats are unchanged.
- Test the gated runtime on both native architectures against signed DocDrop
  3.1.3, reopening the current synthetic store without restoring snapshots.
  Retain the separate legacy Node compatibility check on AMD64.

## 3.1.1 — 2026-10-03

- Publish the exact linux/amd64 OCI artifact only after the release tag's
  functional CI and Trivy gate pass. Preserve its digest through transfer,
  signing and promotion; main and PR builds remain CI artifacts.
- Exercise both published rollback images (Node 2.3.1 and Go 3.1.0) against
  the candidate runtime and current synthetic stores, without restoring spent
  counters. Include HTTP, browser, backchannel and runtime checks before publish.
- Refresh compatible frontend/build/test dependencies, including Node 24,
  ESLint 10 and Vitest 5. The Go HTTP and storage contracts remain unchanged.

## 3.1.0 — 2026-09-12

- **The interface, rebuilt from scratch.** Same four screens, same routes and
  the same encryption and resumable transport underneath; everything visible
  is new. A hand-written design system replaces Tailwind, shadcn/ui, Base UI,
  next-themes and sonner: design tokens with a real light theme, an ember
  accent for what expires and an ice accent for what is encrypted, native
  `<dialog>` modals, a home-grown toast and theme store. The dashboard gets a
  window-wide drop target, paste-to-upload, per-upload speed and time left,
  retry for failed items, a remaining-life ring on every file, a floating
  selection bar for ZIPs and a confirmation before deleting. The download page
  shows decryption progress and the recipient of a guest link is told, in one
  place, that the link is the only key. The PWA icons follow the new mark.
- SECURITY.md states the policy: the download link is a capability and the
  file under it is encrypted in the browser; what is and is not promised follows
  from those two facts.
- js-yaml 4.3.2 closes the one open dependency alert. It is build tooling and
  never reaches the image.

## 3.0.1 — 2026-09-10

- The start-up line no longer names a specific identity provider: it says
  `sign-in: OIDC — accounts live in the identity provider, not here`. The code
  never depended on one; the comments that said otherwise now say "the provider".
- Retire the legacy Next/Node backend, Dockerfile and startup scripts from the
  active branch. Keep the published Node 2.3.1 rollback compatibility test.
- Consolidate React screens, styles and local fonts under src/; keep encryption
  and resumable transport unchanged. Node remains build/test tooling only.
- Make development, npm commands, CI and systemd installation use Go.
- Replace the migration-era README with current architecture and operating steps.
- Scope test-container cleanup to its own run, excluding other agents' fixtures.
- Refresh the build/test lockfile, removing Next-specific tooling.
- Make the interrupted-download regression deterministic instead of relying on
  how much the TCP buffer accepted before the client closed.

## 3.0.0 — 2026-09-07

The server is now a single Go binary with the interface embedded. **The
production image no longer contains Node**; Node stays to build the interface
and run the test suites.

Nothing about the service changes for whoever uses it: same routes, same status
codes, same headers, same on-disk format and the same links. Encryption stays in
the browser — `src/lib/e2ee.ts` was not ported, duplicated or touched — and the
server still cannot open what it stores.

The major bump is for **whoever runs it**: the entrypoint changes. A compose file
carrying `exec node start.js` must be changed to `exec docdrop`. The image still
runs as uid 1001 and still keeps its data in `/data`.

- **Same data, both ways.** The format is exactly 2.3.1's: same paths, timestamps
  in milliseconds and optional fields absent when they do not apply. Counters are
  always written even when zero — with them missing, the Node rollback would do
  `undefined++`, write `null`, and the download limit would stop existing.
  `scripts/test-compatibilidad.sh` proves the round trip against the exact
  rollback digest, by turns and with no simultaneous writers.
- **Shutdown designed for hours-long transfers.** Admission closes, in-flight
  transfers are cut in a controlled way rather than waited for, and each one
  leaves the store as if it had never happened: the download does not count and
  releases its slot, a half-written chunk is not marked received, and the space
  reservation is freed. The budget (8 s, `DOCDROP_SHUTDOWN_MS`) fits inside the
  10 s the container grants.
- **`exp` is now required** in a back-channel `logout_token`, and a notice
  carrying only `sid` is answered with 400 instead of a 200 that revoked nothing.
  An `iat` older than 5 minutes is rejected.
- **The session sweep can no longer delete a finished file.** If completing an
  upload wrote `meta.json` but failed to remove `session.json`, the old sweep
  removed the whole entry 24 hours later — a valid file, with its link already
  shared, gone with no explanation.
- **`/api/zip` refuses encrypted bundles** with a reason. The dashboard already
  excluded them from the selection; what was left open was the URL by hand, which
  packed unusable ciphertext and spent one download of each.
- **Two writes of the same chunk no longer interleave.** Each chunk is written
  at its position inside the final file, so two requests for the same index
  write to the same place. They used to interleave, and the bad part was not the
  ordering: a request *rejected* by checksum had already left its bytes there.
  The good one answered 200, marked the chunk received, and the file somebody
  downloaded carried the rejected bytes inside — with nothing failing anywhere.
  Each index now has its own lock and the check is repeated inside it: a resend
  arriving after the chunk is already stored and verified answers
  `alreadyReceived` **without writing**. Different chunks still go in parallel.
- **The sweep now decides inside the lock, not before it.** It read the session,
  saw it expired with no record, and decided to delete; the lock came afterwards,
  with the decision already made. A `complete` fitted in that window: by the time
  the sweep got in, the upload was a finished file with its link already shared,
  and it deleted the whole thing. Session, expiry and record are now revalidated
  inside the exclusive lock, taken once.
- **Completing and cancelling now take the upload exclusively.** A chunk still
  being written could previously outlive them: it wrote into a file the
  application already considered finished — with its link already shared and its
  record claiming another size — and recreated `parts/` inside it.
- **The ZIP takes each size from disk and checks it against the record.** It used
  to trust the record and copy through a reader capped at that size: a shorter
  file — truncated by a write failure or a full disk — ended at EOF with no
  error, the archive closed as good, and **every file counted as downloaded**.
  Whoever opened it got a short file with nothing to say so. A file that does not
  match now stays out and releases its slot without counting, and one that runs
  short mid-send leaves the archive unclosed, so the recipient sees a broken
  archive rather than a mutilated file that looks whole.
- **A request carrying both a session and a guest token now counts as both.**
  Signing in and then opening a guest link in the same browser — the operator
  testing their own link, or anyone with an account who receives one — opened the
  chunked upload as `guest:<token>` and then identified every chunk as
  `user:<id>`. They never matched, and the upload died with 404 "Upload session
  not found". Found by driving the guest page in a browser, and reproduced
  against the published 2.3.1 image before changing anything. What the check
  protects still holds: with two different guest links, the second one still
  cannot touch the first one's upload.
- **Own healthcheck** (`/healthz`, `docdrop sonda`) instead of `/api/info/<id>`,
  which goes through the rate limiter and shares its bucket with real traffic.
- Cookies are `Secure` by default, with an explicit exception
  (`DOCDROP_INSECURE_COOKIES=1`) for local HTTP. It used to depend on `NODE_ENV`,
  which does not exist in a binary.
- The image is about 26 MB instead of ~150 MB.

Node is kept as the rollback reference: `Dockerfile.node` builds the 2.3.1 image
and every suite still runs against it. It will be retired once the deployment has
been observed and accepted, not before.

## 2.3.1 — 2026-09-04

- Validate byte ranges and blob availability before reserving a download.
  Invalid ranges and cancelled transfers cannot grant free resume credit.
  Register continuations only after successful delivery and accounting.
- Keep quota reservations until their counter update finishes; distinguish
  reservations created in the same millisecond and settle each only once.
- Release idle per-file serialization queues, including failures and unknown
  IDs, without removing queues belonging to subsequent operations.
- Add regression tests for ranges, interrupted reads, concurrent reservations,
  quota failures and queue retention. Unit tests use isolated temporary stores.
- CI now runs every HTTP suite: access, files, upload and end-to-end encryption,
  in addition to unit and OIDC back-channel tests.

No configuration or data migration is needed. Existing inline previews and
continuations of already-accounted downloads remain supported while available.
