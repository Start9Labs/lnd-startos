import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.21.8-beta:7',
  releaseNotes: {
    en_US:
      'Clients connecting to LND over gRPC or Watchtower from your LAN, .local, Tailscale, StartTunnel, or WAN can now reach the node while Clearnet VPN is active. Replies to inbound connections arriving on eth0 return symmetrically instead of leaving through the VPN tunnel, while outbound node traffic stays strictly behind the tunnel.',
    es_ES:
      'Los clientes que se conectan a LND por gRPC o Watchtower desde tu red local, .local, Tailscale, StartTunnel o WAN ahora pueden comunicarse con el nodo mientras la VPN de clearnet está activa. Las respuestas a las conexiones entrantes que llegan por eth0 regresan de forma simétrica en lugar de salir por el túnel VPN, mientras que el tráfico saliente del nodo permanece estrictamente detrás del túnel.',
    de_DE:
      'Clients, die sich über gRPC oder Watchtower aus deinem LAN, über .local, Tailscale, StartTunnel oder WAN mit LND verbinden, erreichen den Node jetzt auch bei aktiviertem Clearnet-VPN. Antworten auf eingehende Verbindungen über eth0 werden symmetrisch zurückgeleitet statt über den VPN-Tunnel, während ausgehender Node-Traffic strikt im Tunnel bleibt.',
    pl_PL:
      'Klienci łączący się z LND przez gRPC lub Watchtower z sieci LAN, .local, Tailscale, StartTunnel lub WAN mogą teraz łączyć się z węzłem przy aktywnym VPN clearnet. Odpowiedzi na połączenia przychodzące na eth0 wracają symetrycznie zamiast wychodzić przez tunel VPN, podczas gdy ruch wychodzący węzła pozostaje ściśle za tunelem.',
    fr_FR:
      'Les clients se connectant à LND via gRPC ou Watchtower depuis votre réseau local, .local, Tailscale, StartTunnel ou le WAN peuvent désormais joindre le nœud lorsque le VPN clearnet est actif. Les réponses aux connexions entrantes arrivant sur eth0 repartent de façon symétrique au lieu de passer par le tunnel VPN, tandis que le trafic sortant du nœud reste strictement dans le tunnel.',
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
