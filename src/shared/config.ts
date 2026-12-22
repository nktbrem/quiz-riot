export const CONFIG = {
  minPlayers: 2,
  maxPlayers: 8,
  startHoldMs: 2000,
  categoryVoteMs: 10000,
  categoryDrawMs: 2200,
  categoryResultMs: 1800,
  questionReadMs: 5000,
  questionAnswerMs: 20000,
  answerRevealMs: 6000,
  scoreMs: 8000,
  lobbyReconnectGraceMs: 90000,
  maxNameLength: 20,
  codeLength: 4,
} as const;

// Fixed identities, not selectable colours. Temporary, original placeholders.
export const CHARACTERS = [
  { id: 'nerd', name: 'Гик', symbol: '◉', color: '#b5c5ee' },
  { id: 'athlete', name: 'Качок', symbol: '▲', color: '#f5c2a8' },
  { id: 'dreamer', name: 'Мечтатель', symbol: '☾', color: '#d8bee8' },
  { id: 'thinker', name: 'Интеллектуал', symbol: '◆', color: '#f4d28c' },
  { id: 'party', name: 'Тусовщик', symbol: '✳', color: '#f6a7c7' },
  { id: 'hipster', name: 'Хипстер', symbol: '▰', color: '#a9dbbc' },
  { id: 'sleeper', name: 'Соня', symbol: '≈', color: '#d4d7df' },
  { id: 'rocker', name: 'Рокер', symbol: 'ϟ', color: '#efac9f' },
  { id: 'explorer', name: 'Следопыт', symbol: '✦', color: '#b5d8e9' },
  { id: 'chef', name: 'Кулинар', symbol: '●', color: '#f5dc8c' },
  { id: 'artist', name: 'Художник', symbol: '✿', color: '#d6a5e8' },
  { id: 'trickster', name: 'Чудак', symbol: '⬟', color: '#8dd8d0' },
] as const;
export type CharacterId = typeof CHARACTERS[number]['id'];
