import { buildInfoReady, locked } from "./widgets";

/**
 * Suppress the webview's built-in right-click menu (Reload, Inspect, Copy,
 * Save image, etc.) and secondary-click actions in customer builds.
 *
 * Build info is resolved asynchronously, so secondary clicks are blocked until
 * it arrives; editable builds then regain normal browser context menus.
 */
export function initCustomerBuildGuard() {
  if (typeof window === "undefined") return;

  const guarded = () => locked.value || !buildInfoReady.value;
  const options: AddEventListenerOptions = { capture: true };

  window.addEventListener(
    "contextmenu",
    (event) => {
      if (guarded()) event.preventDefault();
    },
    options,
  );

  window.addEventListener(
    "auxclick",
    (event: MouseEvent) => {
      if (guarded() && event.button !== 0) event.preventDefault();
    },
    options,
  );

  window.addEventListener(
    "mousedown",
    (event: MouseEvent) => {
      if (guarded() && event.button === 2) event.preventDefault();
    },
    options,
  );
}
