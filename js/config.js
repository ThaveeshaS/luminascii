// Default portrait geometry settings (safe to commit to GitHub).
// Coordinates are normalized fractions of the image: x (0..1 left->right), y (0..1 top->bottom).
//
// Quick calibration:
// 1. Open index.html and drop/upload your photo.
// 2. Press 'C' and click left eye, right eye, and chin.
// 3. Paste the copied settings into js/my-portrait.js (created by tools/embed-photo.js).

window.LUMINASCII_SETTINGS = {
  eyes: [
    { x: 0.41, y: 0.31, w: 0.085, h: 0.036 },
    { x: 0.58, y: 0.31, w: 0.085, h: 0.036 }
  ],
  face: { x: 0.495, y: 0.36, w: 0.185, h: 0.21 },
  wind: { x: 1, y: -0.18 },
  // Optional dark-clothing polygons so shoulders breathe instead of swaying like hair
  body: []
};

// Populated by js/my-portrait.js (git-ignored) when embedding a permanent portrait
window.LUMINASCII_SRC = "";
