const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const css = getComputedStyle(document.documentElement);
const INK = css.getPropertyValue("--ink").trim();

// ---------- dot canvases ----------

// Draws `values` (0 to 1, side x side) as dots and eases every dot to its new size.
function dotCanvas(canvas, side, color, { idle = 0, inset = 0, staggered = false } = {}) {
  const ctx = canvas.getContext("2d");
  const now = new Float32Array(side * side);
  let target = new Float32Array(side * side);
  let running = false;

  function paint() {
    const size = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    ctx.clearRect(0, 0, size, size);
    const cell = (size * (1 - 2 * inset)) / side;
    ctx.fillStyle = color;
    for (let i = 0; i < now.length; i++) {
      const row = Math.floor(i / side);
      const shift = staggered ? (row % 2 ? 0.25 : -0.25) : 0;
      const x = size * inset + ((i % side) + 0.5 + shift) * cell;
      const y = size * inset + (row + 0.5) * cell;
      const on = now[i] > 0.03;
      const r = on ? Math.max(idle, Math.sqrt(now[i]) * 0.6) : idle;
      if (!r) continue;
      ctx.globalAlpha = on ? 1 : 0.4;
      ctx.beginPath();
      ctx.arc(x, y, r * cell, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function step() {
    let moving = false;
    for (let i = 0; i < now.length; i++) {
      const gap = target[i] - now[i];
      if (Math.abs(gap) > 0.01) {
        now[i] += gap * 0.35;
        moving = true;
      } else now[i] = target[i];
    }
    paint();
    running = moving;
    if (moving) requestAnimationFrame(step);
  }

  function show(values) {
    target = values;
    if (calm.matches) {
      now.set(values);
      paint();
    } else if (!running) {
      running = true;
      requestAnimationFrame(step);
    }
  }

  new ResizeObserver(paint).observe(canvas);
  return { show };
}

// ---------- drawing ----------

const INK_SIZE = 280;
const DISC_SIDE = 46;
const disc = $("disc");
const discDots = dotCanvas(disc, DISC_SIDE, "#fff", { idle: 0.09, staggered: true });
const readDots = dotCanvas($("read"), 28, INK, { inset: 0.15 });

const ink = Object.assign(document.createElement("canvas"), { width: INK_SIZE, height: INK_SIZE });
const inkCtx = ink.getContext("2d");
const small = Object.assign(document.createElement("canvas"), { width: DISC_SIDE, height: DISC_SIDE });
const smallCtx = small.getContext("2d", { willReadFrequently: true });
smallCtx.imageSmoothingQuality = "high";

function wipeInk() {
  inkCtx.fillStyle = "#fff";
  inkCtx.fillRect(0, 0, INK_SIZE, INK_SIZE);
  inkCtx.strokeStyle = inkCtx.fillStyle = "#000";
  inkCtx.lineWidth = 21;
  inkCtx.lineCap = inkCtx.lineJoin = "round";
}

function showDrawing(source = ink) {
  smallCtx.drawImage(source, 0, 0, DISC_SIDE, DISC_SIDE);
  const { data } = smallCtx.getImageData(0, 0, DISC_SIDE, DISC_SIDE);
  discDots.show(Float32Array.from({ length: DISC_SIDE ** 2 }, (_, i) => 1 - data[i * 4] / 255));
}

// An uploaded photo is shown as the character the model found in it.
function showModelInput(values) {
  const tiny = Object.assign(document.createElement("canvas"), { width: 28, height: 28 });
  const pixels = new ImageData(28, 28);
  values.forEach((v, i) => pixels.data.set([255 - v, 255 - v, 255 - v, 255], i * 4));
  tiny.getContext("2d").putImageData(pixels, 0, 0);
  showDrawing(tiny);
}

let fresh = true; // the next stroke starts a new character
let last = null;
let timer = 0;

function point(event) {
  const box = disc.getBoundingClientRect();
  return [((event.clientX - box.left) / box.width) * INK_SIZE, ((event.clientY - box.top) / box.height) * INK_SIZE];
}

function strokeTo(next) {
  inkCtx.beginPath();
  inkCtx.moveTo(...last);
  inkCtx.lineTo(next[0] + 0.01, next[1]);
  inkCtx.stroke();
  last = next;
}

disc.addEventListener("pointerdown", (event) => {
  if (event.button) return;
  event.preventDefault();
  try { disc.setPointerCapture(event.pointerId); } catch {}
  clearTimeout(timer);
  request?.abort();
  if (fresh) wipeInk();
  fresh = false;
  last = point(event);
  strokeTo(last);
  showDrawing();
});
disc.addEventListener("pointermove", (event) => {
  if (!last) return;
  const events = event.getCoalescedEvents?.() ?? [];
  (events.length ? events : [event]).forEach((e) => strokeTo(point(e)));
  showDrawing();
});
for (const type of ["pointerup", "pointercancel"])
  disc.addEventListener(type, () => {
    if (!last) return;
    last = null;
    // Leave time to lift the pen between two strokes of one character
    timer = setTimeout(readInk, 320);
  });

const FACES = ["Arial", "Georgia", "'Courier New'", "Verdana", "'Times New Roman'"];
let face = 0;

function type(character) {
  clearTimeout(timer);
  wipeInk();
  inkCtx.font = `bold 190px ${FACES[face++ % FACES.length]}, sans-serif`;
  const m = inkCtx.measureText(character);
  inkCtx.fillText(
    character,
    (INK_SIZE - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2,
    (INK_SIZE + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
  );
  fresh = true;
  showDrawing();
  readInk();
}

function readInk() {
  ink.toBlob((blob) => read(new File([blob], "drawing.png", { type: "image/png" }), false), "image/png");
}

// ---------- asking the model ----------

let request = null;

async function read(file, isPhoto) {
  request?.abort();
  const mine = (request = new AbortController());
  const slow = setTimeout(() => mine === request && ($("detail").textContent = "Reading…"), 500);
  $("problem").textContent = "";
  try {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/predict", { method: "POST", body, signal: mine.signal });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.detail || "The model could not read that image. Try another one.");
    if (mine !== request || mine.signal.aborted) return;
    if (isPhoto) showModelInput(result.model_input);
    readDots.show(Float32Array.from(result.model_input, (v) => v / 255));
    showField(result.probabilities);
    showAnswer(result.top_predictions);
  } catch (error) {
    if (error.name === "AbortError") return;
    rest();
    $("problem").textContent = error instanceof TypeError ? "No connection to the model. Check your internet and try again." : error.message;
  } finally {
    clearTimeout(slow);
  }
}

const IDLE = { headline: $("headline").textContent, detail: $("detail").textContent.replace(/\s+/g, " ").trim() };
const percent = (p) => (p < 0.01 ? "under 1%" : `${Math.floor(p * 100)}%`);

function headline(...parts) {
  $("headline").replaceChildren(
    ...parts.flatMap(([text, big]) => [Object.assign(document.createElement("span"), { textContent: text, className: big ? "big" : "" }), " "]),
  );
}

function showAnswer(top) {
  const [first, second] = top;
  if (second.confidence > 0.2) {
    const letter = first.label.toLowerCase();
    const reason =
      letter !== second.label.toLowerCase()
        ? "It can’t tell these two apart here."
        : "cosuvwxz".includes(letter)
          ? "Same shape in both cases, and the model never sees size."
          : "Some fonts draw their small letters as capitals, so it learned both.";
    headline([first.label, true], ["or"], [second.label, true]);
    $("detail").textContent = reason;
  } else {
    headline([first.confidence < 0.6 ? "Maybe" : "That’s"], [first.label, true]);
    $("detail").textContent = `The model is ${percent(first.confidence)} sure.`;
  }
  showGuesses(top);
}

const rows = [0, 1, 2].map(() => {
  const row = document.createElement("li");
  row.innerHTML = '<b></b><span class="meter"><i></i></span><span class="value"></span>';
  $("guesses").append(row);
  return row;
});

function showGuesses(top) {
  rows.forEach((row, i) => {
    const guess = top[i];
    row.querySelector("b").textContent = guess?.label ?? "";
    row.querySelector("i").style.width = `${(guess?.confidence ?? 0) * 100}%`;
    row.querySelector(".value").textContent = guess ? percent(guess.confidence) : "";
  });
}

function rest() {
  $("headline").textContent = IDLE.headline;
  $("detail").textContent = IDLE.detail;
  readDots.show(new Float32Array(784));
  showField(new Array(94).fill(0));
  showGuesses([]);
}

function clear() {
  clearTimeout(timer);
  request?.abort();
  wipeInk();
  fresh = true;
  showDrawing();
  $("problem").textContent = "";
  $("file").value = "";
  rest();
}
$("clear").addEventListener("click", clear);

// ---------- photos ----------

// Hosts such as Vercel reject request bodies over 4.5 MB, and phone photos are often larger
async function shrinkLargeFile(file) {
  if (file.size <= 4 * 1024 * 1024) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  return new File([blob], "photo.jpg", { type: "image/jpeg" });
}

async function openPhoto(file) {
  if (!file) return;
  clear();
  if (!file.type.startsWith("image/")) {
    $("problem").textContent = "That file is not an image. Choose a PNG or JPG.";
    return;
  }
  read(await shrinkLargeFile(file), true);
}
$("file").addEventListener("change", (event) => openPhoto(event.target.files[0]));

const stage = document.querySelector(".stage");
addEventListener("dragover", (event) => {
  event.preventDefault();
  stage.classList.add("over");
});
addEventListener("dragleave", (event) => event.relatedTarget || stage.classList.remove("over"));
addEventListener("drop", (event) => {
  event.preventDefault();
  stage.classList.remove("over");
  openPhoto(event.dataTransfer.files[0]);
});

// ---------- the 94 characters ----------

const codes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));
const SYMBOLS = [...codes(33, 47), ...codes(58, 64), ...codes(91, 96), ...codes(123, 126)];
// Capitals sit right above their small letters, so a confused pair shows up as two dots in one column
const cells = [...codes(65, 90), ...codes(97, 122), ...codes(48, 57), ...SYMBOLS].map((character, i) => {
  const button = document.createElement("button");
  button.type = "button";
  button.tabIndex = i ? -1 : 0;
  button.setAttribute("aria-label", `Try ${character}`);
  button.append(Object.assign(document.createElement("span"), { textContent: character }));
  button.addEventListener("click", () => type(character));
  $("chars").append(button);
  return { button, index: character.charCodeAt(0) - 33 };
});

function showField(probabilities) {
  for (const { button, index } of cells) {
    const p = probabilities[index];
    button.style.setProperty("--p", p < 0.001 ? 0 : Math.sqrt(p).toFixed(3)); // dot area follows probability
    button.classList.toggle("sure", p > 0.15);
  }
}

$("chars").addEventListener("keydown", (event) => {
  const at = cells.findIndex((c) => c.button === document.activeElement);
  const columns = getComputedStyle($("chars")).gridTemplateColumns.split(" ").length;
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
  const next = move && cells[at + move];
  if (!next) return;
  event.preventDefault();
  cells[at].button.tabIndex = -1;
  next.button.tabIndex = 0;
  next.button.focus();
});

addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === "Escape") clear();
  else if (/^[!-~]$/.test(event.key)) {
    event.preventDefault();
    type(event.key);
  }
});

// ---------- start ----------

wipeInk();
showDrawing();
rest();
