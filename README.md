# SnapSketch

SnapSketch is a browser-based hand-tracking drawing app with a dark neon theme.
MediaPipe Hand Landmarker detects up to two hands and displays their landmarks
over the live camera preview. Use an index-only pose to draw, point with the
index and middle fingers to select a color, and make a closed fist to erase
near the center of the hand.

## Features

- Live mirrored camera preview with an aligned drawing and landmark overlay.
- Real-time tracking for up to two hands.
- Index-finger drawing, two-finger color and brush-size selection, and closed-fist erasing.
- Red, blue, green, yellow, and custom colors; adjustable brush size.
- Camera start/stop and preview maximize/restore controls.
- **C** clears the drawing, **Z** undoes the last stroke, **+**/**-** changes brush size, and **Q** stops the camera and attempts to close the page.

## Technologies and dependencies

- HTML, CSS, and browser JavaScript; no framework or build step.
- MediaPipe Tasks Vision `0.10.21`, loaded at runtime from jsDelivr.
- MediaPipe WebAssembly runtime, also loaded from jsDelivr.
- Hand Landmarker model, loaded at runtime from Google Cloud Storage.
- Browser `getUserMedia` for webcam access.

The app has no backend, package manager dependencies, API keys, or credentials.
It needs an internet connection to retrieve the MediaPipe module, WebAssembly
files, and model. The static app files themselves load relative to the page, so
they work from a GitHub Pages repository subpath as well as a local server.

## What each file does

- `index.html` creates the video preview, transparent drawing/landmark overlay,
  floating color and brush-size controls, camera controls, and a small camera
  status and current-action label inside the preview.
- `style.css` provides the Palatino dark neon theme, layers and mirrors the
  video and overlay together, scales the desktop preview to fit the window, and
  keeps the controls usable on narrow screens.
- `app.js` loads MediaPipe Tasks Vision and the Hand Landmarker model when you
  start the camera. It detects up to two hands, displays their landmarks and
  handedness, draws continuously from the first hand's index fingertip, handles
  closed-fist erasing, selects colors with the two-finger pose, adjusts brush size
  with the index fingertip, and toggles the camera from the same
  **Start**/**Stop** button.

## Run it locally

1. Make sure you have a modern browser and an internet connection. The MediaPipe
   module is loaded from the CDN.
2. Open a terminal in this project folder.
3. Start a local web server:

   ```powershell
   py -m http.server 8000
   ```

   If `py` is not available, use `python -m http.server 8000` instead.
4. Open [http://localhost:8000](http://localhost:8000) in your browser.
5. Click **Start**, then allow camera access when the browser asks. The same
   button changes to **Stop** when the camera starts.
6. Use the small corner icon at the top-left of the preview to expand or restore
   the view; this does not stop tracking or clear your drawing.
7. Check the tiny bottom-left preview label for **Live** or **Stopped**; the
   current gesture action is shown at the bottom-right of the preview.
8. To draw, extend the index finger while folding the middle, ring, and little
   fingers. Move the index fingertip to draw; the thumb does not need to pinch.
9. To select a color, extend the index and middle fingers together while
   folding the thumb, ring, and little fingers. Point both fingertips over a
   color circle. Selection pauses drawing, and the selected circle is
   highlighted. The rainbow circle opens the custom color picker.
10. Use the same two-finger selection pose over the vertical brush-size track
    to adjust the size continuously; the top is larger and the current size is
    shown below it. You can also move the index fingertip over it or click/touch
    and drag the track. Press **+** or **-** to adjust the size by one pixel.
    Hovering over the track pauses drawing.
11. Fold all five fingers into a closed fist to erase near the center of that
    hand. Erasing begins after the fist is confirmed; follow the red circular
    eraser cursor. Make another gesture or relax your hand to stop erasing.
12. Press **C** to clear strokes, **Z** to undo the last stroke, and **+** or
    **-** to adjust the brush size by one pixel. Press **Q** to stop the camera
    and attempt to close the app; if the browser blocks closing the tab, close
    it manually.
13. Click **Stop** when you are finished.

After starting the camera, the drawing controls are gesture-driven. The browser
still requires a click on **Start** to request camera permission. Keyboard
controls are limited to **C**, **Z**, **Q**, **+**, and **-**.

## Deploy on GitHub Pages

SnapSketch is a static website and does not need a server-side runtime, build
command, or dependency installation.

1. Create a GitHub repository and add the project files to its root. Keep
   `index.html`, `app.js`, and `style.css` together in that root.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select the
   branch containing the project (commonly `main`) and the `/(root)` folder,
   then save.
4. After GitHub Pages finishes deploying, open the URL it displays. For a
   project repository it is usually
   `https://<your-github-username>.github.io/<repository-name>/`.

The page uses relative paths for `style.css` and `app.js`, so it does not assume
the site is hosted at the domain root. GitHub Pages serves the site over HTTPS;
current browsers allow webcam access on HTTPS after the user clicks **Start**
and grants camera permission. Hand tracking also requires access to the
external MediaPipe and model hosts listed above. No files have been uploaded
or published as part of these setup instructions.

The camera image and drawing overlay are mirrored together, so hand movement
matches what you see. The overlay canvas is sized to the video's frame and
stretches with the preview when the window is resized. Completed strokes stay
visible until you erase, undo, or clear them.

The finger-angle and reach thresholds, gesture confirmation time, and eraser
radius are documented in comments near the top of `app.js` so you can tune them.

Camera access generally requires a secure page. `localhost` counts as secure
for local development, so do not open `index.html` directly as a `file://` URL.
The MediaPipe library, WebAssembly files, and model are downloaded from their
CDN/hosted URLs, so an internet connection is needed the first time.

## If no hands appear

- If the preview status says **Live**, the camera is running. Move a hand fully
  into the preview, keep it reasonably close to the camera, and use bright,
  even lighting.
- Try one hand first, with your palm or fingers visible and not heavily
  obscured.
- Check that the browser is showing a live camera preview and that the correct
  camera is selected and not covered or being used by another app.
- Confirm your internet connection is available so the MediaPipe library,
  WebAssembly runtime, and model can load. If loading fails, check the browser
  developer console for a network or download error, then reload and retry.

To turn off the camera, click **Stop**. To stop the local web server,
focus its terminal and press **Ctrl+C**.
