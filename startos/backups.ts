import { startupFlagsJson } from './fileModels/startupFlags.json'
import { sdk } from './sdk'

export const { createBackup, restoreInit } = sdk.setupBackups(
  async ({ effects }) =>
    sdk.Backups.ofVolumes('main')
      .setOptions({
        exclude: [
          // StartOS 0.3.5's cleartext wallet password; the migrations delete it.
          'pwd.dat',
          // Holds nothing a restore needs — setPostRestore and seedFiles
          // recreate it with what restore requires, and needsSqliteMigration
          // decides from files on disk — while importPending can hold an
          // origin's password in cleartext, which must not ride into backups.
          'startup-flags.json',
          'data/graph',
          'data/chain/bitcoin/mainnet/channel.db',
          'data/chain/bitcoin/mainnet/sphinxreplay.db',
          'data/chain/bitcoin/mainnet/neutrino.db',
          'data/chain/bitcoin/mainnet/block_headers.bin',
          'data/chain/bitcoin/mainnet/reg_filter_headers.bin',
          'logs',
          // Copies the SDK sets aside of config files it couldn't parse.
          '*.unparseable-*',
          '.channel-backup-state.json',
          '.channel-backup-email.json',
          '.channel-backup.lock',
          'channel.backup.startos-restore',
          'channel.backup.startos-restore.tmp',
          '.channel-backup-restore',
          'unlock-status.json',
        ],
      })
      .setPostRestore(async (effects) => {
        // Drop any import the backup was carrying: its origin credentials are
        // stale, and re-running a copy against the origin is never what a
        // restore means — recovery goes through the SCB flow the restore flag
        // drives. Re-running Initialize Wallet is the way to migrate again.
        await startupFlagsJson.merge(effects, {
          restore: true,
          importPending: false,
        })
      }),
)
