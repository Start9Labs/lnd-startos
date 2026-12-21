import { daemons, SubContainer, T } from '@start9labs/start-sdk'
import {
  rpcCookieName,
  rpcHostId as btcRpcHostId,
  rpcPort as btcRpcPort,
  zmqHostId as btcZmqHostId,
  zmqPortBlock as btcZmqPortBlock,
  zmqPortTransaction as btcZmqPortTransaction,
} from 'bitcoin-core-startos/startos/utils'
import { setTimeout as delay } from 'node:timers/promises'
import { i18n } from './i18n'
import { gRPCPort, restPort } from './interfaces'
import { sdk } from './sdk'
import type { BackupFailure } from './fileModels/channel-backup-state.json'
import type { ChannelBackupJson } from './fileModels/channel-backup.json'

export const lndDataDir = '/root/.lnd'
export const bitcoindMnt = '/mnt/bitcoin'
export const mainVolumeHost = '/media/startos/volumes/main'

// For untrusted text passed as an i18n parameter: the SDK substitutes with
// String.replace, which reads `$&`, `$'` and `` $` `` in the value as patterns.
export const literal = (text: string) => text.replace(/\$/g, '$$$$')
// The watchtower *server* database (client sessions + their state-update
// backups), distinct from the wtclient db under data/graph. Deleted whenever
// the server is disabled — by the action and, as a backstop, by the migration.
export const watchtowerServerDir = `${mainVolumeHost}/data/watchtower`

/**
 * LND's own endpoints for its self-calls. Loopback rather than the bridge: the
 * bridge answers REST with the proxy's device cert, failing the `tls.cert` pin.
 */
export const selfRestUrl = `https://127.0.0.1:${restPort}`
export const selfGrpcHost = `127.0.0.1:${gRPCPort}`

/**
 * bitcoind connection settings for lnd.conf. Each address is its own `.const()`
 * on a single string, so main re-runs only when an address it uses actually
 * changes (bitcoind install/uninstall/port-change), not on a plain bitcoind
 * update. Replaces the static `bitcoind.startos` host.
 */
export const getBitcoindBundle = async (effects: T.Effects) => {
  const zmqAddr = (internalPort: number) =>
    sdk.host
      .getBridgeAddress(effects, {
        packageId: 'bitcoind',
        hostId: btcZmqHostId,
        internalPort,
      })
      .const()

  const rpchost = await sdk.host
    .getBridgeAddress(effects, {
      packageId: 'bitcoind',
      hostId: btcRpcHostId,
      internalPort: btcRpcPort,
      ssl: false,
    })
    .const()
  const block = await zmqAddr(btcZmqPortBlock)
  const tx = await zmqAddr(btcZmqPortTransaction)

  return {
    'bitcoin.node': 'bitcoind' as const,
    'bitcoind.rpchost': rpchost ?? undefined,
    'bitcoind.rpccookie': `${bitcoindMnt}/${rpcCookieName}`,
    'bitcoind.zmqpubrawblock': block ? `tcp://${block}` : undefined,
    'bitcoind.zmqpubrawtx': tx ? `tcp://${tx}` : undefined,
    'fee.url': undefined,
  }
}

export const neutrinoBundle = {
  'bitcoin.node': 'neutrino',
  'bitcoind.rpchost': undefined,
  'bitcoind.rpccookie': undefined,
  'bitcoind.zmqpubrawblock': undefined,
  'bitcoind.zmqpubrawtx': undefined,
  'fee.url': 'https://nodes.lightning.computer/fees/v1/btc-fee-estimates.json',
} as const

export const publicDir = '/mnt/public'

export const mainMounts = sdk.Mounts.of()
  .mountVolume({
    volume: sdk.volumes.main,
    subpath: null,
    mountpoint: lndDataDir,
    readonly: false,
  })
  .mountVolume({
    volume: sdk.volumes.public,
    subpath: null,
    mountpoint: publicDir,
    readonly: false,
  })

export type DecodedPayReq = {
  destination: string
  payment_hash: string
  num_satoshis: string
  num_msat: string
  timestamp: string
  expiry: string
  description: string
  description_hash: string
}

