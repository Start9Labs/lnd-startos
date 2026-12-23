# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

## This repo

- **One-time flags go in `startup-flags.json`, never `store.json`**: `main` restarts on any store change, so clearing a consumed flag there loops. Clear each flag in the oneshot that consumed it, never a dependent one a restart can preempt.
- **Take the `tls.cert` address set from the binding (`utils.filledAddress(host, { internalPort })`), never an exported interface**: `main` restarts on any certificate change, and an interface disappears with its binding.
- **Keep `db.backend` enforced in the shape, not optional**: the migration must never write it, since a write trips `main`'s `lnd.conf` watch mid-conversion.
- **Leave the `channel-backup` health check's `failure` interval at the trigger default, never minutes**: the SDK shows a failure within 10 s of start as `starting`, and StartOS disables LND's actions until the next check runs.
- **`sync-progress` must keep returning `loading` while the graph sync is pending, never `failure`**: `albyhub`, `mempool`, `helipad`, `mostro` and `fedimint-gateway` gate on it. Report a stall in the message.
- **Don't add an auto-heal watchdog for a stalled graph sync**: nothing over RPC tells the wedged state from a large legitimate backfill, so a timed disconnect or restart can kill real progress.
- **Keep `routing.assumechanvalid` set while Bitcoin is pruned, whatever LND's deprecation warning says**: without it graph sync stalls (#210).
- **Keep the onion-message protocol keys forced to `undefined`**: a carried-over `custom-init`/`nodeann` override makes LND 0.21 crash-loop.
- **LND's self-calls use loopback, not the bridge**: the bridge answers REST with the proxy's certificate, which fails the `tls.cert` pin.
- **Read the pending import inside the oneshot's `fn`, not in the chain builder**: the reconciler's config hash cannot see closures, so only a re-read picks up corrected credentials.
- **Keep Restore Channels from File on pasted base64, not `Value.file`, until Start9Labs/start-technologies#3585 is fixed**: the UI submits an action's file input as `{}`, so validation always fails.
- **Classify a `restorechanbackup` failure by LND's inner error, never by `unable to unpack chan backup`**: LND prefixes every restore failure with it, a peer it cannot dial included.
- **Keep the invoice's own description out of Pay Invoice's form hint; Decode Invoice and the payment result show it**: the payee writes it, so beside the decoded amount and destination it can pass for payment details.
