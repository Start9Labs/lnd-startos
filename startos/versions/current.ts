import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.22.0-beta:0',
  releaseNotes: {
    en_US: `Updated LND to 0.22.0-beta.

- Faster on-chain wallet catch-up and lower memory use
- New channels always use anchor channels: peers without anchor support can no longer open channels with your node, and you can no longer open channels with them. Existing channels are unaffected
- Connected wallets and apps that still set fees in sat/byte get an error when opening or closing channels or sending on-chain; update them to a version that uses sat/vbyte
- Characters LND no longer accepts in a node alias, such as the zero-width joiners inside some emoji, are removed, and an alias longer than 32 bytes is shortened

[Full release notes](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    es_ES: `LND actualizado a 0.22.0-beta.

- Puesta al día de la billetera on-chain más rápida y con menos memoria
- Los canales nuevos siempre son canales anchor: los pares sin soporte anchor ya no pueden abrir canales con tu nodo, ni tú con ellos. Los canales existentes no se ven afectados
- Las billeteras y aplicaciones conectadas que aún fijan comisiones en sat/byte reciben un error al abrir o cerrar canales o al enviar on-chain; actualízalas a una versión que use sat/vbyte
- Los caracteres que LND ya no acepta en el alias del nodo, como los unificadores de ancho cero dentro de algunos emoji, se eliminan, y un alias de más de 32 bytes se acorta

[Notas de la versión completas](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    de_DE: `LND auf 0.22.0-beta aktualisiert.

- Schnelleres Aufholen der On-Chain-Wallet bei geringerem Speicherbedarf
- Neue Kanäle sind immer Anchor-Kanäle: Peers ohne Anchor-Unterstützung können keine Kanäle mehr mit deinem Node öffnen, und du keine mehr mit ihnen. Bestehende Kanäle sind nicht betroffen
- Verbundene Wallets und Apps, die Gebühren noch in sat/byte angeben, erhalten beim Öffnen oder Schließen von Kanälen oder beim On-Chain-Senden einen Fehler; aktualisiere sie auf eine Version, die sat/vbyte verwendet
- Zeichen, die LND im Node-Alias nicht mehr akzeptiert, etwa die Nullbreiten-Verbinder in manchen Emoji, werden entfernt, und ein Alias über 32 Byte wird gekürzt

[Vollständige Versionshinweise](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    pl_PL: `Zaktualizowano LND do 0.22.0-beta.

- Szybsze nadrabianie portfela on-chain przy mniejszym zużyciu pamięci
- Nowe kanały są zawsze kanałami anchor: węzły bez obsługi anchor nie mogą już otwierać kanałów z twoim węzłem, a ty z nimi. Istniejące kanały pozostają bez zmian
- Podłączone portfele i aplikacje, które wciąż podają opłaty w sat/byte, otrzymują błąd przy otwieraniu lub zamykaniu kanałów albo wysyłce on-chain; zaktualizuj je do wersji używającej sat/vbyte
- Znaki, których LND nie akceptuje już w aliasie węzła, np. łączniki zerowej szerokości w niektórych emoji, są usuwane, a alias dłuższy niż 32 bajty jest skracany

[Pełne informacje o wydaniu](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    fr_FR: `LND mis à jour vers 0.22.0-beta.

- Rattrapage du portefeuille on-chain plus rapide et moins gourmand en mémoire
- Les nouveaux canaux sont toujours des canaux anchor : les pairs sans prise en charge anchor ne peuvent plus ouvrir de canaux avec votre nœud, ni vous avec eux. Les canaux existants ne sont pas affectés
- Les portefeuilles et applications connectés qui fixent encore les frais en sat/byte reçoivent une erreur à l’ouverture ou la fermeture de canaux ou lors d’un envoi on-chain ; mettez-les à jour vers une version qui utilise sat/vbyte
- Les caractères que LND n’accepte plus dans l’alias du nœud, comme les liants sans chasse de certains emoji, sont supprimés, et un alias de plus de 32 octets est raccourci

[Notes de version complètes](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
