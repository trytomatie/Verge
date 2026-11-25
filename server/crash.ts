// Last-resort handlers for errors nothing else caught (server/main.ts and desktop/main.ts install them): they log
// the error and write the save, so a crash loses at most the change that crashed.
//
// An uncaught exception stops the process (exit code 1) after the save: it escaped from somewhere unknown (a timer,
// a socket callback), so what it was doing may be half done. The game state itself only changes inside act(),
// which rolls back its own crashes, so the save written here is the last finished action. Whatever runs the server
// (the restart script, the DM) starts it again from that save.
// An unhandled promise rejection is logged and saved but the table keeps running: it is a promise someone forgot
// to catch (a request, a tunnel, a fetch), it can't leave a half-made change to the game behind, and stopping a
// live table for it would be worse than the error.

export function crashGuards(flush: () => boolean | void, exit: (code: number, err: unknown) => void = code => process.exit(code)) {
  let dying = false;
  const save = () => {
    try {
      if (flush() === false) console.error('[crash] the save could not be written (see above)');
    } catch (e) {
      console.error('[crash] the save could not be written:', e);
    }
  };
  return {
    exception(err: unknown) {
      console.error('[crash] uncaught exception, saving and stopping:', err);
      if (dying) return; // a second one while stopping
      dying = true;
      save();
      exit(1, err);
    },
    rejection(reason: unknown) {
      console.error('[crash] unhandled promise rejection (the table keeps running):', reason);
      save();
    },
  };
}

/** Installs crashGuards on this process. */
export function installCrashGuards(flush: () => boolean | void, exit?: (code: number, err: unknown) => void) {
  const g = crashGuards(flush, exit);
  process.on('uncaughtException', g.exception);
  process.on('unhandledRejection', g.rejection);
  return g;
}
