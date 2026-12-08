# Architecture notes (`electron/`, `renderer/`, `workers/`)

> Read before editing `electron/`, `renderer/`, or `workers/`, or when debugging
> worker spawn, IPC, or startup crashes. Only non-obvious, code-verified facts —
> the code is the reference for everything else. Index: [AGENTS.md](../AGENTS.md).

Renderer (sandboxed) ↔ `window.bridge` (Electron IPC) ↔ main (broker only) ↔ fd-3
FramedStream pipe ↔ Bare worker (`hello-pear-worker`: swarm + corestore + updater).
The code is small — read it for the wiring; below are only the non-obvious facts.

- The paparam parse at the top of `electron/main.js` throws on **any** unknown flag
  or positional → packaged app crashes at startup. This also makes Win/Linux deep
  links unreachable (a URL in argv kills the process before the single-instance
  lock; only macOS `'open-url'` works).
- The worker specifier `'/workers/main.js'` is the worker's **identity** — embedded
  in every IPC channel name; must start with `/`; `pear:startWorker` resolves any
  renderer-supplied specifier with **no allowlist**.
- Six-arg spawn order (`getWorker()` → worker argv): `updates`, `version`,
  `upgrade`, bundle name (`productName`+ext), storage dir, installed app path.
  Cross-package contract with `hello-pear-worker` — wrong-but-parseable orders fail
  silently. (Worker reads at offset +2 on desktop, 0 on mobile/BareKit; the package
  is shared with `pear-mobile` hosts.)
- The worker is a module for cross-platform reuse (desktop + mobile). For a
  single-platform project, copy `hello-pear-worker/index.js` into
  `workers/main.js` and develop it in-project (per that package's README).
- Once the worker is in-project it resolves against **this** `package.json`, not the
  package's — so Node builtins it uses need an `imports` entry (see AGENTS.md
  contracts). A missing entry only fails in a packaged build.
- Pipe protocol = plain UTF-8 strings in FramedStream frames, matched by exact
  equality. Unknown →worker strings get `console.log`ged; unknown worker→ strings
  are forwarded to the renderer.
- `pear:applyUpdate` is hardwired to `'/workers/main.js'`, lazily respawns a dead
  worker, and its promise has no reject/timeout — any failure = renderer hangs.
- `sendToAll` broadcasts every worker channel to **all** windows; nothing restarts
  a crashed worker.
- Per-platform storage dir is chosen in `getWorker()` (dev:
  `<tmpdir>/pear/HelloPear`). Inside: `pear-runtime/corestore`,
  `pear-runtime/next/<length>.<fork>/` (wiped on every updates-enabled launch),
  `app-storage/` (suggested `pear.storage` for app data).
