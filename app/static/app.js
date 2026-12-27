import { createCreature } from "./creature.js";
import { createPile } from "./pile.js";

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const INK = "#e6fff3";
const FACES = [
  "Alfa Slab One", "Pacifico", "Anton", "Abril Fatface", "Righteous", "Lobster",
  "Limelight", "Chango", "Oleo Script", "Rye", "Shrikhand",
];

const stage = $("stage");
const front = stage.getContext("2d");
const back = $("ground").getContext("2d");
const creature = createCreature($("body"), $("shadow"), calm);

// Same condition as in style.css: the text sits above Gulp instead of beside it
const stacked = matchMedia("(max-aspect-ratio: 1/1), (max-width: 519px)");
// By area, so turning a phone sideways does not make it a desktop
const small = () => innerWidth * innerHeight < 450_000;
const all = Array.from({ length: 94 }, (_, i) => ({ character: String.fromCharCode(33 + i), face: FACES[i % FACES.length] }));
// A phone has no room for all 94, so it gets letters and numbers. Drawing still covers the rest.
const pile = createPile(small() ? all.filter(({ character }) => /[A-Z0-9a-h?&]/.test(character)) : all);

// Answers take their shape from this font
const bodyFont = document.fonts.load('40px "Chango"', "Aa").catch(() => {});

// ---------- layout ----------

const MAX_PIXELS = 8_300_000; // a full 4K canvas. Two of them on a 5K screen would eat memory for nothing
let w = 1, h = 1;
let resized = false;
function resize() {
  [w, h] = [stage.clientWidth, stage.clientHeight];
  const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (w * h)));
  for (const ctx of [front, back]) {
    Object.assign(ctx.canvas, { width: Math.round(w * scale), height: Math.round(h * scale) });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  const floor = h * (stacked.matches ? 0.79 : 0.8);
  const size = stacked.matches ? Math.min(w * 0.98, h * 0.5) : Math.min(w * 0.52, h * 0.86);
  creature.resize({ size, x: (stacked.matches ? w * 0.5 : w * 0.68) - size / 2, y: floor - size * 0.76 });
  pile.resize(w, h);
}

// ---------- things in the air ----------

let flyer = null; // what is on its way to the mouth
let drops = []; // splashes of ink

function splash(count, force) {
  if (calm.matches) return;
  const { x, y, size } = creature.box;
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    drops.push({
      x: x + size * (0.5 + Math.cos(angle) * 0.24), y: y + size * (0.45 + Math.sin(angle) * 0.24),
      vx: Math.cos(angle) * force * (0.5 + Math.random()), vy: Math.sin(angle) * force * (0.5 + Math.random()) - force * 0.6,
      r: size * (0.008 + Math.random() * 0.018),
    });
  }
}

const whole = (image) => ({ image, left: 0, top: 0, width: image.width, height: image.height });

function fly(sprite, { x, y, width, height, angle = 0 }) {
  if (calm.matches) return Promise.resolve();
  return new Promise((done) => {
    flyer?.done();
    flyer = { sprite, x, y, width, height, angle: Math.atan2(Math.sin(angle), Math.cos(angle)), t: 0, time: 0.5, done };
  });
}

// ---------- feeding ----------

let turn = 0; // goes up with every meal, so an old answer never overwrites a new one
let request = null;
let restless = 0;

function reset() {
  request?.abort();
  clearInterval(restless);
  clearTimeout(restless);
  creature.belly(null);
  creature.chew(false);
  creature.drop();
  return ++turn;
}

// `picture` is a promise of the image file to read, `truth` is the character if we know it
async function feed(picture, flight, truth) {
  const mine = reset();
  creature.open(1);
  const answer = Promise.all([picture.then(ask), bodyFont]).then(([result]) => result).then((result) => ({ result }), (error) => ({ error }));
  await flight();
  if (mine !== turn) return;
  creature.open(0);
  creature.kick(-3.6, 0.9);
  creature.chew(true);
  say("Mmm.", "Chewing it down to 28 by 28 pixels.");
  const swallowed = performance.now();
  const { result, error } = await answer;
  if (mine !== turn || error?.name === "AbortError") return;
  if (error) {
    creature.chew(false);
    creature.kick(4, 1);
    say("Yuck.", error instanceof TypeError ? "I can’t reach the model. Check your internet and feed me again." : error.message);
    return;
  }
  creature.belly(result.model_input);
  const [first, second] = result.top_predictions;
  await Promise.all([
    creature.prepare(first.label, isTorn(second) ? second.label : undefined),
    // Long enough to see what the model sees
    wait(calm.matches ? 0 : Math.max(750, 1250 - (performance.now() - swallowed))),
  ]);
  if (mine !== turn) return;
  creature.chew(false);
  creature.belly(null);
  answerWith(result.top_predictions, truth);
}

