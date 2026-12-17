const cameraToggleButton = document.querySelector("#camera-toggle");
const cameraPreview = document.querySelector("#camera-preview");
const cameraError = document.querySelector("#camera-error");
const previewCameraStatus = document.querySelector("#preview-camera-status");
const maximizeCameraButton = document.querySelector("#maximize-camera");
const operationStatus = document.querySelector("#operation-status");
const drawingCanvas = document.querySelector("#drawing-canvas");
const drawingContext = drawingCanvas.getContext("2d");
const cameraStage = document.querySelector(".camera-stage");
const colorSwatches = [...document.querySelectorAll("[data-color-option]")];
const customColorButton = document.querySelector("#custom-color-button");
const customColorPicker = document.querySelector("#custom-color-picker");
const brushSizeControl = document.querySelector("#brush-size-control");
const brushSizeTrack = document.querySelector("#brush-size-track");
const brushSizeThumb = document.querySelector("#brush-size-thumb");
const brushSizeValue = document.querySelector("#brush-size-value");

const visionModuleUrl =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs";
const visionWasmUrl =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const handModelUrl =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const maximumDetectionFps = 30;
const MIN_BRUSH_SIZE = 2;
const MAX_BRUSH_SIZE = 20;

// Joint-angle and reach thresholds use 3D landmark geometry, so hand pose does
// not depend on whether a finger points up, down, or sideways in the preview.
const FINGER_EXTENDED_PIP_ANGLE = 145;
const FINGER_EXTENDED_DIP_ANGLE = 135;
const FINGER_FOLDED_PIP_ANGLE = 130;
const FINGER_FOLDED_DIP_ANGLE = 120;
const FINGER_EXTENDED_REACH_RATIO = 1.25;
const FINGER_FOLDED_REACH_RATIO = 1.1;
const THUMB_FOLDED_PALM_RATIO = 0.72;
const GESTURE_CONFIRMATION_FRAMES = 2;
// Require a closed fist for 3 frames (~100 ms at 30 FPS) before erasing.
const ERASER_CONFIRMATION_FRAMES = 3;
// Eraser radius is 6% of the shorter drawing-canvas edge.
const ERASER_RADIUS_RATIO = 0.06;
const fingerJoints = {
  index: { mcp: 5, pip: 6, dip: 7, tip: 8 },
  middle: { mcp: 9, pip: 10, dip: 11, tip: 12 },
  ring: { mcp: 13, pip: 14, dip: 15, tip: 16 },
  little: { mcp: 17, pip: 18, dip: 19, tip: 20 },
};

let taskVision;
let taskVisionPromise;
let cameraStream;
let startAttempt = 0;
let trackingActive = false;
let videoFrameRequestId;
let animationFrameId;
let lastVideoTime = -1;
let lastDetectionTime = -Infinity;
let strokes = [];
let activeStroke = null;
let eraserCursor = null;
let pendingGesture = "ready";
let pendingGestureFrames = 0;
let brushSize = 6;
let brushPointerId = null;
let selectedColor = "#2457d6";
let selectedColorOption = "blue";
let latestHandResults;

cameraToggleButton.addEventListener("click", toggleCamera);
maximizeCameraButton.addEventListener("click", toggleCameraExpanded);
brushSizeTrack.addEventListener("pointerdown", handleBrushSizePointerDown);
brushSizeTrack.addEventListener("pointermove", handleBrushSizePointerMove);
brushSizeTrack.addEventListener("pointerup", handleBrushSizePointerEnd);
brushSizeTrack.addEventListener("pointercancel", handleBrushSizePointerEnd);
colorSwatches.forEach((swatch) => {
  swatch.addEventListener("click", () => {
    selectColor(swatch.dataset.colorOption);
    setOperationStatus("Selecting");
    if (swatch === customColorButton) {
      customColorPicker.click();
    }
  });
});
customColorPicker.addEventListener("input", () => {
  selectColor("custom");
  setOperationStatus("Selecting");
});
document.addEventListener("keydown", handleKeyboardShortcuts, true);
updateSelectedColorDisplay();
updateBrushSizeDisplay();

