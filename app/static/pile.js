// The heap of characters on the ground. Each one is a ball as far as physics is concerned.

const TONES = ["#e6fff3", "#b4ecd6", "#7ed3b8", "#e6fff3"];

export function createPile(items) {
  let width = 1, height = 1;
  let awake = 0; // seconds left before the heap goes to sleep
  let since = 0; // seconds since somebody last touched it
  let stale = true; // something changed, so the heap has to be drawn again
  const bodies = [];

  // All characters live in one picture: drawing 94 small pictures is much slower
  const sheet = document.createElement("canvas");
  const columns = Math.ceil(Math.sqrt(items.length));
  let sheetRadius = 0, sheetScale = 0, cell = 0;

  function print(body, canvas, left, top, side, scale) {
    const ctx = canvas.getContext("2d");
    ctx.font = `${body.r * 1.95 * scale}px "${body.face}", serif`;
    ctx.fillStyle = body.tone;
    const m = ctx.measureText(body.character);
    ctx.fillText(
      body.character,
      left + (side - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2,
      top + (side + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
    );
    body.sprite = { image: canvas, left, top, width: side, height: side };
  }

  function printInSheet(body) {
    const i = bodies.indexOf(body), side = Math.ceil(body.r * 3.4 * sheetScale);
    print(body, sheet, (i % columns) * cell, Math.floor(i / columns) * cell, side, sheetScale);
    stale = true;
  }

  function rain(body) {
    Object.assign(body, {
      x: body.r + Math.random() * (width - body.r * 2), y: -body.r - Math.random() * height * 0.9,
      vx: (Math.random() - 0.5) * 200, vy: 0, angle: Math.random() * 6, spin: 0, away: false, held: false,
    });
    wake(2);
  }

  function step(dt) {
    const live = bodies.filter((body) => !body.away);
    for (const b of live) {
      if (b.held) {
        // Follows the finger with a little give, and keeps the speed when let go
        b.vx = (b.toX - b.x) * 22;
        b.vy = (b.toY - b.y) * 22;
      } else b.vy += 2300 * dt;
      const speed = Math.hypot(b.vx, b.vy), top = 2600;
      if (speed > top) (b.vx *= top / speed), (b.vy *= top / speed);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
    }
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < live.length; i++) {
        const a = live[i];
        for (let j = i + 1; j < live.length; j++) {
          const b = live[j], dx = b.x - a.x, dy = b.y - a.y, reach = a.r + b.r;
          if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
          const far = Math.hypot(dx, dy) || 0.01;
          if (far >= reach) continue;
          const nx = dx / far, ny = dy / far, push = (reach - far) * 0.5;
          a.x -= nx * push; a.y -= ny * push;
          b.x += nx * push; b.y += ny * push;
          const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (closing < 0) {
            const bounce = closing * 0.62;
            a.vx += nx * bounce; a.vy += ny * bounce;
            b.vx -= nx * bounce; b.vy -= ny * bounce;
          }
          const slide = ((b.vx - a.vx) * -ny + (b.vy - a.vy) * nx) / reach;
          a.spin += (slide - a.spin) * 0.03;
          b.spin += (slide - b.spin) * 0.03;
        }
      }
      for (const b of live) {
        if (b.x < b.r) (b.x = b.r), (b.vx = Math.abs(b.vx) * 0.45);
        if (b.x > width - b.r) (b.x = width - b.r), (b.vx = -Math.abs(b.vx) * 0.45);
        if (b.y > height - b.r) {
          b.y = height - b.r;
          b.vy = b.vy > 90 ? -b.vy * 0.32 : 0;
          b.vx *= 0.97;
          b.spin += (b.vx / b.r - b.spin) * 0.2;
        }
      }
    }
    // Characters packed together push each other forever. Speeds never reach zero, so what
    // counts is whether anything went somewhere, and the longer it takes the thicker the air
    since += dt;
    const drag = since > 2.5 ? Math.exp(-dt * Math.min(12, (since - 2.5) * 4)) : 1;
    let busy = false;
    for (const b of live) {
      b.spin *= 0.985 * drag;
      b.vx *= 0.998 * drag;
      if (b.held || b.y < 0 || Math.hypot(b.x - b.wasX, b.y - b.wasY) > 2) {
        busy = true;
        b.wasX = b.x;
        b.wasY = b.y;
      }
    }
    awake = busy ? 0.5 : awake - dt;
  }

  function wake(time = 1) {
    awake = Math.max(awake, time);
    since = 0;
    stale = true;
  }

  for (const item of items) bodies.push({ ...item, tone: TONES[bodies.length % TONES.length], r: 20, away: true, ready: false, wasX: 0, wasY: 0 });

  return {
    bodies,
    resize(w, h) {
      const [oldWidth, oldHeight] = [width, height];
      width = w;
      height = h;
      const r = Math.max(h < 480 ? 11 : 15, Math.min(44, Math.sqrt((w * h * 0.165) / bodies.length) * 0.52));
      for (const body of bodies) {
        body.r = r * (0.92 + ((body.character.charCodeAt(0) * 7) % 10) / 50);
        if (oldWidth > 1) (body.x *= w / oldWidth), (body.y += h - oldHeight);
      }
      // While a window is being resized, the old picture is stretched until it would show
      const scale = Math.min(devicePixelRatio || 1, 2);
      if (scale !== sheetScale || Math.abs(r / sheetRadius - 1) > 0.08) {
        [sheetRadius, sheetScale, cell] = [r, scale, Math.ceil(r * 1.1 * 3.4 * scale) + 1];
        Object.assign(sheet, { width: cell * columns, height: cell * Math.ceil(bodies.length / columns) });
        for (const body of bodies) if (body.ready) printInSheet(body);
      }
      wake();
    },
    // Characters fall as soon as their font is here
    pour(face) {
      for (const body of bodies) {
        if (body.face !== face || body.ready) continue;
        body.ready = true;
        printInSheet(body);
        rain(body);
      }
    },
    settle() {
      for (let i = 0; i < 500; i++) step(1 / 60);
    },
    rain,
    // A character that is not in the heap comes from the sky
    order(character, face) {
      const body = { character, face, tone: TONES[0], r: bodies[0].r, x: width * 0.3, y: -30, angle: 0 };
      const scale = Math.min(devicePixelRatio || 1, 2), side = Math.ceil(body.r * 3.4 * scale);
      print(body, Object.assign(document.createElement("canvas"), { width: side, height: side }), 0, 0, side, scale);
      return body;
    },
    wake,
    at(x, y) {
      return bodies.filter((b) => !b.away && Math.hypot(b.x - x, b.y - y) < Math.max(b.r + 5, 20))
        .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
    },
    update(dt) {
      if (awake <= 0) return;
      step(dt / 2);
      step(dt / 2);
      stale = true;
    },
    // True once after every change. A heap at rest is not worth drawing again
    get changed() {
      const was = stale;
      stale = false;
      return was;
    },
    draw(ctx, held) {
      for (const b of bodies) {
        if (b.away || b.held !== held) continue;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        const { image, left, top, width: w, height: h } = b.sprite;
        ctx.drawImage(image, left, top, w, h, -b.r * 1.7, -b.r * 1.7, b.r * 3.4, b.r * 3.4);
        ctx.restore();
      }
    },
  };
}
