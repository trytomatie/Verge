// The DM's flow around the table: new campaigns, the empty map, inviting players, saving, the connection,
// the desktop app's controls on the DM screen, and the DM link page (/dm without the right key).
export const flowEn: Record<string, string> = {
  'camp.createOpens': 'Create opens the new campaign.',
  'camp.createMoves': 'Create opens the new campaign. The players online ({n}) move along.',
  'camp.createMoves.one': 'Create opens the new campaign. The player online moves along.',
  'camp.createdOpen': 'Created and opened: {name}',
  'flow.noMap': 'This scene has no map picture.',
  'flow.addMap': 'Add a map picture',
  // inviting (top bar popup and the Settings card)
  'flow.invite': 'Invite players',
  'flow.inviteSettings': 'The same card is in the settings tab.',
  'flow.copyInvite': 'Copy invite',
  'flow.copyInviteTip': 'The link and the table password as one text to paste in a chat',
  'flow.inviteText': 'Join my Verge table: {link}\nTable password: {password}',
  // saving
  'flow.saved': 'Saved',
  'flow.savedAt': 'Saved at {time}. Verge saves about a second after each change.',
  'flow.saveFailed': 'Not saved!',
  'flow.saveFailedTip': 'The save could not be written (disk full, or the file is held by another program). Verge keeps trying; the terminal or log says why.',
  // the connection to the table
  'flow.lost': 'Connection to the table lost',
  'flow.lostHint': 'Trying again… Your clicks do nothing until it is back. Check that Verge still runs and the network is on.',
  // the Windows app on the DM screen
  'flow.prepNote': "Preparing: players can't join yet",
  'flow.openPlayersTip': 'Verge saves and starts the table again for everyone (home network, internet link), without the curtain',
  'flow.opening': 'Opening…',
  'flow.tableTitle': 'Table',
  'flow.stopSure': 'Sure? Stop table',
  'flow.stopCancel': 'Keep it running',
  'flow.stopHint': 'Saves, stops the table (players are disconnected) and shows the launcher again.',
  // /dm without the right key (server/dmpage.ts)
  'dmpage.title': 'Verge: DM link',
  'dmpage.missing': 'This page needs the DM link',
  'dmpage.wrong': 'This DM link does not work',
  'dmpage.blocked': 'Too many wrong DM links. Wait a few minutes, then try again.',
  'dmpage.what': 'The DM screen opens with your own DM link: this address with ?key=... at the end. You find it here:',
  'dmpage.app': 'Verge app: click the Verge icon by the clock to open the DM screen, or right-click it and pick Copy DM link.',
  'dmpage.terminal': 'Verge started in a terminal: the line "DM:" printed at the start is the link.',
  'dmpage.config': 'The key itself is dmKey in verge.config.json in the Verge data folder. A new key makes old DM links stop working.',
  'dmpage.players': 'Playing, not running the game? Players need no DM link: open the player link and log in with the table password.',
  'dmpage.playerLogin': 'Player login',
};