function toggleCamera() {
  if (cameraStream) {
    stopCamera();
    return;
  }

  startCamera();
}

function toggleCameraExpanded() {
  const isExpanded = !cameraStage.classList.contains("camera-stage--expanded");
  cameraStage.classList.toggle("camera-stage--expanded", isExpanded);
  document.body.classList.toggle("camera-expanded", isExpanded);
  maximizeCameraButton.setAttribute("aria-expanded", String(isExpanded));
  const label = isExpanded ? "Restore camera preview" : "Expand camera preview";
  maximizeCameraButton.setAttribute("aria-label", label);
  maximizeCameraButton.title = label;
  maximizeCameraButton.querySelector(".maximize-icon").hidden = isExpanded;
  maximizeCameraButton.querySelector(".restore-icon").hidden = !isExpanded;
}

function setPreviewStatus(message) {
  previewCameraStatus.textContent = message;
}

function selectColor(option) {
  let nextColor;
  if (option === "custom") {
    nextColor = customColorPicker.value;
  } else {
    const swatch = colorSwatches.find(
      (candidate) => candidate.dataset.colorOption === option,
    );
    if (!swatch) {
      throw new Error(`Unknown drawing color option: ${option}`);
    }
    nextColor = swatch.dataset.color;
  }

  if (selectedColorOption !== option || selectedColor !== nextColor) {
    selectedColorOption = option;
    selectedColor = nextColor;
    updateSelectedColorDisplay();
  }
}

function handleKeyboardShortcuts(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) {
    return;
  }

  const target = event.target;
  const isTextEditable =
    (target instanceof HTMLInputElement &&
      ["email", "password", "search", "tel", "text", "url"].includes(
        target.type,
      )) ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable;
  if (isTextEditable) {
    return;
  }

  const key = event.key.toLowerCase();
  if (key === "c") {
    event.preventDefault();
    clearDrawing();
    return;
  }
  if (key === "z") {
    event.preventDefault();
    undoLastStroke();
    return;
  }
  if (key === "q") {
    event.preventDefault();
    stopCamera();
    window.close();
    return;
  }
  if (key === "+" || key === "-") {
    event.preventDefault();
    setBrushSize(brushSize + (key === "+" ? 1 : -1));
    setOperationStatus("Ready");
    return;
  }

  if (
    target instanceof HTMLButtonElement &&
    (event.key === "Enter" || event.key === " ")
  ) {
    event.preventDefault();
  }
  if (target instanceof HTMLInputElement) {
    event.preventDefault();
  }
}

function setOperationStatus(message) {
  if (operationStatus.textContent !== message) {
    operationStatus.textContent = message;
  }
}

function setBrushSize(value) {
  const nextSize = Math.max(
    MIN_BRUSH_SIZE,
    Math.min(MAX_BRUSH_SIZE, Math.round(value)),
  );
  if (nextSize === brushSize) {
    return;
  }

  brushSize = nextSize;
  updateBrushSizeDisplay();
}

function updateBrushSizeDisplay() {
  const progress =
    ((MAX_BRUSH_SIZE - brushSize) / (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE)) * 100;
  brushSizeThumb.style.top = `${progress}%`;
  brushSizeValue.textContent = `${brushSize} px`;
  brushSizeTrack.setAttribute("aria-valuenow", String(brushSize));
  brushSizeTrack.setAttribute("aria-valuetext", `${brushSize} pixels`);
  brushSizeControl.setAttribute(
    "aria-label",
    `Brush size: ${brushSize} pixels. Move your index fingertip or use the two-finger selection pose over the vertical slider; press plus or minus to adjust by one pixel.`,
  );
}

function handleBrushSizePointerDown(event) {
  event.preventDefault();
  brushPointerId = event.pointerId;
  brushSizeTrack.setPointerCapture(event.pointerId);
  updateBrushSizeFromClientY(event.clientY);
}

function handleBrushSizePointerMove(event) {
  if (event.pointerId === brushPointerId) {
    updateBrushSizeFromClientY(event.clientY);
  }
}

function handleBrushSizePointerEnd(event) {
  if (event.pointerId === brushPointerId) {
    brushPointerId = null;
    setOperationStatus("Ready");
  }
}

