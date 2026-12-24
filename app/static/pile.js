// The heap of characters on the ground. Each one is a ball as far as physics is concerned.

const TONES = ["#e6fff3", "#b4ecd6", "#7ed3b8", "#e6fff3"];

export function createPile(items) {
  let width = 1, height = 1, awake = 0;
  const bodies = [];

  function sprite(body) {
    const scale = Math.min(devicePixelRatio || 1, 2);
    const side = Math.ceil(body.r * 3.4 * scale);
    const canvas = Object.assign(document.createElement("canvas"), { width: side, height: side });
    const ctx = canvas.getContext("2d");
    ctx.font = `${body.r * 1.95 * scale}px "${body.face}", serif`;
    ctx.fillStyle = body.tone;
    const m = ctx.measureText(body.character);
    ctx.fillText(
      body.character,
      (side - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2,
      (side + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
    );
    body.sprite = canvas;
  }

  function rain(body) {
    Object.assign(body, {
      x: body.r + Math.random() * (width - body.r * 2), y: -body.r - Math.random() * height * 0.9,
      vx: (Math.random() - 0.5) * 200, vy: 0, angle: Math.random() * 6, spin: 0, away: false, held: false,
    });
    awake = 2;
  }

  function step(dt) {
    let fastest = 0;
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
    for (const b of live) {
      b.spin *= 0.985;
      b.vx *= 0.998;
      fastest = Math.max(fastest, Math.hypot(b.vx, b.vy), b.held ? 999 : 0, b.y < 0 ? 999 : 0);
    }
    awake = fastest > 28 ? 0.7 : awake - dt;
  }

  for (const item of items) bodies.push({ ...item, tone: TONES[bodies.length % TONES.length], r: 20, away: true });

  return {
    bodies,
    resize(w, h) {
      const [oldWidth, oldHeight] = [width, height];
      width = w;
      height = h;
      const r = Math.max(15, Math.min(30, Math.sqrt((w * h * 0.165) / bodies.length) * 0.52));
      for (const body of bodies) {
        body.r = r * (0.92 + ((body.character.charCodeAt(0) * 7) % 10) / 50);
        sprite(body);
        if (oldWidth > 1) (body.x *= w / oldWidth), (body.y += h - oldHeight);
      }
      awake = 1;
    },
    pour(still) {
      bodies.forEach(rain);
      if (still) for (let i = 0; i < 500; i++) step(1 / 60);
    },
    rain,
    // A character that is not in the heap comes from the sky
    order(character, face) {
      const body = { character, face, tone: TONES[0], r: bodies[0].r, x: width * 0.3, y: -30, angle: 0 };
      sprite(body);
      return body;
    },
    wake() { awake = 1; },
    at(x, y) {
      return bodies.filter((b) => !b.away && Math.hypot(b.x - x, b.y - y) < b.r + 5)
        .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
    },
    update(dt) {
      if (awake <= 0) return;
      step(dt / 2);
      step(dt / 2);
    },
    draw(ctx, held) {
      for (const b of bodies) {
        if (b.away || b.held !== held) continue;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.drawImage(b.sprite, -b.r * 1.7, -b.r * 1.7, b.r * 3.4, b.r * 3.4);
        ctx.restore();
      }
    },
  };
}