async function ask(file) {
  const mine = (request = new AbortController());
  const body = new FormData();
  body.append("file", file);
  const response = await fetch("/predict", { method: "POST", body, signal: mine.signal });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.detail || "I could not read that image. Try another one.");
  return result;
}

const percent = (p) => (p < 0.01 ? "under 1%" : `${Math.min(99, Math.floor(p * 100))}%`);

const isTorn = (second) => second.confidence > 0.2;

function answerWith(top, truth) {
  const [first, second] = top;
  const torn = isTorn(second);
  creature.letter(first.label, torn ? second.label : undefined);
  splash(16, 420);
  if (torn) {
    say(`${first.label} or ${second.label}?`, tornBetween(first.label, second.label), top);
    // Spends as long in each shape as the model believes in it
    if (!calm.matches) {
      const share = first.confidence / (first.confidence + second.confidence);
      let on = 0;
      const next = () => {
        on = 1 - on;
        const guess = on ? second : first;
        creature.letter(guess.label, on ? first.label : second.label);
        restless = setTimeout(next, 2600 * (on ? 1 - share : share));
      };
      restless = setTimeout(next, 2600 * share);
    }
  } else {
    const sure = `I’m ${percent(first.confidence)} sure.`;
    const wrong = truth && truth !== first.label;
    say(`${first.confidence < 0.6 ? "Maybe" : "That’s"} ${first.label}`, wrong ? `${sure} It was ${truth}, so I got that one wrong.` : sure, top);
  }
}

function tornBetween(a, b) {
  const letter = a.toLowerCase();
  if (letter !== b.toLowerCase()) return "They taste the same to me here.";
  return "cosuvwxz".includes(letter)
    ? "Same shape in both sizes, and I never see how big it was."
    : "Some fonts draw their small letters as capitals, so I learned both.";
}

const rows = [0, 1, 2].map(() => {
  const row = document.createElement("li");
  row.innerHTML = "<b></b><i></i><span></span>";
  $("guesses").append(row);
  return row;
});

function say(headline, detail, top) {
  $("headline").textContent = headline;
  $("detail").textContent = detail;
  $("guesses").hidden = !top;
  top?.forEach(({ label, confidence }, i) => {
    rows[i].querySelector("b").textContent = label;
    rows[i].querySelector("span").textContent = percent(confidence);
    rows[i].style.setProperty("--p", confidence);
  });
}

// ---------- food: a character from the heap ----------

const plate = (width, height, draw) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = ctx.strokeStyle = "#000";
  draw(ctx);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(new File([blob], "character.png", { type: "image/png" }))));
};

function eat(body) {
  const { x, y, angle, r } = body;
  Object.assign(body, { away: true, held: false });
  pile.wake();
  const picture = plate(400, 400, (ctx) => {
    ctx.font = `220px "${body.face}", serif`;
    const m = ctx.measureText(body.character);
    ctx.fillText(
      body.character,
      (400 - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2,
      (400 + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
    );
  });
  feed(picture, () => fly(body.sprite, { x, y, width: r * 3.4, height: r * 3.4, angle }), body.character);
  if (pile.bodies.includes(body)) setTimeout(() => pile.rain(body), 2600);
}

// ---------- food: a drawing ----------

let strokes = [];
let pen = null;
let lifted = 0;
const penWidth = () => (small() ? 21 : 27);

function trace(ctx, width, dx = 0, dy = 0) {
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = "round";
  for (const stroke of strokes) {
    ctx.beginPath();
    ctx.moveTo(stroke[0][0] - dx, stroke[0][1] - dy);
    for (const [x, y] of stroke) ctx.lineTo(x - dx + 0.01, y - dy);
    ctx.stroke();
  }
}

function eatDrawing() {
  const xs = strokes.flat().map(([x]) => x), ys = strokes.flat().map(([, y]) => y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - left, Math.max(...ys) - top];
  // Printed characters have strokes about a tenth of their height
  const width = Math.max(penWidth(), Math.max(w, h) * 0.1);
  const picture = plate(Math.ceil(w + width * 3), Math.ceil(h + width * 3), (ctx) => trace(ctx, width, left - width * 1.5, top - width * 1.5));
  const edge = penWidth();
  const sprite = Object.assign(document.createElement("canvas"), { width: Math.ceil(w + edge * 2), height: Math.ceil(h + edge * 2) });
  const ctx = sprite.getContext("2d");
  ctx.strokeStyle = INK;
  trace(ctx, edge, left - edge, top - edge);
  strokes = [];
  feed(picture, () => fly(whole(sprite), { x: left + w / 2, y: top + h / 2, width: sprite.width, height: sprite.height }));
}

// ---------- food: a photo ----------

// Phone photos are often 12 megapixels. The model reads 28 by 28, and hosts such as Vercel
// reject request bodies over 4.5 MB, so a smaller copy is sent
async function preparePhoto(file) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return { file };
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 4 * 1024 * 1024) return { file, image: bitmap };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  return { file: new File([blob], "photo.jpg", { type: "image/jpeg" }), image: canvas };
}

