const $ = (id) => document.getElementById(id);

// ---------- the sheet ----------

const sheet = $("sheet");
const pen = sheet.getContext("2d");

function wipe() {
  pen.clearRect(0, 0, sheet.width, sheet.height);
  pen.fillStyle = pen.strokeStyle = "#191714";
  pen.lineCap = pen.lineJoin = "round";
  pen.lineWidth = Math.min(sheet.width, sheet.height) * 0.07;
}

new ResizeObserver(() => {
  const scale = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(sheet.clientWidth * scale);
  const height = Math.round(sheet.clientHeight * scale);
  if (!width || !height || (sheet.width === width && sheet.height === height)) return;
  const before = Object.assign(document.createElement("canvas"), { width: sheet.width, height: sheet.height });
  before.getContext("2d").drawImage(sheet, 0, 0);
  Object.assign(sheet, { width, height });
  wipe();
  if (!$("hint").hidden) return;
  const fit = Math.min(width / before.width, height / before.height);
  pen.drawImage(before, (width - before.width * fit) / 2, (height - before.height * fit) / 2, before.width * fit, before.height * fit);
}).observe(sheet);

function begin() {
  clearTimeout(timer);
  request?.abort();
  wipe();
  $("hint").hidden = true;
}

// Prints the photo on the yellow sheet. If the browser cannot open it, shows the pixels the model read.
function showPhoto(picture) {
  begin();
  const fit = Math.min((sheet.width * 0.8) / picture.width, (sheet.height * 0.56) / picture.height);
  const [width, height] = [picture.width * fit, picture.height * fit];
  pen.imageSmoothingEnabled = picture.width > 28;
  pen.filter = "grayscale(1)";
  pen.drawImage(picture, (sheet.width - width) / 2, (sheet.height - height) * 0.42, width, height);
  pen.filter = "none";
  fresh = true;
}

function pixels(values) {
  const image = new ImageData(28, 28);
  values.forEach((v, i) => image.data.set([25, 23, 20, v], i * 4));
  return image;
}

let fresh = true; // the next stroke starts a new character
let last = null;
let timer = 0;

function point(event) {
  const box = sheet.getBoundingClientRect();
  return [((event.clientX - box.left) / box.width) * sheet.width, ((event.clientY - box.top) / box.height) * sheet.height];
}

function strokeTo(next) {
  pen.beginPath();
  pen.moveTo(...last);
  pen.lineTo(next[0] + 0.01, next[1]);
  pen.stroke();
  last = next;
}

sheet.addEventListener("pointerdown", (event) => {
  if (event.button) return;
  event.preventDefault();
  try { sheet.setPointerCapture(event.pointerId); } catch {}
  if (fresh) begin();
  clearTimeout(timer);
  request?.abort();
  fresh = false;
  last = point(event);
  strokeTo(last);
});
sheet.addEventListener("pointermove", (event) => {
  if (!last) return;
  const events = event.getCoalescedEvents?.() ?? [];
  (events.length ? events : [event]).forEach((e) => strokeTo(point(e)));
});
for (const type of ["pointerup", "pointercancel"])
  sheet.addEventListener(type, () => {
    if (!last) return;
    last = null;
    // Leave time to lift the pen between two strokes of one character
    timer = setTimeout(readSheet, 320);
  });

async function type(character, face) {
  begin();
  fresh = true;
  const mine = (request = new AbortController());
  await document.fonts.load(`100px "${face}"`, character).catch(() => {});
  if (mine !== request || mine.signal.aborted) return;
  wipe();
  const fontOf = (size) => `${size}px "${face}", serif`;
  pen.font = fontOf(100);
  let m = pen.measureText(character);
  const size = Math.min(
    sheet.height * 0.72,
    (sheet.width * 80) / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
    (sheet.height * 56) / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
  );
  pen.font = fontOf(size);
  m = pen.measureText(character);
  pen.fillText(
    character,
    (sheet.width - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2,
    sheet.height * 0.44 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
  );
  readSheet();
}

function readSheet() {
  const flat = Object.assign(document.createElement("canvas"), { width: sheet.width, height: sheet.height });
  const ctx = flat.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(sheet, 0, 0);
  flat.toBlob((blob) => read(new File([blob], "drawing.png", { type: "image/png" })), "image/png");
}

// ---------- asking the model ----------

let request = null;

async function read(file, photo) {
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
    const seen = pixels(result.model_input);
    $("read").getContext("2d").putImageData(seen, 0, 0);
    if (photo === null) showPhoto(await createImageBitmap(seen));
    showCase(result);
    showAnswer(result.top_predictions);
  } catch (error) {
    if (error.name === "AbortError") return;
    rest();
    $("problem").textContent = error instanceof TypeError ? "No connection to the model. Check your internet and try again." : error.message;
  } finally {
    clearTimeout(slow);
  }
}

const IDLE = $("detail").textContent;
const percent = (p) => (p < 0.01 ? "under 1%" : `${Math.floor(p * 100)}%`);

