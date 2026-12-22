import { CONFIG } from '../shared/config';
import type { RoomView } from '../shared/protocol';

// Count backwards from the server's winner so reconnects resume the same draw.
export function categoryFrame(room: RoomView, remaining: number) {
  const max = Math.max(...room.categories.map(c => c.votes ?? 0));
  const leaders = room.categories.filter(c => c.votes === max).map(c => c.name);
  const winner = leaders.indexOf(room.votedCategory!);
  const drawing = leaders.length > 1 && remaining > CONFIG.categoryResultMs;
  if (!drawing) return { leaders, drawing, active: room.votedCategory };

  const time = (remaining - CONFIG.categoryResultMs) / CONFIG.categoryDrawMs;
  // Decreasing step frequency as the draw approaches its last card.
  const steps = Math.ceil(5 * time + 5 * time * time);
  const active = leaders[(winner + leaders.length - steps % leaders.length) % leaders.length];
  return { leaders, drawing, active };
}
