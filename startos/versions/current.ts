import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.21.8-beta:7',
  releaseNotes: {
    en_US:
      "With Clearnet VPN on, LND's gRPC and Watchtower interfaces are reachable from your local network, Tailscale and StartTunnel.",
    es_ES:
      'Con Clearnet VPN activado, las interfaces gRPC y Watchtower de LND son accesibles desde tu red local, Tailscale y StartTunnel.',
    de_DE:
      'Bei aktiviertem Clearnet VPN sind die gRPC- und Watchtower-Schnittstellen von LND aus deinem lokalen Netzwerk sowie über Tailscale und StartTunnel erreichbar.',
    pl_PL:
      'Gdy Clearnet VPN jest włączony, interfejsy gRPC i Watchtower w LND są dostępne z sieci lokalnej, Tailscale i StartTunnel.',
    fr_FR:
      'Lorsque Clearnet VPN est activé, les interfaces gRPC et Watchtower de LND sont accessibles depuis votre réseau local, Tailscale et StartTunnel.',
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
