/**
 * Loads a page of the app afresh. Used at login and logout, where everything the router
 * remembers belongs to the previous visitor.
 */
export function loadPage(path: string) {
  window.location.assign(path);
}
