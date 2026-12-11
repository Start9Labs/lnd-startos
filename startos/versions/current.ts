import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.21.8-beta:10',
  releaseNotes: {
    en_US:
      'Pay Invoice asks you to tick that you decoded the invoice and confirmed its amount and destination before it sends. Stopping LND no longer waits on a health check that is still running, and its gRPC, peer and Watchtower ports are forwarded over TCP only. Continuous Backups can keep channel.backup on a StartOS shared volume, on an attached drive or a network share. The Continuous Backup health check only reports success for the saved target settings.',
    es_ES:
      'Pagar factura te pide marcar que has decodificado la factura y confirmado su importe y destino antes de enviar. Detener LND ya no espera a una comprobación de estado en curso, y sus puertos gRPC, de pares y Watchtower se reenvían solo por TCP. Las copias continuas pueden guardar channel.backup en un volumen compartido de StartOS, en una unidad conectada o un recurso de red. La comprobación de estado Copia continua solo indica que la copia se completó con la configuración guardada de los destinos.',
    de_DE:
      'Rechnung bezahlen verlangt vor dem Senden die Bestätigung, dass du die Rechnung dekodiert und Betrag und Ziel geprüft hast. Das Stoppen von LND wartet nicht mehr auf eine laufende Zustandsprüfung, und seine gRPC-, Peer- und Watchtower-Ports werden nur noch über TCP weitergeleitet. Kontinuierliche Backups können channel.backup auf einem freigegebenen StartOS-Volume ablegen, auf einem angeschlossenen Laufwerk oder einer Netzwerkfreigabe. Die Zustandsprüfung Kontinuierliches Backup meldet Erfolg nur für die gespeicherten Zieleinstellungen.',
    pl_PL:
      'Zapłać fakturę przed wysłaniem prosi o zaznaczenie, że faktura została zdekodowana, a jej kwota i miejsce docelowe potwierdzone. Zatrzymanie LND nie czeka już na trwającą kontrolę stanu, a jego porty gRPC, peer i Watchtower są przekierowywane wyłącznie przez TCP. Kopie ciągłe mogą przechowywać channel.backup na woluminie współdzielonym StartOS, na podłączonym dysku lub w udziale sieciowym. Kontrola stanu Kopia ciągła zgłasza powodzenie tylko dla zapisanych ustawień celów.',
    fr_FR:
      'Payer une facture vous demande de cocher que vous avez décodé la facture et confirmé son montant et sa destination avant l’envoi. L’arrêt de LND n’attend plus une vérification d’état en cours, et ses ports gRPC, pair et Watchtower sont transférés uniquement en TCP. Les sauvegardes continues peuvent conserver channel.backup sur un volume partagé StartOS, sur un disque connecté ou un partage réseau. La vérification d’état Sauvegarde continue ne signale une réussite que pour les réglages enregistrés des cibles.',
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