function updateBrushSizeFromClientY(clientY) {
  const rect = brushSizeTrack.getBoundingClientRect();
  const progress = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
  setBrushSize(MIN_BRUSH_SIZE + progress * (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE));
  setOperationStatus("Selecting");
}

async function startCamera() {
  cameraError.hidden = true;
  cameraError.textContent = "";
  cameraToggleButton.disabled = true;
  setPreviewStatus("Starting");
  setOperationStatus("Ready");

  if (!navigator.mediaDevices?.getUserMedia) {
    showCameraError(
      "This browser cannot access a camera. Try a current browser on localhost or a secure (HTTPS) page.",
    );
    resetCameraToggleButton();
    return;
  }

  let stream;
  let previewStarted = false;
  const attempt = ++startAttempt;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: true,
    });

    if (attempt !== startAttempt) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    cameraStream = stream;
    cameraPreview.srcObject = stream;
    cameraToggleButton.textContent = "Stop";
    cameraToggleButton.setAttribute("aria-label", "Stop Camera");
    cameraToggleButton.disabled = false;
    setPreviewStatus("Live");
    await cameraPreview.play();
    previewStarted = true;
    if (attempt !== startAttempt) {
      return;
    }
    setOperationStatus("Ready");

    taskVision = await loadHandLandmarker();

    if (attempt !== startAttempt) {
      return;
    }

    setOperationStatus("Ready");
    startTracking();
  } catch (error) {
    if (attempt !== startAttempt) {
      return;
    }

    let message = getCameraErrorMessage(error);
    if (stream && !previewStarted) {
      message = `The camera started, but its preview could not play. Check browser camera permissions and try again. ${error.message}`;
    } else if (previewStarted) {
      message = `Hand tracking could not start. Check your internet connection and try again. ${error.message}`;
    }

    stopCamera();
    showCameraError(message);
  }
}

async function loadHandLandmarker() {
  if (taskVision) {
    return taskVision;
  }

  if (!taskVisionPromise) {
    taskVisionPromise = import(visionModuleUrl)
      .then(async ({ FilesetResolver, HandLandmarker, DrawingUtils }) => {
        const visionFiles = await FilesetResolver.forVisionTasks(visionWasmUrl);
        const handLandmarker = await HandLandmarker.createFromOptions(
          visionFiles,
          {
            baseOptions: { modelAssetPath: handModelUrl },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          },
        );
        const drawingUtils = new DrawingUtils(drawingContext);

        return { handLandmarker, HandLandmarker, drawingUtils };
      })
      .catch((error) => {
        taskVisionPromise = null;
        throw error;
      });
  }

  return taskVisionPromise;
}

function startTracking() {
  trackingActive = true;
  lastVideoTime = -1;
  lastDetectionTime = -Infinity;
  scheduleNextFrame();
}

function scheduleNextFrame() {
  if (!trackingActive) {
    return;
  }

  if (typeof cameraPreview.requestVideoFrameCallback === "function") {
    videoFrameRequestId = cameraPreview.requestVideoFrameCallback((now) => {
      videoFrameRequestId = undefined;
      processVideoFrame(now);
      scheduleNextFrame();
    });
    return;
  }

  animationFrameId = requestAnimationFrame((now) => {
    animationFrameId = undefined;
    processVideoFrame(now);
    scheduleNextFrame();
  });
}

function processVideoFrame(now) {
  if (
    !trackingActive ||
    cameraPreview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
    cameraPreview.currentTime === lastVideoTime ||
    now - lastDetectionTime < 1000 / maximumDetectionFps
  ) {
    return;
  }

  lastVideoTime = cameraPreview.currentTime;
  lastDetectionTime = now;
  resizeOverlay();

  try {
    const results = taskVision.handLandmarker.detectForVideo(cameraPreview, now);
    latestHandResults = results;
    updateDrawingGestures(results);
    renderDrawingCanvas();

  } catch (error) {
    stopCamera();
    setOperationStatus("Ready");
    showCameraError(
      `Hand tracking stopped unexpectedly. Reload the page and try again. ${error.message}`,
    );
  }
}