// The first guess prints in pink. If the model is torn, the second prints over it in green.
function print(...characters) {
  pen.save();
  pen.font = '100px "Alfa Slab One", serif';
  const wide = Math.max(0.5, ...characters.map((c) => pen.measureText(c).width / 100));
  pen.restore();
  $("result").style.setProperty("--wide", wide.toFixed(3));
  ["pass-1", "pass-2"].forEach((id, i) => {
    const pass = $(id);
    pass.textContent = characters[i] ?? "";
    pass.classList.remove("run");
    void pass.offsetWidth; // restarts the animation
    pass.classList.add("run");
  });
}

function showAnswer(top) {
  const [first, second] = top;
  if (second.confidence > 0.2) {
    const letter = first.label.toLowerCase();
    print(first.label, second.label);
    $("verdict").textContent = `${first.label} or ${second.label}`;
    $("detail").textContent =
      letter !== second.label.toLowerCase()
        ? "It can’t tell these two apart here."
        : "cosuvwxz".includes(letter)
          ? "Same shape in both cases, and the model never sees size."
          : "Some fonts draw their small letters as capitals, so it learned both.";
  } else {
    print(first.label);
    $("verdict").textContent = `${first.confidence < 0.6 ? "Maybe" : "That’s"} ${first.label}`;
    $("detail").textContent = `The model is ${percent(first.confidence)} sure.`;
  }
  showGuesses(top);
  $("result").classList.add("answered");
}

const rows = [0, 1, 2].map(() => {
  const row = document.createElement("li");
  row.innerHTML = "<i></i><b></b><span></span>";
  $("guesses").append(row);
  return row;
});

function showGuesses(top) {
  rows.forEach((row, i) => {
    row.style.setProperty("--p", top[i]?.confidence ?? 0);
    row.querySelector("b").textContent = top[i]?.label ?? "";
    row.querySelector("span").textContent = top[i] ? percent(top[i].confidence) : "";
  });
}

function rest() {
  $("result").classList.remove("answered");
  $("verdict").textContent = "";
  $("detail").textContent = IDLE;
  $("read").getContext("2d").clearRect(0, 0, 28, 28);
  print();
  showCase(null);
  showGuesses([]);
}

function clear() {
  begin();
  fresh = true;
  $("hint").hidden = false;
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
  const picture = await createImageBitmap(file).catch(() => null);
  if (picture) showPhoto(picture);
  read(await shrinkLargeFile(file), picture);
}
$("file").addEventListener("change", (event) => openPhoto(event.target.files[0]));

addEventListener("dragover", (event) => {
  event.preventDefault();
  sheet.parentElement.classList.add("over");
});
addEventListener("dragleave", (event) => event.relatedTarget || sheet.parentElement.classList.remove("over"));
addEventListener("drop", (event) => {
  event.preventDefault();
  sheet.parentElement.classList.remove("over");
  openPhoto(event.dataTransfer.files[0]);
});

// ---------- the 94 characters ----------

const codes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));
const SYMBOLS = [...codes(33, 47), ...codes(58, 64), ...codes(91, 96), ...codes(123, 126)];
const FACES = [
  "Alfa Slab One", "Pacifico", "Anton", "Abril Fatface", "Righteous", "Lobster",
  "Limelight", "Chango", "Oleo Script", "Rye", "Shrikhand",
];

// Capitals sit right above their small letters, so a confused pair shows up in one column
const cells = [...codes(65, 90), ...codes(97, 122), ...codes(48, 57), ...SYMBOLS].map((character, i) => {
  const button = document.createElement("button");
  const glyph = Object.assign(document.createElement("span"), { textContent: character });
  const cell = { button, character, face: i % FACES.length, used: false };
  const dress = () => (glyph.style.fontFamily = `"${FACES[cell.face]}", serif`);
  button.type = "button";
  button.tabIndex = i ? -1 : 0;
  button.setAttribute("aria-label", `Try ${character}`);
  button.append(glyph);
  button.addEventListener("click", () => {
    if (cell.used) cell.face = (cell.face + 1) % FACES.length;
    cell.used = true;
    dress();
    type(character, FACES[cell.face]);
  });
  dress();
  $("chars").append(button);
  return cell;
});

// Each character fills up with ink as far as the model believes in it
function showCase(result) {
  const ranks = result?.top_predictions.map((guess) => guess.label) ?? [];
  for (const { button, character } of cells) {
    const p = result?.probabilities[character.charCodeAt(0) - 33] ?? 0;
    button.style.setProperty("--p", p < 0.01 ? 0 : p.toFixed(3));
    const rank = ranks.indexOf(character);
    if (rank >= 0) button.className = `rank-${rank + 1}`;
    else if (result) button.className = "";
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
    cells.find((cell) => cell.character === event.key).button.click();
  }
});

// ---------- start ----------

// Slightly uneven ink, like a real print
const grain = Object.assign(document.createElement("canvas"), { width: 160, height: 160 });
const speckle = new ImageData(160, 160);
for (let i = 3; i < speckle.data.length; i += 4) speckle.data[i] = Math.random() < 0.1 ? 150 : 255;
grain.getContext("2d").putImageData(speckle, 0, 0);
document.documentElement.style.setProperty("--grain", `url(${grain.toDataURL()})`);

wipe();
rest();
