import { FileHelper, T, z } from '@start9labs/start-sdk'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

// INI coercion helpers: LND conf parsing returns strings/numbers/booleans for
// single values, string arrays for duplicate keys. Each uses
// .optional().catch(undefined) for user-configurable fields.

const iniString = z
  .union([z.array(z.string()).transform((a) => a.at(-1)!), z.coerce.string()])
  .optional()
  .catch(undefined)

const iniStringArray = z
  .union([
    z.array(z.string()).transform((a) => (a.length ? a : undefined)),
    z.string().transform((s) => [s]),
  ])
  .optional()
  .catch(undefined)

const iniNumber = z
  .union([
    z.array(z.string()).transform((a) => Number(a.at(-1))),
    z.string().transform(Number),
    z.number(),
  ])
  .pipe(z.number()) // rejects the NaN or Infinity that Number() makes of a non-numeric value
  .optional()
  .catch(undefined)

const iniBoolean = z
  .union([
    z.string().transform((s) => s === 'true' || (s !== 'false' && !!Number(s))),
    z.number().transform((n) => !!n),
    z.boolean(),
  ])
  .optional()
  .catch(undefined)

const quotedAliasNulOrBackslash = /(\\\\)|\\(?:000|x00|u0000|U00000000)|\0/g

function fitConfiguredAlias(alias: string | undefined) {
  const value = alias?.trim()
  if (!value) return undefined

  // The byte limit applies to the decoded Go string, not its INI spelling.
  if (value.startsWith('"')) {
    return value.replace(
      quotedAliasNulOrBackslash,
      (_, backslash: string | undefined) => backslash ?? '?',
    )
  }

  // LND accepts legacy Unicode at startup but rejects NUL.
  let bytes = 0
  let fitted = ''
  for (const char of value.replaceAll('\0', '?')) {
    bytes += Buffer.byteLength(char)
    if (bytes > 32) break
    fitted += char
  }
  return fitted.trimEnd()
}

