// Einen Tisch einrichten (die ersten Schritte der SL): Neue Kampagne und Erweitert im Startfenster, die Karte
// Erste Schritte, der Szenen-Editor, Notizen, die Bibliothek, Einstellungen, der Kalender und Kampagnen-Sicherungen.
export const setupDe: Record<string, string> = {
  // das Startfenster der Windows-App (client/src/launcher)
  'setup.launch.new': '+ Neue Kampagne...',
  'setup.launch.name': 'Name der neuen Kampagne',
  'setup.launch.namePh': 'z. B. Die versunkene Feste',
  'setup.launch.nameNeeded': 'Gib der Kampagne einen Namen.',
  'setup.launch.create': 'Erstellen',
  'setup.launch.cancel': 'Abbrechen',
  'setup.launch.empty': 'Noch keine Kampagnen. Gib deiner ersten einen Namen.',
  'setup.launch.scrollHint': 'Weitere darunter',
  'setup.launch.advanced': 'Erweitert',
  'setup.launch.portHint': 'Ändere den Port nur, wenn ein anderes Programm ihn schon nutzt.',
  // der Tab Kampagnen: Warnungen beim Zurücksetzen / Löschen, Sicherungen
  'setup.camp.idTip': 'Ordnername: {id}',
  'setup.camp.resetWarn': '{name} zurücksetzen? Die Kampagne beginnt wieder wie am Anfang: Spieler, Stufen, TP und Gegenstände der Charaktere, das Protokoll, Kämpfe, Notizen und alles, was beim Spielen geändert wurde, werden ersetzt. Der jetzige Spielstand bleibt als Sicherung, die du hier wiederherstellen kannst.',
  'setup.camp.deleteWarn': '{name} löschen? Spielstand, Protokoll und hochgeladene Karten sind dann endgültig weg. Exportiere die Kampagne vorher, falls du sie vielleicht zurück willst.',
  'setup.camp.resetDo': 'Zurücksetzen',
  'setup.camp.deleteDo': 'Endgültig löschen',
  'setup.camp.cancel': 'Abbrechen',
  'setup.camp.resetDone': '{name} wurde zurückgesetzt. Der alte Spielstand bleibt als Sicherung.',
  'setup.camp.backup': 'Sicherung vom {time}',
  'setup.camp.restore': 'Wiederherstellen',
  'setup.camp.restoreTip': 'Holt den Spielstand von vor dem Zurücksetzen zurück. Der jetzige wird zur Sicherung, du kannst also zurückwechseln.',
  'setup.camp.restoreActive': 'Öffne eine andere Kampagne, um sie wiederherzustellen',
  'setup.camp.restored': '{name}: die Sicherung ist zurück',
};