async function eatPhoto(file, x = w * 0.25, y = h * 0.6) {
  if (!file) return;
  touched = true;
  if (!file.type.startsWith("image/")) {
    reset();
    say("Not food.", "That file is not an image. Give me a PNG or JPG.");
    return;
  }
  const photo = await preparePhoto(file), { image } = photo;
  const fit = image ? Math.min(260 / image.width, 260 / image.height, (Math.min(w, h) * 0.6) / Math.max(image.width, image.height)) : 1;
  feed(Promise.resolve(photo.file), () => (image ? fly(whole(image), { x, y, width: image.width * fit, height: image.height * fit }) : Promise.resolve()));
}
$("file").addEventListener("change", (event) => {
  eatPhoto(event.target.files[0]);
  event.target.value = "";
});
addEventListener("dragover", (event) => {
  event.preventDefault();
  creature.open(1);
  creature.look([event.clientX, event.clientY]);
});
addEventListener("dragleave", (event) => event.relatedTarget || creature.open(0));
addEventListener("drop", (event) => {
  event.preventDefault();
  creature.open(0);
  eatPhoto(event.dataTransfer.files[0], event.clientX, event.clientY);
});

// ---------- hands ----------

let touched = false;
let held = null;
let look = null;

const nearMouth = ([x, y]) => {
  const [mx, my] = creature.mouthAt;
  return Math.hypot(x - mx, y - my) < creature.box.size * 0.25;
};

stage.addEventListener("pointerdown", (event) => {
  if (event.button) return;
  event.preventDefault();
  touched = true;
  try { stage.setPointerCapture(event.pointerId); } catch {}
  const at = [event.clientX, event.clientY];
  const body = strokes.length ? null : pile.at(...at);
  if (body) {
    held = { body, from: at, moved: false };
    Object.assign(body, { held: true, toX: at[0], toY: at[1] });
    pile.wake();
    return;
  }
  clearTimeout(lifted);
  if (!strokes.length) {
    flyer = null;
    reset();
    say("Go on.", "I’ll eat it when you lift your pen.");
  }
  pen = [at];
  strokes.push(pen);
  creature.open(0.35);
});

stage.addEventListener("pointermove", (event) => {
  look = [event.clientX, event.clientY];
  if (held) {
    [held.body.toX, held.body.toY] = look;
    held.moved ||= Math.hypot(look[0] - held.from[0], look[1] - held.from[1]) > 8;
    creature.open(held.moved ? 0.8 : 0);
    pile.wake();
  } else if (pen) {
    const events = event.getCoalescedEvents?.() ?? [];
    for (const e of events.length ? events : [event]) pen.push([e.clientX, e.clientY]);
  }
});

for (const type of ["pointerup", "pointercancel"])
  stage.addEventListener(type, () => {
    if (held) {
      const { body, moved } = held;
      held = null;
      body.held = false;
      creature.open(0);
      if (!moved) eat(body);
      else body.thrown = performance.now();
    } else if (pen) {
      const dab = strokes.length === 1 && pen.every(([x, y]) => Math.hypot(x - pen[0][0], y - pen[0][1]) < 5);
      const { x, y, size } = creature.box;
      pen = null;
      if (dab && Math.hypot(strokes[0][0][0] - x - size / 2, strokes[0][0][1] - y - size * 0.5) < size * 0.32) {
        // A tap on the drop is a poke, not a full stop
        strokes = [];
        creature.open(0);
        creature.kick(-3.2, 1);
        say("Hey.", "That tickles. Feed me a letter instead.");
        return;
      }
      // Leave time to lift the pen between two strokes of one character
      lifted = setTimeout(eatDrawing, 520);
    }
  });

addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || !/^[!-~]$/.test(event.key)) return;
  event.preventDefault();
  touched = true;
  const known = pile.bodies.find((body) => body.character === event.key);
  if (known && !known.away) return eat(known);
  if (known) return; // still being digested
  eat(pile.order(event.key, FACES[event.key.charCodeAt(0) % FACES.length]));
});

// ---------- every frame ----------

let before = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(1 / 30, (now - before) / 1000 || 0.016);
  before = now;
  // Resizing empties the canvases, so it happens right before they are drawn again
  if (resized) {
    resized = false;
    resize();
  }

  pile.update(dt);
  for (const body of pile.bodies) {
    if (body.away) continue;
    const thrown = body.thrown && now - body.thrown < 2500;
    if (thrown) {
      // A throw in the right direction counts: the last stretch is pulled in
      const [mx, my] = creature.mouthAt, dx = mx - body.x, dy = my - body.y, far = Math.hypot(dx, dy);
      const aim = (body.vx * dx + body.vy * dy) / far;
      if (aim > 250 && far < creature.box.size) {
        const speed = Math.max(900, Math.hypot(body.vx, body.vy));
        body.vx += ((dx / far) * speed - body.vx) * Math.min(1, dt * 12);
        body.vy += ((dy / far) * speed - body.vy) * Math.min(1, dt * 12);
        creature.open(1);
      }
    }
    if ((thrown || (held?.body === body && held.moved)) && nearMouth([body.x, body.y])) {
      if (held?.body === body) held = null;
      body.thrown = 0;
      eat(body);
    }
  }

  if (pen) creature.look(pen[pen.length - 1]);
  else if (flyer) creature.look([flyer.nowX ?? flyer.x, flyer.nowY ?? flyer.y]);
  else if (look) creature.look(look);
  creature.update(dt);

  if (pile.changed) {
    back.clearRect(0, 0, w, h);
    pile.draw(back, false);
  }

  front.clearRect(0, 0, w, h);
  creature.face(front);
  front.fillStyle = "#ff6b1a";
  drops = drops.filter((drop) => drop.y < h + 40);
  for (const drop of drops) {
    drop.vy += 1500 * dt;
    drop.x += drop.vx * dt;
    drop.y += drop.vy * dt;
    front.beginPath();
    front.arc(drop.x, drop.y, drop.r, 0, 7);
    front.fill();
  }
  if (strokes.length) {
    front.strokeStyle = INK;
    trace(front, penWidth());
  }
  if (flyer) {
    // An arc towards the mouth that shrinks at the end, the way things disappear into one
    flyer.t = Math.min(1, flyer.t + dt / flyer.time);
    const t = flyer.t, go = t * t * (3 - 2 * t), [mx, my] = creature.mouthAt;
    const shrink = 1 - 0.88 * Math.max(0, (t - 0.35) / 0.65) ** 1.6;
    const fit = Math.min(1, (creature.box.size * 0.55) / Math.max(flyer.width, flyer.height)) * go + (1 - go);
    flyer.nowX = flyer.x + (mx - flyer.x) * go;
    flyer.nowY = flyer.y + (my - flyer.y) * go - Math.sin(Math.PI * t) * h * 0.13;
    front.save();
    front.translate(flyer.nowX, flyer.nowY);
    front.rotate(flyer.angle * (1 - go));
    front.scale(shrink * fit, shrink * fit);
    const { image, left, top, width, height } = flyer.sprite;
    front.drawImage(image, left, top, width, height, -flyer.width / 2, -flyer.height / 2, flyer.width, flyer.height);
    front.restore();
    if (t === 1) {
      const { done } = flyer;
      flyer = null;
      done();
    }
  }
  pile.draw(front, true);
}

resize();
new ResizeObserver(() => (resized = true)).observe(stage);
requestAnimationFrame(frame);

// The page itself comes from a cache, so this wakes the server up before the first meal
fetch("/health").catch(() => {});

// Gulp is on screen already. The heap fills up while the fonts arrive
await Promise.all(FACES.map(async (face) => {
  await document.fonts.load(`40px "${face}"`, "Aa").catch(() => {});
  if (!calm.matches) pile.pour(face);
}));
if (calm.matches) {
  FACES.forEach((face) => pile.pour(face));
  pile.settle();
}

// If nobody touches anything, it helps itself once, which shows what to do
if (!calm.matches) {
  await wait(3800);
  const snack = pile.bodies.find((body) => body.character === "R");
  if (!touched && !document.hidden && snack && !snack.away) eat(snack);
}