function resizeOverlay() {
  if (
    drawingCanvas.width !== cameraPreview.videoWidth ||
    drawingCanvas.height !== cameraPreview.videoHeight
  ) {
    drawingCanvas.width = cameraPreview.videoWidth;
    drawingCanvas.height = cameraPreview.videoHeight;
  }
}

function drawHands(results) {
  const { HandLandmarker, drawingUtils } = taskVision;
  const colors = ["#00e5ff", "#ffca45"];
  const handNames = ["First hand", "Second hand"];

  results.landmarks.forEach((landmarks, index) => {
    const color = colors[index];
    drawingUtils.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, {
      color,
      lineWidth: 4,
    });
    drawingUtils.drawLandmarks(landmarks, {
      color,
      fillColor: "#ffffff",
      lineWidth: 2,
      radius: 4,
    });

    const handedness =
      results.handednesses[index]?.[0]?.categoryName ?? "Unknown";
    drawHandLabel(
      `${handNames[index]} (${handedness})`,
      landmarks[0],
      color,
    );
  });
}

function drawHandLabel(text, wrist, color) {
  const padding = 6;
  drawingContext.font = "600 15px system-ui, sans-serif";
  const textWidth = drawingContext.measureText(text).width;
  const x = Math.max(
    padding,
    Math.min(
      wrist.x * drawingCanvas.width,
      drawingCanvas.width - textWidth - padding,
    ),
  );
  const y = Math.min(
    wrist.y * drawingCanvas.height + 24,
    drawingCanvas.height - 8,
  );

  drawingContext.fillStyle = "#172033";
  drawingContext.fillRect(
    x - padding,
    y - 18,
    textWidth + padding * 2,
    24,
  );
  drawingContext.fillStyle = color;
  // The canvas is mirrored with the video; counter-flip the glyphs to keep labels readable.
  drawingContext.save();
  drawingContext.translate(2 * x + textWidth, 0);
  drawingContext.scale(-1, 1);
  drawingContext.fillText(text, x, y);
  drawingContext.restore();
}

function updateDrawingGestures(results) {
  const hands = results.landmarks;
  eraserCursor = null;

  if (hands.length === 0) {
    activeStroke = null;
    resetGestureConfirmation();
    setOperationStatus("Ready");
    return;
  }

  const eraserHandIndex = hands.findIndex(
    (hand) => getHandGesture(hand) === "erase",
  );
  if (eraserHandIndex >= 0) {
    activeStroke = null;
    if (confirmGesture("erase", ERASER_CONFIRMATION_FRAMES)) {
      eraserCursor = mapToDrawingCanvas(getPalmCenter(hands[eraserHandIndex]));
      eraseNearCursor(eraserCursor);
    }
    setOperationStatus("Erasing");
    return;
  }

  const selectingHandIndex = hands.findIndex(
    (hand) => getHandGesture(hand) === "select",
  );
  if (selectingHandIndex >= 0) {
    activeStroke = null;
    if (confirmGesture("select", GESTURE_CONFIRMATION_FRAMES)) {
      const selectingHand = hands[selectingHandIndex];
      const indexTip = selectingHand[8];
      const middleTip = selectingHand[12];
      const pointer = {
        x: (indexTip.x + middleTip.x) / 2,
        y: (indexTip.y + middleTip.y) / 2,
      };
      const hoveredSwatch = getHoveredColorSwatch(pointer);
      if (hoveredSwatch) {
        selectColor(hoveredSwatch.dataset.colorOption);
      } else {
        const hoveredBrushSize = getBrushSizeAtLandmark(pointer);
        if (hoveredBrushSize !== null) {
          setBrushSize(hoveredBrushSize);
        }
      }
    }
    setOperationStatus("Selecting");
    return;
  }

  const drawingHand = hands[0];
  if (getHandGesture(drawingHand) !== "draw") {
    activeStroke = null;
    resetGestureConfirmation();
    setOperationStatus("Ready");
    return;
  }

  const indexTip = drawingHand[8];
  if (getHoveredColorSwatch(indexTip)) {
    activeStroke = null;
    resetGestureConfirmation();
    setOperationStatus("Ready");
    return;
  }

  const hoveredBrushSize = getBrushSizeAtLandmark(indexTip);
  if (hoveredBrushSize !== null) {
    activeStroke = null;
    resetGestureConfirmation();
    setBrushSize(hoveredBrushSize);
    setOperationStatus("Ready");
    return;
  }

  if (!confirmGesture("draw", GESTURE_CONFIRMATION_FRAMES)) {
    activeStroke = null;
    setOperationStatus("Ready");
    return;
  }

  if (!activeStroke) {
    activeStroke = {
      color: selectedColor,
      brushSize,
      paths: [[]],
    };
    strokes.push(activeStroke);
  }
  addDrawingPoint(mapToDrawingCanvas(indexTip));
  setOperationStatus("Drawing");
}

