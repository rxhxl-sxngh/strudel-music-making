/*
 * The off switch for everything offline.
 *
 * To turn it off, set this to false and release. The build then still puts a
 * sw.js at the same address, but one that deletes the stored files and removes
 * itself, so every browser goes back to loading the app from the network.
 *
 * Never delete sw.js from the build instead: browsers that already have the
 * worker would keep it, along with the version of the app it stored.
 */
export const OFFLINE = true;