export async function decodePayReq(
  effects: T.Effects,
  invoice: string,
): Promise<DecodedPayReq> {
  return sdk.SubContainer.withTemp(
    effects,
    { imageId: 'lnd' },
    mainMounts,
    'decode-pay-invoice',
    async (subc) => {
      const decodeRes = await subc.exec([
        'lncli',
        `--rpcserver=${selfGrpcHost}`,
        'decodepayreq',
        invoice,
      ])
      if (decodeRes.exitCode !== 0 || typeof decodeRes.stdout !== 'string') {
        throw new Error(
          i18n('The invoice could not be decoded: ${error}', {
            error: literal(String(decodeRes.stderr).trim()),
          }),
        )
      }
      return JSON.parse(decodeRes.stdout) as DecodedPayReq
    },
  )
}

// Grants invoice and payment RPCs, never channel or node administration.
const paymentsRpcMethods = [
  '/lnrpc.Lightning/ChannelBalance',
  '/lnrpc.Lightning/AddInvoice',
  '/lnrpc.Lightning/LookupInvoice',
  '/lnrpc.Lightning/SubscribeInvoices',
  '/routerrpc.Router/SendPaymentV2',
  '/routerrpc.Router/TrackPaymentV2',
  '/invoicesrpc.Invoices/AddHoldInvoice',
  '/invoicesrpc.Invoices/SettleInvoice',
  '/invoicesrpc.Invoices/CancelInvoice',
] as const

// Keep this tier receive-only. LookupInvoice does not enforce per-app access.
const invoiceRpcMethods = [
  '/lnrpc.Lightning/AddInvoice',
  '/lnrpc.Lightning/LookupInvoice',
] as const

function exportTier(tier: string, stageMacaroon: (tempPath: string) => string) {
  const tempMacaroon = `${tier}/.macaroon`
  const tempCert = `${tier}/.tls.cert`
  return `mkdir -p ${tier}
rm -f ${tempMacaroon}
${stageMacaroon(tempMacaroon)}
mv ${tempMacaroon} ${tier}/${tier}.macaroon
cp ${lndDataDir}/tls.cert ${tempCert}
mv ${tempCert} ${tier}/tls.cert`
}

const bakeTier = (tier: string, methods: readonly string[]) => {
  const permissions = methods.map((method) => `uri:${method}`).join(' ')
  return exportTier(
    tier,
    (path) =>
      `timeout 25 lncli --rpcserver=${selfGrpcHost} bakemacaroon --save_to ${path} ${permissions}`,
  )
}

const copyTier = (tier: 'readonly' | 'admin') =>
  exportTier(
    tier,
    (path) =>
      `cp ${lndDataDir}/data/chain/bitcoin/mainnet/${tier}.macaroon ${path}`,
  )

export const exportCredentials = `set -e
cd ${publicDir}
${bakeTier('payments', paymentsRpcMethods)}
${copyTier('readonly')}
${copyTier('admin')}
${bakeTier('invoice', invoiceRpcMethods)}`

export type GetInfo = {
  identity_pubkey: string
  alias: string
  uris: string[]
  num_peers: number
  synced_to_chain: boolean
  synced_to_graph: boolean
}

export const seedGrid = (words: string[]) => {
  const width = Math.max(...words.map((w) => w.length))
  return Array.from({ length: Math.ceil(words.length / 4) }, (_, row) =>
    words
      .slice(row * 4, row * 4 + 4)
      .map(
        (w, i) => `${String(row * 4 + i + 1).padStart(2)}. ${w.padEnd(width)}`,
      )
      .join('  ')
      .trimEnd(),
  ).join('\n')
}

/** Resolves early on cancellation, including with an already-aborted signal. */
export async function sleep(ms: number, abort?: AbortSignal) {
  try {
    await delay(ms, undefined, { signal: abort })
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortError')) throw error
  }
}

/** A stop during spawn still terminates the spawned process. */
export async function runDaemonCommand<M extends T.SDKManifest>(
  effects: T.Effects,
  subcontainer: SubContainer<M>,
  options: daemons.ExecCommandOptions,
  abort: AbortSignal,
) {
  abort.throwIfAborted()
  const child = await daemons.runCommand<M>()(effects, subcontainer, options)
  const stop = () => void child.term().catch(() => {})
  abort.addEventListener('abort', stop, { once: true })
  try {
    if (abort.aborted) stop()
    await child.wait()
    return null
  } finally {
    abort.removeEventListener('abort', stop)
  }
}