- The user's nickname, avatar, and joined-language registry are stored in a
  per-user Autobase. `app-storage/user` holds the stable local device keypair;
  the first device keeps its initial user base there, while a paired user's
  base is stored in a separate Corestore at
  `app-storage/user-bases/<user-key>`. The stable writer keypair remains in
  `app-storage/user`, and separate stores prevent named-view collisions without
  changing the paired base's view naming. Each joined-language record includes
  its key and available name, description, and creator metadata, so paired
  devices can show the language list before its language Autobase has
  replicated. `app-storage/registry` keeps the local Autobase key and storage
  selection. Poll creator authority uses a shared signing keypair stored in the
  user Autobase; the private key is replicated to paired devices. New poll
  creation and close operations are signed so each paired device can act for
  the same account creator. Language roles are stored in each language Autobase
  by shared account-signing public key; role assignments and privileged writes
  are signed and revalidated during deterministic replay. A language's creator
  account is the initial administrator. Poll comments are signed by the shared
  account key and stored in the language Autobase under the poll's comment
  thread. Comment events are validated during replay, including the ban-comment
  role, and carry text plus optional media. Comment removals are signed by a
  language administrator and replay-validated before the comment and its
  reactions are deleted. Comment reactions are also signed, replay-validated
  against the shared Unicode emoji dataset, and stored per comment, emoji, and
  account. The comment and reaction pickers use the same
  grouped emoji data, including multi-codepoint sequences and skin-tone
  variants. Comment author labels use the signed member snapshot stored in that
  language.
  Each language Autobase also stores signed nickname/avatar snapshots for its
  joined accounts. The user Autobase stores avatars up to 2 MiB and the
  language snapshot is separately compressed to 80 KiB; poll creator labels use
  the snapshot stored in that language. Membership is recorded on explicit
  language creation/join and refreshed in joined languages whenever the profile
  is saved; opening an existing language does not append a membership record.
  Poll removals are signed and replay-validated against creator or administrator
  authority, and remove the poll's votes, comments, and reactions from the view.
  In-app notification snapshots and read state are stored per user and device in
  the local registry, so paired devices maintain independent unread feeds.
  Notifications cover comments on polls the user created or voted on, poll
  closure, saved translations originating from the user's poll, own role changes,
  paired-device changes, and nonzero batches of new polls.
  Newly created notification events are sent separately to the platform host:
  Electron uses OS notifications on desktop, while the React Native host uses
  local notifications on Android and iOS. Mobile permission is requested when
  the first notification is presented; notification history remains local to the
  app and does not rely on a push service.
  The joined-member list is sent to language administrators only; poll responses
  include only the creator's matching snapshot.
  Pairing requests and approvals are signed and expire after 24 hours. A
  request includes a random rendezvous secret, but only its hash is appended
  to the user Autobase. When both devices are online, Hyperswarm establishes a
  Noise-encrypted connection and sends the signed approval directly. The signed
  copy-paste approval remains available if the devices cannot connect. The
  approver also authorizes the new device's writer in the user Autobase. QR
  scanning and device revocation are not implemented.
- **A stall is usually the network, not the code, and the two look identical.** An
  update that never arrives, or a peer that never connects, most often means this
  machine is unreachable: `pear seed <link> --json` prints `firewalled` and
  `natType`, and `natType: "Random"` is symmetric NAT, which defeats holepunching
  (`upload.totalBytes` then stays 0 however long it runs). Before debugging app
  logic, connect two bare Hyperswarm instances on a random topic with no app code —
  if that fails, nothing above it can work. Exercise real replication against a
  local `hyperdht/testnet` rather than the public DHT.

## Direct device pairing sequence

The request is transferred out of band (for example, as copied JSON). The direct
Hyperswarm connection is used to deliver the approval; the signed approval can
also be copied manually if the devices cannot connect.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant N as New device (requester)
    participant DHT as Hyperswarm / DHT
    participant O as Existing device (approver)
    participant B as User Autobase

    N->>N: Generate request ID, 24-hour expiry, device key and signing key
    N->>N: Generate rendezvous secret sign request including its hash
    N->>User: Display signed pairing request
    User->>O: Transfer request (QR or copy-paste)

    O->>O: Verify request signature and expiry confirm this device is authorized
    O->>B: Append device-add authorization
    B-->>O: New writer is authorized
    O->>O: Create and sign approval persist it for recovery/fallback
    O->>User: Keep signed approval available as fallback

    N->>DHT: Join topic derived from rendezvous secret
    O->>DHT: Join the same topic
    DHT-->>N: Establish Hyperswarm connection
    DHT-->>O: Establish Noise-encrypted connection

    N->>O: Send signed request and rendezvous secret
    O->>O: Verify it matches the approved request
    O->>N: Send fresh challenge
    N->>N: Sign challenge with device signing key
    N->>O: Send signed proof
    O->>O: Verify proof against request signing key
    O->>N: Send signed approval

    N->>N: Verify approval signature, device key, request ID and expiry
    N->>B: Open approved user's Autobase
    B-->>N: Replicate authorization and user data
    N->>N: Confirm approver is authorized clear pending pairing state
    N->>O: Send completion message
    O->>O: Close temporary pairing session
```
