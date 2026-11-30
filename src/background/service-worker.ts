// Service worker: opens the side panel when the toolbar icon is clicked.
// Later it will relay messages between content scripts and the side panel.

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('[DualShield] side panel setup failed', err));
