import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.22.0-beta:1',
  releaseNotes: {
    en_US: `Updated LND to 0.22.0-beta. Back up LND before updating: this release changes the database, and downgrading to 0.21 is not supported.

- Faster on-chain wallet catch-up and lower memory use
- New channels always use anchor channels: peers without anchor support can no longer open channels with your node, and you can no longer open channels with them. Existing channels are unaffected
- Connected wallets and apps that still set fees in sat/byte get an error when opening or closing channels or sending on-chain; update them to a version that uses sat/vbyte
- Existing node aliases keep compound emoji. Null characters are replaced, and unquoted aliases longer than 32 bytes are shortened
- LND may reject an invoice you create if its description contains a line break or certain invisible characters, such as the joiners in compound emoji. Edit or omit the description
- Other services on this server can connect with a credential that can create and look up invoices but cannot spend

[Full release notes](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    es_ES: `LND actualizado a 0.22.0-beta. Haz una copia de seguridad de LND antes de actualizar: esta versión cambia la base de datos y no permite volver a la versión 0.21.

- Puesta al día de la billetera on-chain más rápida y con menos memoria
- Los canales nuevos siempre son canales anchor: los pares sin soporte anchor ya no pueden abrir canales con tu nodo, ni tú con ellos. Los canales existentes no se ven afectados
- Las billeteras y aplicaciones conectadas que aún fijan comisiones en sat/byte reciben un error al abrir o cerrar canales o al enviar on-chain; actualízalas a una versión que use sat/vbyte
- Los alias de nodo existentes conservan los emojis compuestos. Se reemplazan los caracteres nulos y se acortan los alias sin comillas de más de 32 bytes
- LND puede rechazar una factura que crees si su descripción contiene un salto de línea o ciertos caracteres invisibles, como los caracteres de unión de los emojis compuestos. Edita u omite la descripción
- Otros servicios de este servidor pueden conectarse con una credencial que permite crear y consultar facturas, pero no gastar

[Notas de la versión completas](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    de_DE: `LND auf 0.22.0-beta aktualisiert. Sichere LND vor dem Update: Diese Version ändert die Datenbank. Ein Downgrade auf 0.21 wird nicht unterstützt.

- Schnelleres Aufholen der On-Chain-Wallet bei geringerem Speicherbedarf
- Neue Kanäle sind immer Anchor-Kanäle: Peers ohne Anchor-Unterstützung können keine Kanäle mehr mit deinem Node öffnen, und du keine mehr mit ihnen. Bestehende Kanäle sind nicht betroffen
- Verbundene Wallets und Apps, die Gebühren noch in sat/byte angeben, erhalten beim Öffnen oder Schließen von Kanälen oder beim On-Chain-Senden einen Fehler; aktualisiere sie auf eine Version, die sat/vbyte verwendet
- Bestehende Node-Aliasse behalten zusammengesetzte Emojis. Nullzeichen werden ersetzt; Aliasse ohne Anführungszeichen werden auf 32 Byte gekürzt
- LND kann eine neue Rechnung ablehnen, wenn die Beschreibung einen Zeilenumbruch oder bestimmte unsichtbare Zeichen enthält, etwa Verbinder in zusammengesetzten Emojis. Ändere die Beschreibung oder lass sie weg
- Andere Dienste auf diesem Server können sich mit Zugangsdaten verbinden, die Rechnungen erstellen und abfragen, aber nichts ausgeben können

[Vollständige Versionshinweise](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    pl_PL: `Zaktualizowano LND do 0.22.0-beta. Zrób kopię zapasową LND przed aktualizacją: to wydanie zmienia bazę danych i nie obsługuje powrotu do wersji 0.21.

- Szybsze nadrabianie portfela on-chain przy mniejszym zużyciu pamięci
- Nowe kanały są zawsze kanałami anchor: węzły bez obsługi anchor nie mogą już otwierać kanałów z twoim węzłem, a ty z nimi. Istniejące kanały pozostają bez zmian
- Podłączone portfele i aplikacje, które wciąż podają opłaty w sat/byte, otrzymują błąd przy otwieraniu lub zamykaniu kanałów albo wysyłce on-chain; zaktualizuj je do wersji używającej sat/vbyte
- Dotychczasowe aliasy węzłów zachowują złożone emoji. Znaki null są zastępowane, a aliasy bez cudzysłowu dłuższe niż 32 bajty są skracane
- LND może odmówić utworzenia faktury, jeśli jej opis zawiera znak nowego wiersza lub niektóre znaki niewidoczne, takie jak łączniki w złożonych emoji. Zmień lub pomiń opis
- Inne usługi na tym serwerze mogą łączyć się za pomocą poświadczenia, które pozwala tworzyć i sprawdzać faktury, ale nie wydawać środków

[Pełne informacje o wydaniu](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
    fr_FR: `LND mis à jour vers 0.22.0-beta. Sauvegardez LND avant la mise à jour : cette version modifie la base de données et le retour à la version 0.21 n’est pas pris en charge.

- Rattrapage du portefeuille on-chain plus rapide et moins gourmand en mémoire
- Les nouveaux canaux sont toujours des canaux anchor : les pairs sans prise en charge anchor ne peuvent plus ouvrir de canaux avec votre nœud, ni vous avec eux. Les canaux existants ne sont pas affectés
- Les portefeuilles et applications connectés qui fixent encore les frais en sat/byte reçoivent une erreur à l’ouverture ou la fermeture de canaux ou lors d’un envoi on-chain ; mettez-les à jour vers une version qui utilise sat/vbyte
- Les alias de nœud existants conservent les émojis composés. Les caractères nuls sont remplacés et les alias sans guillemets de plus de 32 octets sont raccourcis
- LND peut refuser de créer une facture si sa description contient un saut de ligne ou certains caractères invisibles, comme les liants dans les émojis composés. Modifiez ou omettez la description
- Les autres services de ce serveur peuvent se connecter avec un identifiant qui permet de créer et de consulter des factures, mais pas de dépenser

[Notes de version complètes](https://github.com/lightningnetwork/lnd/blob/v0.22.0-beta/docs/release-notes/release-notes-0.22.0.md)`,
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
