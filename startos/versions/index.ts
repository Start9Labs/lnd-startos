import { VersionGraph } from '@start9labs/start-sdk'
import { current } from './current'
import { v_0_21_1_beta_0 } from './v0.21.1-beta_0'
import { v_0_21_2_beta_5 } from './v0.21.2-beta_5'
import { v_0_21_3_beta_4 } from './v0.21.3-beta_4'
import { v_0_21_4_beta_1 } from './v0.21.4-beta_1'
import { v_0_21_6_beta_4 } from './v0.21.6-beta_4'
import { v_0_21_8_beta_6 } from './v0.21.8-beta_6'

export const versionGraph = VersionGraph.of({
  current,
  other: [
    v_0_21_1_beta_0,
    v_0_21_2_beta_5,
    v_0_21_3_beta_4,
    v_0_21_4_beta_1,
    v_0_21_6_beta_4,
    v_0_21_8_beta_6,
  ],
})
