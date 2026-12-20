/**
 * A small meeting point so feature modules can ask the app to do things
 * (rebuild the room, save, open the stage) without importing each other.
 * The entry module fills these in at startup.
 */
export const hub = {
  /** Rebuild cards from state and refresh the chips. */
  rebuild() {},
  /** The layout changed: rebuild, save it, and tell a connected peer. */
  layoutChanged() {},
  updatePulse() {},
  /** Apply the saved preferences to the page. */
  applyPrefs() {},
  /** Open the room. Pass true to start on the live camera. */
  openRoom() {},
  setFeedSource() {},
  /** The anchor to store with a place right now. */
  currentOrigin() {
    return { yaw0: 0, pitch0: 0, absolute: false };
  },
  /** Point the room the way the active place was saved, if the sensors can tell. */
  anchorToPlace() {},
  /** Cards to start from when no place is open. */
  baseLayout() {
    return null;
  },
};
