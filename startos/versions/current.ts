import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.21.8-beta:8',
  releaseNotes: {
    en_US:
      'Requires StartOS 0.4.3 or newer. Pay Invoice asks you to tick that you decoded the invoice and confirmed its amount and destination before it sends. Stopping LND no longer waits on a health check that is still running, and its gRPC, peer and Watchtower ports are forwarded over TCP only.',
    es_ES:
      'Requiere StartOS 0.4.3 o posterior. Pagar factura te pide marcar que has decodificado la factura y confirmado su importe y destino antes de enviar. Detener LND ya no espera a una comprobación de estado en curso, y sus puertos gRPC, de pares y Watchtower se reenvían solo por TCP.',
    de_DE:
      'Erfordert StartOS 0.4.3 oder neuer. Rechnung bezahlen verlangt vor dem Senden die Bestätigung, dass du die Rechnung dekodiert und Betrag und Ziel geprüft hast. Das Stoppen von LND wartet nicht mehr auf eine laufende Zustandsprüfung, und seine gRPC-, Peer- und Watchtower-Ports werden nur noch über TCP weitergeleitet.',
    pl_PL:
      'Wymaga StartOS 0.4.3 lub nowszego. Zapłać fakturę przed wysłaniem prosi o zaznaczenie, że faktura została zdekodowana, a jej kwota i miejsce docelowe potwierdzone. Zatrzymanie LND nie czeka już na trwającą kontrolę stanu, a jego porty gRPC, peer i Watchtower są przekierowywane wyłącznie przez TCP.',
    fr_FR:
      'Nécessite StartOS 0.4.3 ou plus récent. Payer une facture vous demande de cocher que vous avez décodé la facture et confirmé son montant et sa destination avant l’envoi. L’arrêt de LND n’attend plus une vérification d’état en cours, et ses ports gRPC, pair et Watchtower sont transférés uniquement en TCP.',
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
