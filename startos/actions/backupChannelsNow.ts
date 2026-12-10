import { channelBackupStateJson } from '../fileModels/channel-backup-state.json'
import { channelBackupJson } from '../fileModels/channel-backup.json'
import { startupFlagsJson } from '../fileModels/startupFlags.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { needsSqliteMigration } from '../sqliteBackend'
import {
  backupAgentScript,
  describeFailures,
  literal,
  mainMounts,
  mountVolumeTarget,
} from '../utils'

export const backupChannelsNow = sdk.Action.withoutInput(
  'backup-channels-now',

  async ({ effects }) => ({
    name: i18n('Back Up Channels Now'),
    description: i18n(
      'Copy channel.backup to every enabled target right now, and report what each one said.',
    ),
    warning: i18n(
      'The copy of channel.backup on every enabled target is replaced with the current one.',
    ),
    allowedStatuses: 'only-running',
    group: i18n('Continuous Backups'),
    visibility: 'enabled',
  }),

  async ({ effects }) => {
    const flags = await startupFlagsJson.read().once()
    if (flags?.restore) {
      throw new Error(
        i18n(
          'A restore is in progress. channel.backup is not sent until it completes.',
        ),
      )
    }
    if (flags?.importPending || (await needsSqliteMigration())) {
      throw new Error(
        i18n(
          'Continuous backups are unavailable while LND is preparing imported data. Try again after LND starts normally.',
        ),
      )
    }
    const res = await sdk.SubContainer.withTemp(
      effects,
      { imageId: 'lnd' },
      mainMounts,
      'backup-channels-now',
      async (sub) =>
        sub.exec(['sh', backupAgentScript, '--once'], {
          timeout: 110_000,
          env: await mountVolumeTarget(
            effects,
            sub,
            (await channelBackupJson.read().once())?.volume,
            await sdk.getSharedVolumes(effects).once(),
          ),
        }),
    )
    const done = (message: string) => ({
      version: '1' as const,
      title: i18n('Continuous Backups'),
      message,
      result: null,
    })

    switch (res.exitCode) {
      case 0:
        return done(i18n('channel.backup was copied to every enabled target.'))
      case 3:
        return done(
          i18n(
            'There is no channel.backup to copy yet. LND writes it once it has caught up with the chain.',
          ),
        )
      case 4:
        throw new Error(
          i18n(
            'No backup target is enabled. Run Configure Continuous Backups first.',
          ),
        )
      case 5:
        throw new Error(
          i18n('A backup is already running. Try again in a moment.'),
        )
      case 6:
        throw new Error(
          i18n('The backup settings could not be read. Try again in a moment.'),
        )
      case 7:
        throw new Error(
          i18n(
            'LND has not reported its identity yet, which names the folder on each target. Try again in a moment.',
          ),
        )
    }

    const attemptText = String(res.stdout).trim().split('\n')[0]
    const attempt = /^\d+$/.test(attemptText) ? Number(attemptText) : null
    const state = await channelBackupStateJson.read().once()
    const failures =
      attempt !== null && state?.attempt === attempt
        ? state.failures
        : undefined
    const reason = failures?.length
      ? describeFailures(failures)
      : String(res.stderr).trim().split('\n').slice(-2).join(' ')
    throw new Error(
      i18n('Backup failed: ${reason}', {
        reason: literal(reason) || i18n('The target gave no reason'),
      }),
    )
  },
)