// This shape is loose, so a key deleted from it stays in the file, live and
// unreachable — retire one with z.undefined().catch(undefined).
export const shape = z.looseObject({
  // ──── Enforced (StartOS) ────
  // Upstream defaults this to 3; pinned off here since an early commit with no
  // rationale. Two things to know before changing it. The check issues
  // `uptime` and counts the backend's outbound peers, never retrieving a
  // block, so it stays green against a backend serving headers but not blocks
  // — the failure mode of bitcoin-core-startos#270. And exhausting the
  // attempts only logs at Critical (`Shutdown: srvrLog.Criticalf`, unchanged
  // since v0.14.3), so re-enabling buys a log line, not a shutdown. LND's disk
  // and TLS checks are off by upstream default, not here.
  'healthcheck.chainbackend.attempts': z.literal(0).catch(0),
  // LND opens gRPC listeners separately as tcp4 or tcp6, never dual-stack.
  rpclisten: z
    .tuple([z.literal('0.0.0.0:10009'), z.literal('[::]:10009')])
    .catch(['0.0.0.0:10009', '[::]:10009']),
  restlisten: z.tuple([z.literal('0.0.0.0:8080')]).catch(['0.0.0.0:8080']),
  listen: z.literal('[::]:9735').catch('[::]:9735'),
  'rpcmiddleware.enable': z.literal(true).catch(true),
  'bitcoin.mainnet': z.literal(true).catch(true),
  'bitcoind.rpcuser': z.undefined().catch(undefined),
  'bitcoind.rpcpass': z.undefined().catch(undefined),
  'bitcoin.active': z.undefined().catch(undefined), // deprecated
  'tor.v3': z.undefined().catch(undefined),

  // ──── Bitcoind (set by backend config) ────
  'bitcoind.rpchost': iniString,
  'bitcoind.rpccookie': iniString,
  'bitcoind.zmqpubrawblock': iniString,
  'bitcoind.zmqpubrawtx': iniString,
  'routing.assumechanvalid': z.literal(true).optional().catch(undefined),

  // ──── Application Options ────
  // LND debuglevel: a global level, optionally with per-subsystem overrides.
  // The default `info,BTWL=error` keeps Info logging but silences btcwallet's
  // per-block warnings. `.catch` applies it only where the key is missing or
  // invalid, so a node whose lnd.conf already says `info` keeps `info`.
  debuglevel: z
    .enum([
      'trace',
      'debug',
      'info',
      'info,BTWL=error',
      'warn',
      'error',
      'critical',
    ])
    .catch('info,BTWL=error'),
  externalhosts: iniStringArray,
  'accept-keysend': iniBoolean,
  'accept-amp': iniBoolean,
  alias: iniString.transform(fitConfiguredAlias),
  color: iniString,
  'fee.url': iniString,
  externalip: iniStringArray,

  // ──── Channel Settings ────
  minchansize: iniNumber,
  maxchansize: iniNumber,
  'protocol.wumbo-channels': iniBoolean,
  'protocol.option-scid-alias': iniBoolean,
  'protocol.zero-conf': iniBoolean,
  'protocol.simple-taproot-chans': iniBoolean,
  'protocol.simple-taproot-overlay-chans': iniBoolean,
  maxpendingchannels: iniNumber,
  'allow-circular-route': iniBoolean,
  rejecthtlc: iniBoolean,
  rejectpush: iniBoolean,
  'coop-close-target-confs': iniNumber,

  // ──── Onion Messages (BOLT12) — removed ────
  // Obsolete in LND 0.21: onion messages are advertised natively (feature bit
  // 39), so the pre-0.21 overrides are redundant and custom-init/nodeann=39 now
  // make LND abort server creation ("feature bit: 39 already set") and
  // crash-loop. Forced to undefined so the file model strips any an upgraded
  // node still carries; the user-facing toggle and its form mapping are gone.
  'protocol.custom-message': z.literal(undefined).catch(undefined),
  'protocol.custom-nodeann': z.literal(undefined).catch(undefined),
  'protocol.custom-init': z.literal(undefined).catch(undefined),

  // ──── Bitcoin ────
  'bitcoin.node': z.enum(['bitcoind', 'neutrino']).optional().catch(undefined),
  'bitcoin.defaultchanconfs': iniNumber,
  'bitcoin.basefee': iniNumber,
  'bitcoin.feerate': iniNumber,
  'bitcoin.timelockdelta': iniNumber,

  // ──── Database ────
  // Always SQLite. New installs are born here; existing bolt nodes are
  // converted before LND opens the data — by the update migration
  // (versions/v0.21.2-beta_5.ts) or main's conversion phase
  // (sqliteBackend.ts). Enforced (not optional) so the migration never has to
  // *write* it — a write would trip main's lnd.conf `.const` watch and restart
  // the service. The conversion's brief schema-finalize run overrides the
  // backend to bolt on the CLI (`--db.backend=bolt`) to operate on the
  // still-bolt data.
  //
  // Native SQL is enabled on the lnd daemon's CLI (`--db.use-native-sql`), never
  // in the conf: the bolt schema-finalize run reads the conf and bolt rejects
  // native SQL ("cannot use native SQL with bolt backend"), and LND's go-flags
  // can't turn a conf-level bool off on the CLI. Forced to undefined so the file
  // model strips any stale `db.use-native-sql=true` an older build wrote.
  'db.backend': z.literal('sqlite').catch('sqlite'),
  'db.use-native-sql': z.literal(undefined).catch(undefined),
  // Forced to undefined, not removed: removing it would leave older builds' `25` in existing confs.
  'db.sqlite.maxconnections': z.undefined().catch(undefined),

  // ──── Performance ────
  'gc-canceled-invoices-on-startup': iniBoolean,
  'gc-canceled-invoices-on-the-fly': iniBoolean,
  'stagger-initial-reconnect': iniBoolean.transform((v) => v ?? true),
  'ignore-historical-gossip-filters': iniBoolean,
  'routing.strictgraphpruning': iniBoolean,
  // Upstream leaves this at 0 — the DescribeGraph cache disabled.
  // `DefaultRPCGraphCacheDuration` (1m) exists in lncfg/caches.go but is never
  // wired into `DefaultConfig`, so dropping this default turns the cache off,
  // not back to 1m.
  'caches.rpc-graph-cache-duration': iniString.transform((v) => v ?? '1m'),

  // ──── Autopilot ────
  'autopilot.active': iniBoolean,
  'autopilot.maxchannels': iniNumber,
  'autopilot.allocation': iniNumber,
  'autopilot.minchansize': iniNumber,
  'autopilot.maxchansize': iniNumber,
  'autopilot.private': iniBoolean,
  'autopilot.minconfs': iniNumber,
  'autopilot.conftarget': iniNumber,

  // ──── Tor ────
  'tor.active': z.boolean().catch(true),
  'tor.socks': iniString,
  'tor.dns': iniString,
  'tor.skip-proxy-for-clearnet-targets': iniBoolean.transform((v) => v ?? true),

  // ──── Watchtower ────
  'watchtower.active': iniBoolean,
  'watchtower.listen': iniStringArray,
  'watchtower.externalip': iniString,

  // ──── Watchtower Client ────
  'wtclient.active': iniBoolean,
})

export type LndConf = z.infer<typeof shape>

// ════════════════════════════════════════════════════════════════════════════
// Master InputSpec — all user-configurable form fields
// ════════════════════════════════════════════════════════════════════════════