function addDrawingPoint(pointer) {
  if (!activeStroke) {
    return;
  }

  const path = activeStroke.paths[0];
  if (
    path.length === 0 ||
    canvasPointDistance(path[path.length - 1], pointer) >= 2
  ) {
    path.push(pointer);
  }
}

function confirmGesture(gesture, requiredFrames) {
  if (pendingGesture === gesture) {
    pendingGestureFrames = Math.min(requiredFrames, pendingGestureFrames + 1);
  } else {
    pendingGesture = gesture;
    pendingGestureFrames = 1;
  }

  return pendingGestureFrames >= requiredFrames;
}

function resetGestureConfirmation() {
  pendingGesture = "ready";
  pendingGestureFrames = 0;
}

function getHandGesture(landmarks) {
  if (landmarks.length < 21) {
    return "ready";
  }

  const thumb = getThumbPose(landmarks);
  const index = getFingerPose(landmarks, fingerJoints.index);
  const middle = getFingerPose(landmarks, fingerJoints.middle);
  const ring = getFingerPose(landmarks, fingerJoints.ring);
  const little = getFingerPose(landmarks, fingerJoints.little);
  const foldedOtherFingers = [ring, little].every((pose) => pose === "folded");

  if (
    [thumb, index, middle, ring, little].every((pose) => pose === "folded")
  ) {
    return "erase";
  }

  if (index === "extended" && middle === "extended" && foldedOtherFingers) {
    return thumb === "folded" ? "select" : "ready";
  }

  if (
    index === "extended" &&
    middle === "folded" &&
    ring === "folded" &&
    little === "folded"
  ) {
    return "draw";
  }

  return "ready";
}

function getFingerPose(landmarks, { mcp, pip, dip, tip }) {
  const firstSegmentLength = landmarkDistance3d(landmarks[mcp], landmarks[pip]);
  if (firstSegmentLength === 0) {
    return "uncertain";
  }

  const pipAngle = getJointAngleDegrees(
    landmarks[mcp],
    landmarks[pip],
    landmarks[dip],
  );
  const dipAngle = getJointAngleDegrees(
    landmarks[pip],
    landmarks[dip],
    landmarks[tip],
  );
  const reachRatio =
    landmarkDistance3d(landmarks[mcp], landmarks[tip]) / firstSegmentLength;

  if (
    pipAngle >= FINGER_EXTENDED_PIP_ANGLE &&
    dipAngle >= FINGER_EXTENDED_DIP_ANGLE &&
    reachRatio >= FINGER_EXTENDED_REACH_RATIO
  ) {
    return "extended";
  }

  if (
    pipAngle <= FINGER_FOLDED_PIP_ANGLE ||
    dipAngle <= FINGER_FOLDED_DIP_ANGLE ||
    reachRatio <= FINGER_FOLDED_REACH_RATIO
  ) {
    return "folded";
  }

  return "uncertain";
}

