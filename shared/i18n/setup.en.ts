// Setting up a table (the DM's first steps): the launcher's New campaign and Advanced box, the Getting started card,
// the scene editor, notes, the library, settings wording, the calendar and campaign backups.
export const setupEn: Record<string, string> = {
  // the Windows app's launcher (client/src/launcher)
  'setup.launch.new': '+ New campaign...',
  'setup.launch.name': 'Name of the new campaign',
  'setup.launch.namePh': 'e.g. The Sunken Keep',
  'setup.launch.nameNeeded': 'Give the campaign a name.',
  'setup.launch.create': 'Create',
  'setup.launch.cancel': 'Cancel',
  'setup.launch.empty': 'No campaigns yet. Name your first one to begin.',
  'setup.launch.scrollHint': 'More below',
  'setup.launch.advanced': 'Advanced',
  'setup.launch.portHint': 'Change the port only if another program already uses it.',
  // the Campaigns tab: reset / delete warnings, backups (client/src/dm/Campaigns.tsx)
  'setup.camp.idTip': 'Folder name: {id}',
  'setup.camp.resetWarn': 'Reset {name}? It starts over as it first was: the players, the characters\' levels, HP and items, the log, fights, notes and every change made while playing are replaced. The current save is kept as a backup that you can restore here.',
  'setup.camp.deleteWarn': 'Delete {name}? Its save, log and uploaded maps are removed for good. Export it first if you may want it back.',
  'setup.camp.resetDo': 'Reset it',
  'setup.camp.deleteDo': 'Delete for good',
  'setup.camp.cancel': 'Cancel',
  'setup.camp.resetDone': '{name} was reset. The old save is kept as a backup.',
  'setup.camp.backup': 'Backup from {time}',
  'setup.camp.restore': 'Restore',
  'setup.camp.restoreTip': 'Bring back the save from before the reset. The save you have now becomes the backup, so you can switch back.',
  'setup.camp.restoreActive': 'Open another campaign to restore it',
  'setup.camp.restored': '{name}: the backup is back',
};
