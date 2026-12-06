import { COLOR_MODES } from "@holiday-planner/shared";

/** The colour mode the user chose, as the class for <html>; undefined means: follow the device. */
export const chosenColorMode = (stored: string | null | undefined) =>
  COLOR_MODES.find((code) => code === stored);

/**
 * Script for the <head> of a page that follows the device: it sets the class "light" or "dark"
 * on <html> before the first paint, so the wrong mode never flashes, and again when the device
 * changes mode.
 */
export const followDeviceScript = `(function () {
  var dark = matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    document.documentElement.classList.toggle("dark", dark.matches);
    document.documentElement.classList.toggle("light", !dark.matches);
  }
  apply();
  dark.addEventListener("change", apply);
})();`;