function getThumbPose(landmarks) {
  const firstSegmentLength = landmarkDistance3d(landmarks[1], landmarks[2]);
  const palmSize = landmarkDistance3d(landmarks[0], landmarks[9]);
  if (firstSegmentLength === 0 || palmSize === 0) {
    return "uncertain";
  }

  const mcpAngle = getJointAngleDegrees(landmarks[1], landmarks[2], landmarks[3]);
  const ipAngle = getJointAngleDegrees(landmarks[2], landmarks[3], landmarks[4]);
  const reachRatio =
    landmarkDistance3d(landmarks[2], landmarks[4]) / firstSegmentLength;
  const tipToPalm = landmarkDistance3d(landmarks[4], getPalmCenter(landmarks));

  if (
    mcpAngle >= FINGER_EXTENDED_PIP_ANGLE &&
    ipAngle >= FINGER_EXTENDED_DIP_ANGLE &&
    reachRatio >= FINGER_EXTENDED_REACH_RATIO &&
    tipToPalm > palmSize * THUMB_FOLDED_PALM_RATIO
  ) {
    return "extended";
  }

  if (
    mcpAngle <= FINGER_FOLDED_PIP_ANGLE ||
    ipAngle <= FINGER_FOLDED_DIP_ANGLE ||
    reachRatio <= FINGER_FOLDED_REACH_RATIO ||
    tipToPalm <= palmSize * THUMB_FOLDED_PALM_RATIO
  ) {
    return "folded";
  }

  return "uncertain";
}

function getJointAngleDegrees(first, joint, last) {
  const jointPosition = getLandmarkPosition(joint);
  const firstPosition = getLandmarkPosition(first);
  const lastPosition = getLandmarkPosition(last);
  const firstVector = {
    x: firstPosition.x - jointPosition.x,
    y: firstPosition.y - jointPosition.y,
    z: firstPosition.z - jointPosition.z,
  };
  const lastVector = {
    x: lastPosition.x - jointPosition.x,
    y: lastPosition.y - jointPosition.y,
    z: lastPosition.z - jointPosition.z,
  };
  const firstLength = Math.hypot(firstVector.x, firstVector.y, firstVector.z);
  const lastLength = Math.hypot(lastVector.x, lastVector.y, lastVector.z);
  if (firstLength === 0 || lastLength === 0) {
    return 0;
  }

  const dotProduct =
    firstVector.x * lastVector.x +
    firstVector.y * lastVector.y +
    firstVector.z * lastVector.z;
  const cosine = Math.max(-1, Math.min(1, dotProduct / (firstLength * lastLength)));
  return (Math.acos(cosine) * 180) / Math.PI;
}

function getLandmarkPosition(landmark) {
  const videoWidth = cameraPreview.videoWidth || 1;
  const videoHeight = cameraPreview.videoHeight || 1;
  return {
    x: landmark.x * videoWidth,
    y: landmark.y * videoHeight,
    z: (landmark.z ?? 0) * videoWidth,
  };
}

function landmarkDistance3d(first, second) {
  const firstPosition = getLandmarkPosition(first);
  const secondPosition = getLandmarkPosition(second);
  return Math.hypot(
    firstPosition.x - secondPosition.x,
    firstPosition.y - secondPosition.y,
    firstPosition.z - secondPosition.z,
  );
}

function getPalmCenter(landmarks) {
  const palmLandmarks = [0, 5, 9, 13, 17].map((index) => landmarks[index]);
  return palmLandmarks.reduce(
    (center, landmark) => ({
      x: center.x + landmark.x / palmLandmarks.length,
      y: center.y + landmark.y / palmLandmarks.length,
    }),
    { x: 0, y: 0 },
  );
}

function mapToDrawingCanvas(landmark) {
  // Normalized points remain aligned when the video or preview size changes.
  return { x: landmark.x, y: landmark.y };
}

function getHoveredColorSwatch(landmark) {
  const pointer = mapLandmarkToPreviewPoint(landmark);
  let closestSwatch = null;
  let closestDistance = Infinity;

  colorSwatches.forEach((swatch) => {
    const rect = swatch.getBoundingClientRect();
    const distance = Math.hypot(
      pointer.x - (rect.left + rect.width / 2),
      pointer.y - (rect.top + rect.height / 2),
    );
    const hitRadius = Math.max(10, Math.max(rect.width, rect.height) * 0.52);
    if (distance <= hitRadius && distance < closestDistance) {
      closestSwatch = swatch;
      closestDistance = distance;
    }
  });

  return closestSwatch;
}

