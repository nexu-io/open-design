export const TASKS = [
  { id: "tea", name: "Tea", order: "Pour a hot tea", color: "#ffba69", icon: '<path d="M5 9h12v4a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zm12 1h2a2 2 0 0 1 0 4h-2M4 21h15M9 6l1-3m4 3 1-3"/>' },
  { id: "parcel", name: "Parcel", order: "Wrap a pickup", color: "#9bf0ca", icon: '<path d="m3 7 9-4 9 4v10l-9 4-9-4zm0 0 9 4 9-4m-9 4v10M7.5 5l9 4v4"/>' },
  { id: "repair", name: "Repair", order: "Fix a busted trinket", color: "#f7988b", icon: '<path d="M14 6a5 5 0 0 0-6 6L3 17a2.8 2.8 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-3 3-3-3 3-3z"/>' },
];

export const RULES = {
  mistakeSeconds: 2,
  streakBonusEvery: 3,
  streakReputation: 1,
  skillLimit: 3,
  skillBonus: 4,
  maxDelta: 0.05,
  rushBonus: 0.75,
};

export const PALETTE = {
  brass: ["#fff4bf", "#ffce74", "#b86a2e"],
  emerald: ["#b5edbe", "#4d9e74", "#1d493f"],
  evening: ["#172e29", "#1c2927", "#101817"],
};

export const STAGES = [
  {
    name: "One Borrowed Stall", caption: "The landlord accepts rent in cash. Compliments were worth a try.",
    seconds: 44, seedCash: 12, pay: 7, cashGoal: 95, repGoal: 12, unlockAt: 4, skillCost: 18, stake: 28, bonus: 30,
    queue: [0, 1, 0, 2, 1, 2, 0], awning: ["#f8af80", "#b14b3a", "#662e2e"],
    choices: ["Sell the tea leftovers", "Buy a second kettle"], closing: "Your very own stall. The landlord even learned your name.",
  },
  {
    name: "Rain Check", caption: "The forecast said drizzle. The forecast owes you an umbrella.",
    seconds: 43, seedCash: 14, pay: 8, cashGoal: 123, repGoal: 14, unlockAt: 5, skillCost: 20, stake: 34, bonus: 36,
    queue: [2, 2, 0, 1, 2, 0, 1, 0], awning: ["#9bdded", "#467a9e", "#2b4864"],
    choices: ["Rent out spare umbrellas", "Build a covered counter"], closing: "Shoppers line up under your new awning when the clouds roll in.",
  },
  {
    name: "Delivery After Dark", caption: "Your new courier is punctual. He is also a cat.",
    seconds: 42, seedCash: 16, pay: 9, cashGoal: 148, repGoal: 16, unlockAt: 5, skillCost: 22, stake: 40, bonus: 45,
    queue: [1, 0, 1, 1, 2, 0, 2, 1, 2], rush: { every: 6, seconds: 4.5 }, awning: ["#baf2b6", "#569363", "#2a5949"],
    choices: ["Take the nearby route", "Buy a cargo bicycle"], closing: "The night route is profitable. The cat still expects a cut.",
  },
  {
    name: "Festival Rush", caption: "A parade just turned your sleepy corner into the busiest street in town.",
    seconds: 40, seedCash: 18, pay: 10, cashGoal: 178, repGoal: 18, unlockAt: 6, skillCost: 24, stake: 46, bonus: 54,
    queue: [0, 1, 2, 1, 0, 0, 2, 1, 2], rush: { every: 5, seconds: 4 }, awning: ["#ffdda1", "#cb8353", "#7c4838"],
    choices: ["Sell a festival sampler", "Book the parade corner"], closing: "The parade went home. Your new regulars are coming back tomorrow.",
  },
  {
    name: "The Copycat", caption: "A rival copied your stall, right down to the spelling mistake.",
    seconds: 39, seedCash: 19, pay: 11, cashGoal: 209, repGoal: 20, unlockAt: 6, skillCost: 26, stake: 52, bonus: 62,
    queue: [2, 0, 2, 1, 0, 1, 1, 2, 0], rush: { every: 5, seconds: 3.8 }, awning: ["#e9b7e5", "#975481", "#553451"],
    choices: ["Fix your regulars’ gear", "Launch a signature blend"], closing: "Tomorrow the rival will need a new plan. You already have one.",
  },
  {
    name: "A Better Address", caption: "You found a storefront with good foot traffic and deeply suspicious plumbing.",
    seconds: 38, seedCash: 21, pay: 12, cashGoal: 241, repGoal: 22, unlockAt: 7, skillCost: 28, stake: 58, bonus: 70,
    queue: [1, 1, 2, 0, 2, 1, 0, 0, 2, 1], rush: { every: 5, seconds: 3.5 }, awning: ["#f2c28b", "#a96c4d", "#653f32"],
    choices: ["Host a sidewalk pop-up", "Put down a shop deposit"], closing: "Your old stall fits in the front window of your new shop.",
  },
  {
    name: "Market on Wheels", caption: "Your first delivery van has two doors, three gears, and something to prove.",
    seconds: 37, seedCash: 23, pay: 13, cashGoal: 273, repGoal: 24, unlockAt: 7, skillCost: 30, stake: 64, bonus: 78,
    queue: [2, 1, 0, 2, 2, 1, 0, 1, 2, 0], rush: { every: 4, seconds: 3.2 }, awning: ["#a7dcef", "#5188a1", "#324b6c"],
    choices: ["Split a route with neighbors", "Buy refrigeration for the van"], closing: "You can serve the whole city before the tea goes cold.",
  },
  {
    name: "The Famous Regular", caption: "A food critic asked for the usual. You have exactly one guess what that means.",
    seconds: 36, seedCash: 25, pay: 14, cashGoal: 307, repGoal: 26, unlockAt: 8, skillCost: 32, stake: 71, bonus: 87,
    queue: [0, 0, 1, 2, 0, 1, 2, 2, 1, 0], rush: { every: 4, seconds: 3 }, awning: ["#ffa5b6", "#ac5270", "#6a354e"],
    choices: ["Cater a neighborhood dinner", "Stage a tasting menu"], closing: "Five stars, and an entire paragraph about the kettle.",
  },
  {
    name: "Buy the Block", caption: "The old market is for sale. The vendors are watching what you do next.",
    seconds: 35, seedCash: 28, pay: 15, cashGoal: 345, repGoal: 28, unlockAt: 8, skillCost: 34, stake: 80, bonus: 98,
    queue: [1, 2, 1, 0, 2, 0, 1, 2, 2, 0, 1], rush: { every: 4, seconds: 2.8 }, awning: ["#bfe8b3", "#5d986b", "#305e49"],
    choices: ["Organize a vendor co-op", "Buy the market’s lease"], closing: "The market stays open. Every stallholder gets a say in its future.",
  },
  {
    name: "Opening Night", caption: "Ten stalls, one last shift. The lights are on and the whole city is coming.",
    seconds: 34, seedCash: 30, pay: 16, cashGoal: 385, repGoal: 30, unlockAt: 9, skillCost: 36, stake: 92, bonus: 110,
    queue: [2, 0, 1, 0, 2, 1, 1, 2, 0, 2, 0, 1], rush: { every: 3, seconds: 2.5 }, awning: ["#ffe6a1", "#d79444", "#85482e"],
    choices: ["Give new vendors a spotlight", "Fund a second night market"], closing: "You arrived with empty pockets. Now you’re opening doors for the next vendor.",
  },
];
