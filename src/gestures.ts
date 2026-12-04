import type { Gesture } from '../contracts/index.js';

type Position = { x: number; y: number };
type Contact = { start: Position; current: Position; travel: number; pathLength: number; reversals: number; vector?: Position };
const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y);

export class TouchGestures {
  private contacts = new Map<number, Contact>();
  private started = 0;
  private initialGap = 0;
  private greatestScale = 1;
  private multi = false;
  private blocked = false;
  private initialAngle = 0;
  private rotation = 0;

  constructor(private readonly detailed = false) {}

  reset(): void {
    this.contacts.clear();
    this.initialGap = 0;
    this.greatestScale = 1;
    this.multi = false;
    this.blocked = false;
    this.rotation = 0;
  }

  down(id: number, position: Position, now: number): void {
    if (!this.contacts.size) this.started = now;
    this.contacts.set(id, { start: position, current: position, travel: 0, pathLength: 0, reversals: 0 });
    if (this.contacts.size === 2 && !this.multi) {
      this.multi = true;
      this.initialGap = this.gap();
      this.initialAngle = this.angle();
    } else if (this.multi) {
      this.blocked = true;
    }
  }

  move(id: number, position: Position): void {
    const contact = this.contacts.get(id);
    if (!contact) return;
    if (this.detailed) {
      const vector = { x: position.x - contact.current.x, y: position.y - contact.current.y };
      const length = Math.hypot(vector.x, vector.y);
      contact.pathLength += length;
      if (length >= 5) {
        if (contact.vector && contact.vector.x * vector.x + contact.vector.y * vector.y < 0) contact.reversals++;
        contact.vector = vector;
      }
    }
    contact.current = position;
    contact.travel = Math.max(contact.travel, distance(contact.start, position));
    if (this.contacts.size === 2 && this.initialGap >= 12) {
      const scale = this.gap() / this.initialGap;
      const delta = this.angle() - this.initialAngle;
      const degrees = Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI;
      if (Math.abs(degrees) > Math.abs(this.rotation)) this.rotation = degrees;
      if (Math.abs(scale - 1) > Math.abs(this.greatestScale - 1)) this.greatestScale = scale;
    }
  }

  end(id: number, position: Position, now: number, cancelled: boolean): { gesture: Gesture; durationMs: number } | undefined {
    const contact = this.contacts.get(id);
    if (!contact) return;
    if (cancelled) this.blocked = true;
    else this.move(id, position);
    this.contacts.delete(id);
    if (this.contacts.size) return;
    const durationMs = Math.max(0, Math.round(now - this.started));
    let gesture: Gesture | undefined;
    if (!this.blocked) {
      if (this.multi && Math.abs(this.greatestScale - 1) >= .15) {
        gesture = { kind: 'pinch', scale: Math.round(this.greatestScale * 100) / 100,
          ...(this.detailed ? { rotation: Math.round(this.rotation) } : {}) };
      } else if (this.multi && this.detailed && Math.abs(this.rotation) >= 20) {
        gesture = { kind: 'rotate', degrees: Math.round(this.rotation) };
      } else if (!this.multi) {
        const dx = position.x - contact.start.x;
        const dy = position.y - contact.start.y;
        const displacement = distance(position, contact.start);
        if (durationMs <= 650 && displacement >= 48) {
          const direction = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'down' : 'up');
          gesture = { kind: 'swipe', direction, distance: Math.round(displacement),
            ...(this.detailed ? {
              speed: Math.round(displacement * 1000 / Math.max(1, durationMs)),
              pathLength: Math.round(contact.pathLength), reversals: contact.reversals
            } : {}) };
        } else if (this.detailed && contact.pathLength >= 48) {
          gesture = { kind: 'drag', distance: Math.round(displacement),
            pathLength: Math.round(contact.pathLength), reversals: contact.reversals };
        } else if (durationMs >= 600 && contact.travel <= 12) {
          gesture = { kind: 'long_press' };
        }
      }
    }
    this.reset();
    if (gesture) return { gesture, durationMs };
  }

  private angle(): number {
    const [a, b] = this.contacts.values();
    return Math.atan2(b.current.y - a.current.y, b.current.x - a.current.x);
  }

  private gap(): number {
    const [a, b] = this.contacts.values();
    return distance(a.current, b.current);
  }
}