function getBrushSizeAtLandmark(landmark) {
  const pointer = mapLandmarkToPreviewPoint(landmark);
  const controlRect = brushSizeControl.getBoundingClientRect();
  const rect = brushSizeTrack.getBoundingClientRect();
  const controlPadding = 10;
  if (
    pointer.x < controlRect.left - controlPadding ||
    pointer.x > controlRect.right + controlPadding ||
    pointer.y < controlRect.top - controlPadding ||
    pointer.y > controlRect.bottom + controlPadding
  ) {
    return null;
  }

  const trackPaddingX = Math.max(10, rect.width * 0.6);
  const trackPaddingY = 6;
  if (
    pointer.x < rect.left - trackPaddingX ||
    pointer.x > rect.right + trackPaddingX ||
    pointer.y < rect.top - trackPaddingY ||
    pointer.y > rect.bottom + trackPaddingY
  ) {
    return brushSize;
  }

  const progress = Math.max(
    0,
    Math.min(1, (rect.bottom - pointer.y) / rect.height),
  );
  return MIN_BRUSH_SIZE + progress * (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE);
}

function mapLandmarkToPreviewPoint(landmark) {
  const stageRect = cameraStage.getBoundingClientRect();
  const scale = Math.max(
    stageRect.width / cameraPreview.videoWidth,
    stageRect.height / cameraPreview.videoHeight,
  );
  const renderedWidth = cameraPreview.videoWidth * scale;
  const renderedHeight = cameraPreview.videoHeight * scale;
  const screenX =
    stageRect.left +
    renderedWidth * (1 - landmark.x) -
    (renderedWidth - stageRect.width) / 2;
  const screenY =
    stageRect.top +
    renderedHeight * landmark.y -
    (renderedHeight - stageRect.height) / 2;

  return { x: screenX, y: screenY };
}

function updateSelectedColorDisplay() {
  colorSwatches.forEach((swatch) => {
    swatch.setAttribute(
      "aria-pressed",
      String(swatch.dataset.colorOption === selectedColorOption),
    );
  });
  customColorButton.style.setProperty("--swatch-color", customColorPicker.value);
  customColorButton.style.setProperty("--selected-color", customColorPicker.value);
}

function eraseNearCursor(cursor) {
  const radius = Math.min(drawingCanvas.width, drawingCanvas.height) * ERASER_RADIUS_RATIO;
  const cursorPixels = toCanvasPixels(cursor);
  const updatedStrokes = [];

  strokes.forEach((stroke) => {
    const lineWidth = getDrawingLineWidth(stroke.brushSize);
    const remainingPaths = [];

    stroke.paths.forEach((path) => {
      if (path.length === 1) {
        if (pointDistance(cursorPixels, toCanvasPixels(path[0])) > radius + lineWidth / 2) {
          remainingPaths.push(path);
        }
        return;
      }

      let fragment = [];
      for (let index = 1; index < path.length; index += 1) {
        const start = path[index - 1];
        const end = path[index];
        if (
          distanceToSegment(
            cursorPixels,
            toCanvasPixels(start),
            toCanvasPixels(end),
          ) <=
          radius + lineWidth / 2
        ) {
          if (fragment.length > 0) {
            remainingPaths.push(fragment);
            fragment = [];
          }
        } else {
          if (fragment.length === 0) {
            fragment.push(start);
          }
          fragment.push(end);
        }
      }

      if (fragment.length > 0) {
        remainingPaths.push(fragment);
      }
    });

    if (remainingPaths.length > 0) {
      stroke.paths = remainingPaths;
      updatedStrokes.push(stroke);
    }
  });

  strokes = updatedStrokes;
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const projection =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point.x - start.x) * dx + (point.y - start.y) * dy) /
              lengthSquared,
          ),
        );
  return pointDistance(point, {
    x: start.x + projection * dx,
    y: start.y + projection * dy,
  });
}

