import { still } from "./hooks";

/** Leaves and stems hang on springs. Poking one shoves it to a new resting
 * place and shakes whatever is close by. */
interface Spring {
  el: SVGGElement;
  angle: number;
  speed: number;
  rest: number;
  /** How far it may come to rest from where it grew. */
  give: number;
  pokes: number;
}

const springs = new Map<SVGGElement, Spring>();
const moving = new Set<Spring>();
let frame = 0;
let last = 0;

const place = (s: Spring) => s.el.setAttribute("transform", `rotate(${s.angle.toFixed(2)})`);

function tick(now: number) {
  const passed = Math.min(0.04, (now - last) / 1000);
  last = now;
  for (const s of moving) {
    // Two short steps are steadier than one long one.
    for (let n = 0; n < 2; n++) {
      s.speed += ((s.rest - s.angle) * 95 - s.speed * 4.6) * (passed / 2);
      s.angle += s.speed * (passed / 2);
    }
    if (Math.abs(s.speed) < 0.4 && Math.abs(s.rest - s.angle) < 0.05) moving.delete(s);
    place(s);
  }
  frame = moving.size ? requestAnimationFrame(tick) : 0;
}

function push(s: Spring, speed: number) {
  if (still()) {
    s.angle = s.rest;
    return place(s);
  }
  s.speed = Math.max(-700, Math.min(700, s.speed + speed));
  moving.add(s);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

export function grow(el: SVGGElement, give: number) {
  const spring = { el, angle: 0, speed: 0, rest: 0, give, pokes: 0 };
  springs.set(el, spring);
  return () => {
    springs.delete(el);
    moving.delete(spring);
  };
}

const middle = (el: Element) => {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2] as const;
};

/** Shakes everything near a point, less the further away it is. */
export function rustle(x: number, y: number, strength: number, except?: Element) {
  for (const s of springs.values()) {
    if (s.el === except) continue;
    const [sx, sy] = middle(s.el);
    const near = 1 - Math.hypot(sx - x, sy - y) / 260;
    if (near > 0) push(s, (sx < x ? -1 : 1) * strength * near * near * (0.6 + Math.random() * 0.8));
  }
}

/** Returns how often it has been poked. */
export function poke(el: SVGGElement, x: number, y: number): number {
  const s = springs.get(el);
  if (!s) return 0;
  // Always somewhere visibly new, on the other side of where it was.
  const side = s.rest > 0 ? -1 : 1;
  s.rest = side * s.give * (0.45 + Math.random() * 0.55);
  push(s, side * (330 + Math.random() * 160));
  rustle(x, y, 210, el);
  return ++s.pokes;
}

export function brush(el: SVGGElement, by: number) {
  const s = springs.get(el);
  if (s && !still()) push(s, Math.max(-110, Math.min(110, by * 11)));
}
