/**
 * Exiting stops every AI that is still answering, so the user is asked first. `holds(event)` keeps
 * the app open when it returns true; the quit comes again by itself once the user confirms.
 */
export function createExitGuard({ busy, ask, quit }) {
  let allowed = false, asking = false;
  return {
    /** From now on nothing is asked: the system is shutting down, or an update restarts the app. */
    allow() { allowed = true; },
    holds(event) {
      if (allowed) return false;
      const work = busy();
      if (!work.length) return false;
      event.preventDefault();
      if (asking) return true;
      asking = true;
      Promise.resolve(ask(work)).catch(() => false).then((confirmed) => {
        asking = false;
        if (confirmed) { allowed = true; quit(); }
      });
      return true;
    },
  };
}