function pointDistance(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function canvasPointDistance(first, second) {
  return Math.hypot(
    (first.x - second.x) * drawingCanvas.width,
    (first.y - second.y) * drawingCanvas.height,
  );
}

function toCanvasPixels(point) {
  return {
    x: point.x * drawingCanvas.width,
    y: point.y * drawingCanvas.height,
  };
}

function renderDrawingCanvas() {
  drawingContext.clearRect(0, 0, drawingCanvas.width, drawingCanvas.height);
  drawingContext.lineCap = "round";
  drawingContext.lineJoin = "round";

  strokes.forEach((stroke) => {
    drawingContext.strokeStyle = stroke.color;
    drawingContext.fillStyle = stroke.color;
    drawingContext.lineWidth = getDrawingLineWidth(stroke.brushSize);
    stroke.paths.forEach((path) => {
      if (path.length === 1) {
        const point = toCanvasPixels(path[0]);
        drawingContext.beginPath();
        drawingContext.arc(
          point.x,
          point.y,
          drawingContext.lineWidth / 2,
          0,
          Math.PI * 2,
        );
        drawingContext.fill();
        return;
      }

      if (path.length > 1) {
        const start = toCanvasPixels(path[0]);
        drawingContext.beginPath();
        drawingContext.moveTo(start.x, start.y);
        for (let index = 1; index < path.length; index += 1) {
          const point = toCanvasPixels(path[index]);
          drawingContext.lineTo(point.x, point.y);
        }
        drawingContext.stroke();
      }
    });
  });

  if (latestHandResults) {
    drawHands(latestHandResults);
  }

  if (eraserCursor) {
    const radius =
      Math.min(drawingCanvas.width, drawingCanvas.height) * ERASER_RADIUS_RATIO;
    const cursor = toCanvasPixels(eraserCursor);
    drawingContext.beginPath();
    drawingContext.arc(cursor.x, cursor.y, radius, 0, Math.PI * 2);
    drawingContext.fillStyle = "rgb(230 57 70 / 15%)";
    drawingContext.fill();
    drawingContext.setLineDash([6, 4]);
    drawingContext.lineWidth = 2;
    drawingContext.strokeStyle = "#e63946";
    drawingContext.stroke();
    drawingContext.setLineDash([]);
  }

}

function getDrawingLineWidth(brushSize) {
  const displayedWidth = drawingCanvas.getBoundingClientRect().width;
  return (brushSize * drawingCanvas.width) / (displayedWidth || drawingCanvas.width);
}

function undoLastStroke() {
  if (strokes.length === 0) {
    setOperationStatus("Ready");
    return;
  }

  strokes.pop();
  activeStroke = null;
  resetGestureConfirmation();
  renderDrawingCanvas();
  setOperationStatus("Ready");
}

function clearDrawing() {
  strokes = [];
  activeStroke = null;
  resetGestureConfirmation();
  renderDrawingCanvas();
  setOperationStatus("Ready");
}

function stopCamera() {
  startAttempt += 1;
  trackingActive = false;
  activeStroke = null;
  eraserCursor = null;
  resetGestureConfirmation();
  latestHandResults = undefined;

  if (
    videoFrameRequestId !== undefined &&
    typeof cameraPreview.cancelVideoFrameCallback === "function"
  ) {
    cameraPreview.cancelVideoFrameCallback(videoFrameRequestId);
    videoFrameRequestId = undefined;
  }
  if (animationFrameId !== undefined) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = undefined;
  }

  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = undefined;
  cameraPreview.pause();
  cameraPreview.srcObject = null;
  renderDrawingCanvas();
  resetCameraToggleButton();
  setPreviewStatus("Stopped");
  setOperationStatus("Ready");
}

function getCameraErrorMessage(error) {
  if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
    return "Camera access was denied. Allow camera permission in your browser settings, then try again.";
  }

  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
    return "No camera was found. Connect a camera and try again.";
  }

  if (error?.name === "NotReadableError" || error?.name === "TrackStartError") {
    return "The camera could not be started. It may be in use by another app.";
  }

  return "The camera could not be started. Check your camera connection and browser permissions, then try again.";
}

function showCameraError(message) {
  cameraError.textContent = message;
  cameraError.hidden = false;
  setPreviewStatus("Stopped");
  setOperationStatus("Ready");
}

function resetCameraToggleButton() {
  cameraToggleButton.disabled = false;
  cameraToggleButton.textContent = "Start";
  cameraToggleButton.setAttribute("aria-label", "Start Camera");
}
