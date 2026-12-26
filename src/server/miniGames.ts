// Prompts belong to the room's content pack. Never send solutions during play.
export const statements = [
  {text:'У квадрата четыре оси симметрии.', truth:true, detail:'Две диагонали и две прямые через середины сторон.'},
  {text:'Летучие мыши — птицы.', truth:false, detail:'Это млекопитающие.'},
  {text:'В одном часе 3 600 секунд.', truth:true, detail:'60 минут по 60 секунд.'},
  {text:'Бразилия находится в Африке.', truth:false, detail:'Бразилия находится в Южной Америке.'},
  {text:'В слове «праздник» восемь букв.', truth:true, detail:'П, р, а, з, д, н, и, к.'},
  {text:'Все простые числа нечётные.', truth:false, detail:'Два — чётное простое число.'},
  {text:'У пауков восемь ног.', truth:true, detail:'У пауков четыре пары ходильных ног.'},
  {text:'Столица Австралии — Сидней.', truth:false, detail:'Столица Австралии — Канберра.'},
  {text:'В шахматах у каждого игрока в начале партии восемь пешек.', truth:true, detail:'Пешки занимают целый ряд.'},
  {text:'В декабре столько же дней, сколько в ноябре.', truth:false, detail:'В декабре 31 день, в ноябре 30.'},
  {text:'Венера ближе к Солнцу, чем Земля.', truth:true, detail:'Венера — вторая планета, Земля — третья.'},
  {text:'Китовые акулы — млекопитающие.', truth:false, detail:'Китовая акула — рыба.'},
  {text:'Умножение любого целого числа на ноль даёт ноль.', truth:true, detail:'Ноль — поглощающий элемент умножения.'},
  {text:'Римская цифра L обозначает сто.', truth:false, detail:'L — это 50, а C — 100.'},
  {text:'Экватор пересекает Южную Америку.', truth:true, detail:'В том числе Эквадор и Бразилию.'},
  {text:'В обычной неделе 160 часов.', truth:false, detail:'7 × 24 = 168 часов.'},
];

export const timelines = [
  [
    {id:'apollo', text:'Первая высадка людей на Луну', year:1969},
    {id:'hubble', text:'Запуск телескопа «Хаббл»', year:1990},
    {id:'curiosity', text:'Посадка марсохода «Кьюриосити» на Марс', year:2012},
    {id:'webb', text:'Запуск телескопа «Джеймс Уэбб»', year:2021},
  ], [
    {id:'paris', text:'Открытие Эйфелевой башни', year:1889},
    {id:'titanic', text:'Гибель «Титаника»', year:1912},
    {id:'everest', text:'Первое подтверждённое восхождение на Эверест', year:1953},
    {id:'berlin', text:'Падение Берлинской стены', year:1989},
  ], [
    {id:'home', text:'Выход фильма «Один дома»', year:1990},
    {id:'toy', text:'Выход мультфильма «История игрушек»', year:1995},
    {id:'shrek', text:'Выход первого мультфильма «Шрек»', year:2001},
    {id:'ice', text:'Выход мультфильма «Холодное сердце»', year:2013},
  ], [
    {id:'rome', text:'Олимпийские игры в Риме', year:1960},
    {id:'barcelona', text:'Олимпийские игры в Барселоне', year:1992},
    {id:'sydney', text:'Олимпийские игры в Сиднее', year:2000},
    {id:'rio', text:'Олимпийские игры в Рио-де-Жанейро', year:2016},
  ],
];

export function correctPairs(order: string[], solution: string[]) {
  let pairs = 0;
  for (let i=0; i<order.length; i++) {
    for (let j=i+1; j<order.length; j++) {
      if (solution.indexOf(order[i]) < solution.indexOf(order[j])) pairs++;
    }
  }
  return pairs;
}
