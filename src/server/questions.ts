// Server-only answer key. Never import this module into the client.
export const QUESTIONS = [
  { category: 'Космос', id: 'planet', text: 'Какая планета Солнечной системы самая большая?', options: ['Земля', 'Юпитер', 'Сатурн', 'Нептун'], correctOption: 1, explanation: 'Юпитер — самая большая планета Солнечной системы.' },
  { category: 'Животные', id: 'octopus', text: 'Сколько сердец у осьминога?', options: ['Одно', 'Два', 'Три', 'Четыре'], correctOption: 2, explanation: 'У осьминога три сердца: два прокачивают кровь через жабры, одно — через остальное тело.' },
  { category: 'Математика', id: 'triangle', text: 'Чему равна сумма углов треугольника на плоскости?', options: ['90°', '180°', '270°', '360°'], correctOption: 1, explanation: 'В евклидовой геометрии сумма внутренних углов треугольника равна 180°.' },
  { category: 'Космос', id: 'sun', text: 'Какая звезда ближе всего к Земле?', options: ['Солнце', 'Сириус', 'Вега', 'Полярная звезда'], correctOption: 0, explanation: 'Свет Солнца доходит до Земли примерно за восемь минут.' },
  { category: 'Животные', id: 'mammal', text: 'Кто из этих животных кормит детёнышей молоком?', options: ['Акула', 'Крокодил', 'Пингвин', 'Дельфин'], correctOption: 3, explanation: 'Дельфины относятся к морским млекопитающим.' },
  { category: 'Математика', id: 'cube', text: 'Сколько рёбер у куба?', options: ['6', '8', '12', '16'], correctOption: 2, explanation: 'У куба по четыре ребра сверху и снизу и ещё четыре между ними.' },
];

export const categories = [...new Set(QUESTIONS.map(q => q.category))];