const { InputSpec, Value, Variants, List } = sdk

export const fullConfigSpec = InputSpec.of({
  // ── General ──
  alias: Value.text({
    name: i18n('Alias'),
    default: null,
    required: false,
    description: i18n('The public, human-readable name of your Lightning node'),
    patterns: [
      {
        regex: '.{1,32}',
        description: i18n(
          'Must be at least 1 character and no more than 32 characters',
        ),
      },
    ],
    footnote: i18n(
      'Use up to 32 UTF-8 bytes. Leave blank to let LND choose the alias.',
    ),
  }),
  color: Value.text({
    name: i18n('Color'),
    default: null,
    required: false,
    description: i18n('The public color dot of your Lightning node'),
    patterns: [
      {
        regex: '[0-9a-fA-F]{6}',
        description: i18n(
          'Must be a valid 6 digit hexadecimal RGB value. The first two digits are red, middle two are green, and final two are blue',
        ),
      },
    ],
    footnote: `${i18n('Default')}: 3399FF`,
  }),
  'accept-keysend': Value.triState({
    name: i18n('Accept Keysend'),
    default: true,
    description: i18n(
      'Allow others to send payments directly to your public key through keysend instead of having to get a new invoice',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'accept-amp': Value.triState({
    name: i18n('Accept AMP'),
    default: null,
    description: i18n(
      'Accept Atomic Multi-Path spontaneous payments. AMP allows a single payment to be split across multiple channels for better reliability',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  debuglevel: Value.select({
    name: i18n('Debug Level'),
    description: i18n(
      "How much LND writes to its log.\n- Trace: the most detail; very noisy, for chasing a specific problem\n- Debug: detailed diagnostics for troubleshooting\n- Info: normal operation\n- Info (quiet wallet): Info, without the wallet's per-block warnings\n- Warning: problems only\n- Error: errors only\n- Critical: critical errors only",
    ),
    default: 'info,BTWL=error',
    values: {
      trace: i18n('Trace'),
      debug: i18n('Debug'),
      info: i18n('Info'),
      'info,BTWL=error': i18n('Info (quiet wallet)'),
      warn: i18n('Warning'),
      error: i18n('Error'),
      critical: i18n('Critical'),
    },
  }),
  tor: Value.union({
    name: i18n('Enable Tor'),
    description: i18n(
      "Whether LND's outbound peer connections go through the Tor SOCKS proxy.\n- Disabled: LND uses the host's normal network stack.\n- Enabled: connections go through Tor, and Tor becomes a required running dependency.\nDisable it if Tor is unavailable or is interfering with wallet sync: btcwallet's embedded rescanner does not always respect this setting, so sync can stall on Tor-only environments.",
    ),
    default: 'enabled',
    variants: Variants.of({
      disabled: { name: i18n('Disabled'), spec: InputSpec.of({}) },
      enabled: {
        name: i18n('Enabled'),
        spec: InputSpec.of({
          'skip-clearnet': Value.toggle({
            name: i18n('Skip for clearnet peers'),
            default: true,
            description: i18n(
              "Dial peers that are reachable on clearnet directly, skipping the Tor proxy. When off, all outbound peer connections — including clearnet-reachable ones — are routed through Tor, hiding your node's public IP address at the cost of performance.",
            ),
          }),
        }),
      },
    }),
  }),
  // ── Reachability ──
  'custom-external-host': Value.text({
    name: i18n('Custom External Host'),
    default: null,
    required: false,
    description: i18n(
      'An additional public domain at which your node can be reached, advertised to the network alongside any Tor or StartOS-managed addresses. Use this for an external tunnel or VPN endpoint. Enter a domain, optionally followed by a port (e.g. example.com:22222); the port defaults to 9735. A static IP does not belong here — StartOS advertises detected public IPs automatically.',
    ),
    placeholder: 'example.com:22222',
    patterns: [
      {
        regex: '^([a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}(:[0-9]{1,5})?$',
        description: i18n(
          'Must be a domain name, optionally followed by :port (e.g. example.com:9735).',
        ),
      },
    ],
    footnote: i18n(
      'LND re-resolves this address periodically, so it also works for dynamic-DNS tunnels.',
    ),
  }),
  // ── Routing Fees ──
  'base-fee': Value.number({
    name: i18n('Routing Base Fee'),
    description: i18n(
      'The base fee in millisatoshi you will charge for forwarding payments on your channels. ',
    ),
    default: null,
    required: false,
    min: 0,
    integer: true,
    units: 'millisatoshi',
    footnote: `${i18n('Default')}: 1000 millisatoshi`,
  }),
  'fee-rate': Value.number({
    name: i18n('Routing Fee Rate'),
    description: i18n(
      'The fee rate used when forwarding payments on your channels. The total fee charged is the Base Fee + (amount * Fee Rate / 1000000), where amount is the forwarded amount. Measured in sats per million ',
    ),
    default: null,
    required: false,
    min: 0,
    max: 1000000,
    integer: true,
    units: 'sats per million',
    footnote: `${i18n('Default')}: 1 sats per million`,
  }),
  'timelock-delta': Value.number({
    name: i18n('Time Lock Delta'),
    description: i18n(
      'The number of blocks subtracted from the incoming HTLC timelock for forwarded payments. Higher values are safer but may reduce routing competitiveness. Routing nodes commonly use 144 (approximately 24 hours)',
    ),
    default: null,
    required: false,
    min: 18,
    max: 2016,
    integer: true,
    units: 'blocks',
    footnote: `${i18n('Default')}: 80 blocks`,
  }),
  // ── Channel Settings ──
  'default-channel-confirmations': Value.number({
    name: i18n('Default Channel Confirmations'),
    description: i18n(
      "The default number of confirmations a channel must have before it's considered open. LND will require any incoming channel requests to wait this many confirmations before it considers the channel active. ",
    ),
    default: null,
    required: false,
    min: 1,
    max: 6,
    integer: true,
    units: 'blocks',
    footnote: `${i18n('Default')}: 3 blocks`,
  }),
  'min-channel-size': Value.number({
    name: i18n('Minimum Channel Size'),
    description: i18n(
      'The smallest channel size in satoshis that your node will accept. Increase this to reject tiny, uneconomical channels.',
    ),
    default: null,
    required: false,
    min: 20000,
    integer: true,
    units: 'satoshis',
    footnote: `${i18n('Default')}: 20000 satoshis`,
  }),
  'max-channel-size': Value.number({
    name: i18n('Maximum Channel Size'),
    description: i18n(
      'The largest channel size in satoshis that your node will accept. To accept channels larger than ~0.167 BTC (16,777,215 sats), you must also enable Wumbo Channels',
    ),
    default: null,
    required: false,
    min: 20000,
    integer: true,
    units: 'satoshis',
    footnote: `${i18n('Default')}: 16777215 satoshis (without wumbo)`,
  }),
  'wumbo-channels': Value.triState({
    name: i18n('Wumbo Channels'),
    default: null,
    description: i18n(
      'Enable support for channels larger than ~0.167 BTC (16,777,215 sats). Both peers must have Wumbo enabled to open a large channel. Required if you set a Maximum Channel Size above 16,777,215',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'option-scid-alias': Value.triState({
    name: i18n('Enable option-scid-alias Channels'),
    default: null,
    description: i18n(
      'Set to enable support for option_scid_alias channels, which can be referred to by an alias instead of the confirmed ShortChannelID. Additionally, is needed to open zero-conf channels. ',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'zero-conf': Value.triState({
    name: i18n('Enable zero-conf Channels'),
    default: null,
    description: i18n(
      'Enable support for zero-confirmation channels. Requires option-scid-alias to also be enabled. Zero-conf channels can be used immediately without waiting for on-chain confirmations. Required for Lightning Loop and Pool integration',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'simple-taproot-chans': Value.triState({
    name: i18n('Experimental Taproot Channels'),
    default: null,
    description: i18n(
      'Taproot Channels improve both privacy and cost efficiency of on-chain transactions. Note: Taproot Channels are experimental and only available for unannounced (private) channels at this time.',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'simple-taproot-overlay-chans': Value.triState({
    name: i18n('Experimental Taproot Overlay Channels'),
    default: null,
    description: i18n(
      'Enable support for taproot overlay channels — taproot channels carrying custom Taproot Assets data alongside Bitcoin payments. Used by the Taproot Assets daemon (tapd). Requires Experimental Taproot Channels to also be enabled.',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'max-pending-channels': Value.number({
    name: i18n('Max Pending Channels'),
    description: i18n(
      'The maximum number of incoming channel requests waiting to be confirmed per peer. Increase this if you want to allow peers to batch-open multiple channels with you',
    ),
    default: null,
    required: false,
    min: 1,
    max: 10,
    integer: true,
    footnote: `${i18n('Default')}: 1`,
  }),
  'allow-circular-route': Value.triState({
    name: i18n('Allow Circular Route'),
    default: null,
    description: i18n(
      'Allow a payment to arrive and depart through the same channel. Required for self-rebalancing tools such as Balance of Satoshis or circular rebalance scripts',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'reject-htlc': Value.triState({
    name: i18n('Reject Routing Requests'),
    default: null,
    description: i18n(
      "If true, LND will not forward any HTLCs that are meant as onward payments. This option will still allow LND to send HTLCs and receive HTLCs but lnd won't be used as a hop.",
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'reject-push': Value.triState({
    name: i18n('Reject Push'),
    default: null,
    description: i18n(
      'Reject incoming channel open requests that include a non-zero push amount (where the opener gifts sats to your side). This can be used as a precaution against certain probing attacks',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'coop-close-target': Value.number({
    name: i18n('Cooperative Close Confirmation Target'),
    description: i18n(
      'The target number of blocks for cooperative channel close transactions. Lower values pay higher on-chain fees for faster confirmation. Higher values (e.g. 100-1000) can save fees when speed is not important',
    ),
    default: null,
    required: false,
    min: 1,
    integer: true,
    units: 'blocks',
    footnote: `${i18n('Default')}: 6 blocks`,
  }),
  // ── Performance ──
  'gc-canceled-invoices-startup': Value.triState({
    name: i18n('Delete Canceled Invoices on Startup'),
    default: null,
    description: i18n(
      'Delete all canceled invoices when LND starts. This reduces database size and improves performance',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'gc-canceled-invoices-live': Value.triState({
    name: i18n('Delete Canceled Invoices Immediately'),
    default: null,
    description: i18n(
      'Delete canceled invoices immediately as they are canceled, rather than waiting for startup cleanup',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'stagger-initial-reconnect': Value.toggle({
    name: i18n('Stagger Initial Reconnect'),
    default: true,
    description: i18n(
      'Spread reconnection attempts to your peers over the first 30 seconds after startup, instead of dialing them all at once. The first 10 peers always reconnect immediately, so this has no effect below 10 channel peers',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'ignore-historical-gossip': Value.triState({
    name: i18n('Ignore Historical Gossip Filters'),
    default: null,
    description: i18n(
      'Do not serve historical gossip data to peers that request it. Saves bandwidth and CPU at the cost of being less helpful to peers bootstrapping their network graph',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'strict-graph-pruning': Value.triState({
    name: i18n('Strict Graph Pruning'),
    default: null,
    description: i18n(
      'Prune a channel from the network graph if even one of its edges (direction announcements) is stale. Results in a smaller, more accurate routing graph',
    ),
    footnote: `${i18n('Default')}: false`,
  }),
  'rpc-graph-cache-duration': Value.number({
    name: i18n('Graph Cache Duration'),
    description: i18n(
      'How long to reuse the answer to a full network graph query. Apps that display the Lightning network — Mempool and Ride The Lightning — re-run this query on every refresh, and each run reads the whole graph out of the database. Reusing the answer keeps repeated or simultaneous refreshes from stalling gossip and payments. Set to 0 to read the graph fresh every time.',
    ),
    default: 1,
    required: true,
    min: 0,
    max: 1440,
    integer: true,
    units: 'minutes',
    footnote: `${i18n('Default')}: 0`,
  }),
  // ── Autopilot ──
  autopilot: Value.union({
    name: i18n('Enable Autopilot'),
    description: i18n(
      "- Disabled: you open channels yourself.\n- Enabled: the autopilot agent AUTOMATICALLY OPENS CHANNELS with your wallet's funds, to put your node in an advantageous position within the network graph.",
    ),
    warning: i18n(
      'DO NOT ENABLE AUTOPILOT IF YOU WANT TO MANAGE CHANNELS MANUALLY OR IF YOU DO NOT UNDERSTAND THIS FEATURE.',
    ),
    default: 'disabled',
    variants: Variants.of({
      disabled: { name: i18n('Disabled'), spec: InputSpec.of({}) },
      enabled: {
        name: i18n('Enabled'),
        spec: InputSpec.of({
          private: Value.triState({
            name: i18n('Private'),
            default: null,
            description: i18n(
              "Whether the channels created by the autopilot agent should be private or not. Private channels won't be announced to the network.",
            ),
            footnote: `${i18n('Default')}: false`,
          }),
          maxchannels: Value.number({
            name: i18n('Maximum Channels'),
            description: null,
            default: null,
            required: false,
            min: 1,
            integer: true,
            footnote: `${i18n('Default')}: 5`,
          }),
          allocation: Value.number({
            name: i18n('Allocation'),
            description: i18n(
              'The fraction of total funds that should be committed to automatic channel establishment. For example 60% means that 60% of the total funds available within the wallet should be used to automatically establish channels. The total amount of attempted channels will still respect the "Maximum Channels" parameter. ',
            ),
            default: null,
            required: false,
            min: 0,
            max: 100,
            integer: true,
            units: '%',
            footnote: `${i18n('Default')}: 60%`,
          }),
          'min-channel-size': Value.number({
            name: i18n('Minimum Channel Size'),
            description: null,
            default: null,
            required: false,
            min: 0,
            integer: true,
            units: 'satoshis',
            footnote: `${i18n('Default')}: 20000 satoshis`,
          }),
          'max-channel-size': Value.number({
            name: i18n('Maximum Channel Size'),
            description: null,
            default: null,
            required: false,
            min: 0,
            integer: true,
            units: 'satoshis',
            footnote: `${i18n('Default')}: 16777215 satoshis`,
          }),
          'min-confirmations': Value.number({
            name: i18n('Minimum Confirmations'),
            description: i18n(
              'The minimum number of confirmations each of your inputs in funding transactions created by the autopilot agent must have.',
            ),
            default: null,
            required: false,
            min: 0,
            integer: true,
            units: 'blocks',
            footnote: `${i18n('Default')}: 1 block`,
          }),
          'confirmation-target': Value.number({
            name: i18n('Confirmation Target'),
            description: i18n(
              'The confirmation target (in blocks) for channels opened by autopilot.',
            ),
            default: null,
            required: false,
            min: 0,
            integer: true,
            units: 'blocks',
            footnote: `${i18n('Default')}: 3 blocks`,
          }),
        }),
      },
    }),
  }),

  // ── Backend ──
  bitcoind: Value.select({
    name: i18n('Select Bitcoin Node'),
    description: i18n(
      'Where LND gets its blockchain data.\n- Local Bitcoin Node: from Bitcoin on this server.\n- Neutrino: from third-party nodes on the network, which LND then relies on.\nOnce a local Bitcoin node is selected, switching to Neutrino is not supported; LND can always switch from Neutrino to a local Bitcoin node later.',
    ),
    default: 'bitcoind',
    values: {
      bitcoind: i18n('Local Bitcoin Node'),
      neutrino: i18n('Neutrino'),
    },
  }),

  // ── Watchtower Client ──
  'wt-client': Value.union({
    name: i18n('Enable Watchtower Client'),
    description: i18n(
      '- Disabled: LND uses no watchtowers.\n- Enabled: LND sends the data needed to punish a channel breach to the watchtowers listed, so they can act while this node is offline.',
    ),
    default: 'disabled',
    variants: Variants.of({
      disabled: { name: i18n('Disabled'), spec: InputSpec.of({}) },
      enabled: {
        name: i18n('Enabled'),
        spec: InputSpec.of({
          'add-watchtowers': Value.list(
            List.text(
              {
                name: i18n('Add Watchtowers'),
                default: [],
                description: i18n(
                  "Each watchtower's URI, as pubkey@host:port. LND adds them every time it starts.",
                ),
                minLength: 1,
              },
              { placeholder: 'pubkey@host:9911', patterns: [] },
            ),
          ),
        }),
      },
    }),
  }),
})

// ════════════════════════════════════════════════════════════════════════════
// File ↔ Form conversion
// ════════════════════════════════════════════════════════════════════════════

type FormType = typeof fullConfigSpec._TYPE
type PartialFormType = T.DeepPartial<FormType>

// LND parses this as a Go duration; the form only ever writes whole minutes. A
// value hand-edited to another unit reads as 1 until the form is next saved.
const graphCacheMinutes = (v: string) =>
  v === '0' ? 0 : Number(v.match(/^(\d+)m$/)?.[1] ?? 1)

export function fileToForm(conf: LndConf): PartialFormType {
  return {
    // General
    alias: conf.alias,
    color: conf.color?.replace('#', ''),
    'accept-keysend': conf['accept-keysend'],
    'accept-amp': conf['accept-amp'],
    debuglevel: conf.debuglevel,
    tor: conf['tor.active']
      ? {
          selection: 'enabled' as const,
          value: {
            'skip-clearnet': conf['tor.skip-proxy-for-clearnet-targets'],
          },
        }
      : { selection: 'disabled' as const },
    // Routing Fees
    'base-fee': conf['bitcoin.basefee'],
    'fee-rate': conf['bitcoin.feerate'],
    'timelock-delta': conf['bitcoin.timelockdelta'],
    // Channel Settings
    'default-channel-confirmations': conf['bitcoin.defaultchanconfs'],
    'min-channel-size': conf.minchansize,
    'max-channel-size': conf.maxchansize,
    'wumbo-channels': conf['protocol.wumbo-channels'],
    'option-scid-alias': conf['protocol.option-scid-alias'],
    'zero-conf': conf['protocol.zero-conf'],
    'simple-taproot-chans': conf['protocol.simple-taproot-chans'],
    'simple-taproot-overlay-chans':
      conf['protocol.simple-taproot-overlay-chans'],
    'max-pending-channels': conf.maxpendingchannels,
    'allow-circular-route': conf['allow-circular-route'],
    'reject-htlc': conf.rejecthtlc,
    'reject-push': conf.rejectpush,
    'coop-close-target': conf['coop-close-target-confs'],
    // Performance
    'gc-canceled-invoices-startup': conf['gc-canceled-invoices-on-startup'],
    'gc-canceled-invoices-live': conf['gc-canceled-invoices-on-the-fly'],
    'stagger-initial-reconnect': conf['stagger-initial-reconnect'],
    'ignore-historical-gossip': conf['ignore-historical-gossip-filters'],
    'strict-graph-pruning': conf['routing.strictgraphpruning'],
    'rpc-graph-cache-duration': graphCacheMinutes(
      conf['caches.rpc-graph-cache-duration'],
    ),

    // Autopilot
    autopilot: conf['autopilot.active']
      ? {
          selection: 'enabled' as const,
          value: {
            maxchannels: conf['autopilot.maxchannels'],
            allocation:
              conf['autopilot.allocation'] != null
                ? conf['autopilot.allocation'] * 100
                : undefined,
            'min-channel-size': conf['autopilot.minchansize'],
            'max-channel-size': conf['autopilot.maxchansize'],
            private: conf['autopilot.private'],
            'min-confirmations': conf['autopilot.minconfs'],
            'confirmation-target': conf['autopilot.conftarget'],
          },
        }
      : { selection: 'disabled' as const },

    // Backend
    bitcoind:
      conf['bitcoin.node'] === 'neutrino'
        ? ('neutrino' as const)
        : ('bitcoind' as const),

    // Watchtower Client — wt-client reads from store, not conf.
    // Actions that need it will overlay from storeJson.
  }
}

export function formToFile(
  input: PartialFormType,
): Partial<Record<string, unknown>> {
  const result: Record<string, unknown> = {}

  // General
  if ('alias' in input) result.alias = input.alias || undefined
  if ('color' in input)
    result.color = input.color ? `#${input.color}` : undefined
  if ('accept-keysend' in input)
    result['accept-keysend'] = input['accept-keysend'] ?? undefined
  if ('accept-amp' in input)
    result['accept-amp'] = input['accept-amp'] ?? undefined
  if ('debuglevel' in input) result.debuglevel = input.debuglevel ?? undefined

  // Tor
  if (input.tor) {
    if (input.tor.selection === 'disabled') {
      result['tor.active'] = false
      result['tor.skip-proxy-for-clearnet-targets'] = undefined
    } else if (input.tor.selection === 'enabled') {
      const val = input.tor.value
      result['tor.active'] = true
      if (val && 'skip-clearnet' in val)
        result['tor.skip-proxy-for-clearnet-targets'] = val['skip-clearnet']
    }
  }

  // Routing Fees
  if ('base-fee' in input)
    result['bitcoin.basefee'] = input['base-fee'] ?? undefined
  if ('fee-rate' in input)
    result['bitcoin.feerate'] = input['fee-rate'] ?? undefined
  if ('timelock-delta' in input)
    result['bitcoin.timelockdelta'] = input['timelock-delta'] ?? undefined

  // Channel Settings
  if ('default-channel-confirmations' in input)
    result['bitcoin.defaultchanconfs'] =
      input['default-channel-confirmations'] ?? undefined
  if ('min-channel-size' in input)
    result.minchansize = input['min-channel-size'] ?? undefined
  if ('max-channel-size' in input)
    result.maxchansize = input['max-channel-size'] ?? undefined
  if ('wumbo-channels' in input)
    result['protocol.wumbo-channels'] = input['wumbo-channels'] ?? undefined
  if ('option-scid-alias' in input)
    result['protocol.option-scid-alias'] =
      input['option-scid-alias'] ?? undefined
  if ('zero-conf' in input)
    result['protocol.zero-conf'] = input['zero-conf'] ?? undefined
  if ('simple-taproot-chans' in input)
    result['protocol.simple-taproot-chans'] =
      input['simple-taproot-chans'] ?? undefined
  if ('simple-taproot-overlay-chans' in input)
    result['protocol.simple-taproot-overlay-chans'] =
      input['simple-taproot-overlay-chans'] ?? undefined
  if ('max-pending-channels' in input)
    result.maxpendingchannels = input['max-pending-channels'] ?? undefined
  if ('allow-circular-route' in input)
    result['allow-circular-route'] = input['allow-circular-route'] ?? undefined
  if ('reject-htlc' in input)
    result.rejecthtlc = input['reject-htlc'] ?? undefined
  if ('reject-push' in input)
    result.rejectpush = input['reject-push'] ?? undefined
  if ('coop-close-target' in input)
    result['coop-close-target-confs'] = input['coop-close-target'] ?? undefined

  // Performance
  if ('gc-canceled-invoices-startup' in input)
    result['gc-canceled-invoices-on-startup'] =
      input['gc-canceled-invoices-startup'] ?? undefined
  if ('gc-canceled-invoices-live' in input)
    result['gc-canceled-invoices-on-the-fly'] =
      input['gc-canceled-invoices-live'] ?? undefined
  if ('stagger-initial-reconnect' in input)
    result['stagger-initial-reconnect'] = input['stagger-initial-reconnect']
  if ('ignore-historical-gossip' in input)
    result['ignore-historical-gossip-filters'] =
      input['ignore-historical-gossip'] ?? undefined
  if ('strict-graph-pruning' in input)
    result['routing.strictgraphpruning'] =
      input['strict-graph-pruning'] ?? undefined
  if ('rpc-graph-cache-duration' in input)
    result['caches.rpc-graph-cache-duration'] =
      input['rpc-graph-cache-duration'] != null
        ? `${input['rpc-graph-cache-duration']}m`
        : undefined

  // Autopilot
  if (input.autopilot) {
    if (input.autopilot.selection === 'disabled') {
      result['autopilot.active'] = false
    } else if (input.autopilot.selection === 'enabled') {
      const val = input.autopilot.value
      result['autopilot.active'] = true
      if (val) {
        if ('maxchannels' in val)
          result['autopilot.maxchannels'] = val.maxchannels ?? undefined
        if ('allocation' in val)
          result['autopilot.allocation'] =
            val.allocation != null ? val.allocation / 100 : undefined
        if ('min-channel-size' in val)
          result['autopilot.minchansize'] = val['min-channel-size'] ?? undefined
        if ('max-channel-size' in val)
          result['autopilot.maxchansize'] = val['max-channel-size'] ?? undefined
        if ('private' in val)
          result['autopilot.private'] = val.private ?? undefined
        if ('min-confirmations' in val)
          result['autopilot.minconfs'] = val['min-confirmations'] ?? undefined
        if ('confirmation-target' in val)
          result['autopilot.conftarget'] =
            val['confirmation-target'] ?? undefined
      }
    }
  }

  // Backend
  if ('bitcoind' in input) result['bitcoin.node'] = input.bitcoind

  // Watchtower Client — handled by action (writes to store + conf separately)
  if (input['wt-client']) {
    result['wtclient.active'] = input['wt-client'].selection === 'enabled'
  }

  return result
}

// ════════════════════════════════════════════════════════════════════════════
// File I/O
// ════════════════════════════════════════════════════════════════════════════

export function fromLndConf(text: string): Record<string, string[]> {
  const lines = text.trimEnd().split('\n')
  const dictionary = {} as Record<string, string[]>

  for (const line of lines) {
    // Split on the first '=' only, so values that themselves contain '=' — e.g.
    // the compound debuglevel form `info,BTWL=error` — survive the round-trip.
    const eq = line.indexOf('=')
    const trimmedKey = (eq === -1 ? line : line.slice(0, eq)).trim()
    if (
      trimmedKey.startsWith('#') ||
      trimmedKey.startsWith('[') ||
      trimmedKey === ''
    ) {
      continue
    }
    const trimmedValue = eq === -1 ? '' : line.slice(eq + 1).trim()

    if (!dictionary[trimmedKey]) {
      dictionary[trimmedKey] = []
    }

    dictionary[trimmedKey].push(trimmedValue)
  }

  const formattedDictionary = Object.fromEntries(
    Object.entries(dictionary).map(([k, v]) => {
      if (v.length === 1 && k !== 'alias') {
        let innerVal: string | number | boolean
        if (!isNaN(Number(v[0]))) {
          innerVal = Number(v[0])
        } else if (v[0] === 'true') {
          innerVal = true
        } else if (v[0] === 'false') {
          innerVal = false
        } else {
          innerVal = v[0]
        }
        return [k, innerVal]
      }
      return [k, v]
    }),
  )
  return formattedDictionary
}

function toLndConf(conf: LndConf): string {
  let lndConfStr = ''

  Object.entries(conf).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      for (const subValue of value) {
        lndConfStr += `${key}=${String(subValue)}\n`
      }
    } else if (value !== undefined) {
      lndConfStr += `${key}=${String(value)}\n`
    }
  })

  return lndConfStr
}

export const lndConfFile = FileHelper.raw(
  {
    base: sdk.volumes.main,
    subpath: '/lnd.conf',
  },
  (obj: LndConf) => toLndConf(obj),
  (str) => fromLndConf(str),
  (obj) => shape.parse(obj),
)
