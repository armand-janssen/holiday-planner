// jsdom has no ResizeObserver. An open tooltip (Chakra's, through floating-ui) watches its
// trigger with one while it places itself; this one watches nothing, as jsdom lays nothing out.
// A test that needs one that reports a change stubs its own (leaflet-map.test.tsx).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// jsdom has DOMMatrix since 31.1, so Leaflet takes it for a browser with CSS transitions and animates its zoom and moves;
// jsdom runs no transitions. Leaflet's own switch keeps it at once at its end position, set with left and top.
Object.assign(globalThis, { L_DISABLE_3D: true });
