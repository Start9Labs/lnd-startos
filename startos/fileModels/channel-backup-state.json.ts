import { FileHelper, z } from '@start9labs/start-sdk'
import { sdk } from '../sdk'

export const backupFailureShape = z.looseObject({
  target: z.string(),
  code: z.string(),
  detail: z.string().catch(''),
})

export type BackupFailure = z.infer<typeof backupFailureShape>

const channelBackupStateShape = z.looseObject({
  attempt: z.number().int().nonnegative().catch(0),
  lastSuccess: z.number().nullable().catch(null),
  // Hex SHA-256 of the config bytes used in the successful run.
  lastSuccessConfigSha256: z.string().nullable().catch(null),
  // The same for the latest recorded run; null when it failed before reading them.
  lastAttemptConfigSha256: z.string().nullable().catch(null),
  failures: z.array(backupFailureShape).catch([]),
})

export const channelBackupStateJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: '/.channel-backup-state.json' },
  channelBackupStateShape,
)