export const channelBackupPath = `${lndDataDir}/data/chain/bitcoin/mainnet/channel.backup`
export const localRestoreBackupPath = `${lndDataDir}/channel.backup.startos-restore`
export const localRestoreBackupTempPath = `${localRestoreBackupPath}.tmp`
export const remoteRestoreDir = `${lndDataDir}/.channel-backup-restore`
export const unopenableChannelBackup =
  /unable to (decrypt|read nonce)|message authentication failed|unknown multi-version|unexpected EOF|payload size too small/i
export const undialableScbPeer =
  /unable to connect to peer ([0-9a-f]{66}) for SCB restore/
export const backupAgentScript = '/usr/local/bin/backup-agent.sh'
export const backupFolderDefault = 'lnd-channel-backups'

// On the subcontainer's own filesystem, never inside a package volume.
const volumeMountpoint = '/mnt/channel-backup-volume'

// The target must survive failure of the server's data drive.
function volumeGrantProblem(grant?: T.GrantedSharedVolume) {
  if (!grant) return 'ungranted'
  if (grant.readonly) return 'readonly'
  if (grant.kind === 'local') return 'datadrive'
  return null
}

export const volumeCapable = (volume: T.GrantedSharedVolume) =>
  volumeGrantProblem(volume) === null

/** Returns the agent's mount outcome for the specific saved volume ID. */
export async function mountVolumeTarget(
  effects: T.Effects,
  sub: {
    tryMountSharedVolume(options: {
      id: string
      mountpoint: string
      readonly: boolean
    }): Promise<T.SharedVolumeMountResult>
  },
  target: ChannelBackupJson['volume'] | undefined,
  grants: T.GrantedSharedVolume[],
  all = false,
): Promise<Record<string, string>> {
  if (!target?.volumeId || !(target.enabled || all)) return {}
  const { volumeId } = target
  const env = { VOLUME_ID: volumeId }
  const grantProblem = (catalog: T.GrantedSharedVolume[]) =>
    volumeGrantProblem(catalog.find((g) => g.id === volumeId))
  const problem = grantProblem(grants)
  if (problem) return { ...env, VOLUME_PROBLEM: problem }
  try {
    const mounted = await sub.tryMountSharedVolume({
      id: volumeId,
      mountpoint: volumeMountpoint,
      readonly: false,
    })
    return mounted.kind === 'unavailable'
      ? { ...env, VOLUME_PROBLEM: 'unavailable' }
      : { ...env, VOLUME_DIR: volumeMountpoint }
  } catch (error) {
    const changed = grantProblem(await sdk.getSharedVolumes(effects).once())
    if (!changed) throw error
    return { ...env, VOLUME_PROBLEM: changed }
  }
}

// rclone's nextcloud vendor refuses any address that does not end in
// /remote.php/dav/files/USER — the form neither Nextcloud's UI nor StartOS's
// Nextcloud interface shows.
export function nextcloudDavUrl(
  address: string,
  user: string,
  previousUser?: string,
): string {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error(i18n('Nextcloud: that is not a valid address.'))
  }
  if (!user) return address

  const existing = url.pathname.match(/^(.*\/dav\/files\/)([^/]+)(\/.*)?$/)
  if (existing) {
    let pathUser = ''
    try {
      pathUser = decodeURIComponent(existing[2])
    } catch {}
    if (previousUser && previousUser !== user && pathUser === previousUser) {
      url.pathname = `${existing[1]}${encodeURIComponent(user)}${existing[3] ?? '/'}`
      return url.toString()
    }
    return address
  }

  const base = url.pathname
    .replace(/\/+$/, '')
    .replace(
      /\/(remote\.php\/(dav(\/files)?|webdav)|index\.php.*|apps\/.*)$/,
      '',
    )
  return `${url.origin}${base}/remote.php/dav/files/${encodeURIComponent(user)}/`
}

export const channelBackupProviderName = (target: string) =>
  ({
    gdrive: i18n('Google Drive'),
    dropbox: i18n('Dropbox'),
    nextcloud: i18n('Nextcloud'),
    sftp: i18n('SFTP'),
    email: i18n('Email'),
    volume: i18n('Shared Volume'),
    agent: i18n('Continuous Backup'),
  })[target] ?? target

/** One sentence per failure record backup-agent.sh leaves in the state file. */
function describeFailure(f: BackupFailure): string {
  const target = channelBackupProviderName(f.target)
  const detail = literal(f.detail)
  switch (f.code) {
    case 'upload':
    case 'publish':
    case 'local':
      return i18n('${target}: upload failed: ${detail}', { target, detail })
    case 'check':
      return i18n('${target}: could not be checked: ${detail}', {
        target,
        detail,
      })
    case 'hostkey':
      return i18n(
        '${target}: no host key is recorded for this server. Save the SFTP target again to record it.',
        { target },
      )
    case 'hostkey-unverified':
      return i18n(
        '${target}: its host key has not been confirmed. Compare the fingerprint shown when the target was saved, then save it again with Host key verified turned on.',
        { target },
      )
    case 'timeout':
      return i18n(
        '${target}: not reached before the run ran out of time. The watcher retries on its own.',
        { target },
      )
    case 'signin':
      return f.target === 'gdrive'
        ? i18n(
            '${target}: Google refused the saved sign-in. Sign in again in Configure Continuous Backups. While the Google Cloud app is in Testing, Google ends every sign-in after 7 days; publishing the app stops that.',
            { target },
          )
        : i18n(
            '${target}: the saved sign-in was refused. Sign in again in Configure Continuous Backups.',
            { target },
          )
    case 'nocreds':
      return f.target === 'gdrive' || f.target === 'dropbox'
        ? i18n(
            '${target}: not signed in yet. Finish the sign-in in Configure Continuous Backups.',
            { target },
          )
        : i18n(
            '${target}: its saved settings are incomplete. Save it again in Configure Continuous Backups.',
            { target },
          )
    case 'ungranted':
      return i18n(
        '${target}: LND no longer has the chosen shared volume. Grant it again, or choose another in Configure Continuous Backups.',
        { target },
      )
    case 'readonly':
      return i18n(
        '${target}: LND has read-only access to the chosen shared volume. Grant it read and write access.',
        { target },
      )
    case 'datadrive':
      return i18n(
        "${target}: the chosen shared volume is on the server's own data drive. Choose one on an attached drive or a network share.",
        { target },
      )
    case 'unavailable':
      return i18n(
        '${target}: the drive or network share holding the chosen shared volume is not available. Reconnect it; the copy resumes on its own.',
        { target },
      )
    case 'volume-changed':
      return i18n(
        '${target}: the volume selection changed during the backup operation. Try again.',
        { target },
      )
    default:
      return `${target}: ${f.code} ${f.detail}`.trim()
  }
}

export const describeFailures = (failures: BackupFailure[]) =>
  failures.map(describeFailure).join(' ')

// Record the server's host keys. They are used only once the user has
// confirmed the fingerprints returned here.
export async function scanHostKeys(
  effects: T.Effects,
  host: string,
  port: string,
  label: string,
): Promise<{ knownHosts: string; fingerprints: string }> {
  return sdk.SubContainer.withTemp(
    effects,
    { imageId: 'lnd' },
    mainMounts,
    'keyscan',
    async (sub) => {
      const scan = await sub.exec(
        ['ssh-keyscan', '-T', '10', '-p', port, host],
        { timeout: 40_000 },
      )
      // Only whole key lines from a scan that finished: a cut-off run leaves
      // partial lines that ssh-keygen and rclone reject, or none at all.
      const lines = String(scan.stdout)
        .split('\n')
        .filter((l) => l && !l.startsWith('#'))
      const unreachable = i18n(
        '${label}: ${host} did not answer with a host key. Check the address and port, and that the server is reachable from here.',
        { label, host: literal(`${host}:${port}`) },
      )
      if (!lines.length) throw new Error(unreachable)
      if (
        scan.exitCode !== 0 ||
        !lines.every((l) =>
          /^\S+ (ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp(256|384|521)|sk-\S+) [A-Za-z0-9+/]+={0,2}$/.test(
            l,
          ),
        )
      )
        throw new Error(
          i18n(
            '${label}: the host key ${host} presented could not be read. Try again.',
            { label, host: literal(`${host}:${port}`) },
          ),
        )
      const knownHosts = lines.join('\n')
      const fp = await sub.exec(['ssh-keygen', '-lf', '-'], {
        input: knownHosts + '\n',
      })
      const fingerprints = String(fp.stdout)
        .split('\n')
        .filter((l) => l.trim())
      if (fp.exitCode !== 0 || fingerprints.length !== lines.length)
        throw new Error(
          i18n(
            '${label}: the host key ${host} presented could not be read. Try again.',
            { label, host: literal(`${host}:${port}`) },
          ),
        )
      return { knownHosts, fingerprints: fingerprints.join('\n') }
    },
  )
}
