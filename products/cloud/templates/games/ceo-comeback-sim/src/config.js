export const RULES = {
  startingCash: 2000,
  startingTrust: 62,
  goal: 1_000_000_000,
  maxTrust: 100,
  mistakeCost: 5,
  ventureTrust: 65,
  ventureLoss: -0.55,
  fundMarketShare: 0.45,
  maxFrameTime: 0.05,
};

export const ART = {
  ink: "#081511",
  mint: "#9af7c9",
  gold: "#edcf8b",
  paper: "#fff0cd",
  loss: "#ff9982",
};

export const INVESTMENTS = [
  { id: "reserve", name: "Keep a reserve", stake: 0 },
  { id: "fund", name: "Buy an index fund", stake: 0.20 },
  { id: "venture", name: "Back a growth venture", stake: 0.35 },
];

// Choices use [action, outcome, share of the deal payout, trust change].
// Tasks are listed in their correct order. The interface shuffles their positions.
export const STAGES = [
  {
    title: "The Last Desk", rank: "Office Temp", place: "Records Room",
    brief: "Your manager pins a missing invoice on you. Payroll closes in an hour. One email could save your job.",
    payout: 4_000, market: 0.32, cash: 2_000,
    choices: [
      ["Trace the approval trail", "The audit log clears your name. Finance pays you a recovery bonus.", 1, 8],
      ["Offer to cover the shortfall", "You save the shift and keep your job. The manager takes the credit.", 0.4, 2],
      ["Accuse your manager in chat", "The accusation spreads. Finance puts your bonus on hold.", 0.12, -20],
    ],
    tasks: ["Find the receipt", "Match the invoice", "Send the audit"],
  },
  {
    title: "Stolen Credit", rank: "Analyst", place: "Client Floor",
    brief: "A rival presents your pitch as their own. The client asks a question only the author could answer.",
    payout: 15_000, market: 0.42, cash: 6_000,
    choices: [
      ["Confront your rival on the call", "The room turns on both of you. The client cuts the deal in half.", 0.45, -17],
      ["Walk through the source model", "The client asks you to lead delivery and expands the contract.", 1, 8],
      ["Let your rival finish", "The pitch lands. Your lead shares a small team bonus.", 0.38, 3],
    ],
    tasks: ["Confirm the scope", "Price the work", "Sign the brief"],
  },
  {
    title: "The Poach", rank: "Team Lead", place: "Client Lounge",
    brief: "A competitor wants your best engineer. Losing her this week would sink the biggest delivery on your desk.",
    payout: 75_000, market: 0.55, cash: 21_000,
    choices: [
      ["Promise a title off the books", "She asks for the promise in writing. The deal falls apart.", 0.18, -19],
      ["Offer a handover bonus", "She trains a replacement. You deliver a smaller release.", 0.66, 2],
      ["Give her ownership of the release", "She stays to ship and brings two former teammates on board.", 1, 8],
    ],
    tasks: ["Agree on ownership", "Set the milestones", "Ship the release"],
  },
  {
    title: "The Silent Bid", rank: "Director", place: "Tender Office",
    brief: "A vendor offers a peek at the sealed bids. There’s enough time to submit one offer of your own.",
    payout: 380_000, market: 0.65, cash: 96_000,
    choices: [
      ["Bid on the full contract", "You clear the first round but lose the biggest lot on price.", 0.60, 1],
      ["Price the neglected service lot", "You win the lot solo. The renewal terms are yours to write.", 1, 7],
      ["Use the leaked bids", "Procurement catches the leak. Your team loses its bidding privileges.", 0.08, -25],
    ],
    tasks: ["Read the terms", "Model service costs", "Submit the bid"],
  },
  {
    title: "An Exit of Your Own", rank: "VP", place: "Executive Suite",
    brief: "A sunset product is sitting on the balance sheet. You know three customers who would pay to keep it running.",
    payout: 1_800_000, market: 0.76, cash: 476_000,
    choices: [
      ["Buy it with customer deposits", "Three letters of intent fund an independent launch.", 1, 8],
      ["Sell the product to a reseller", "You get a clean payout and give up future renewals.", 0.62, 3],
      ["Buy it before checking renewals", "Customers walk after signing. Maintenance costs swallow the margin.", 0.20, -18],
    ],
    tasks: ["Call the customers", "Secure deposits", "Close the purchase"],
  },
  {
    title: "Runway", rank: "Founder", place: "Venture Studio",
    brief: "Your new company has six weeks of payroll left. One investor wants fast growth. Your biggest customer wants stability.",
    payout: 9_000_000, market: 0.70, cash: 2_276_000,
    choices: [
      ["Chase signups with paid ads", "Acquisition burns cash faster than renewals bring it in.", 0.20, -22],
      ["Renew the anchor customer", "A prepaid renewal gives you the runway to expand on your terms.", 1, 8],
      ["Take a small bridge round", "Payroll is covered. The new terms trim your stake.", 0.63, 1],
    ],
    tasks: ["Review cash flow", "Lock in the renewal", "Fund payroll"],
  },
  {
    title: "Hostile Terms", rank: "Managing Partner", place: "Deal Room",
    brief: "A rival quietly buys into your cap table. The next shareholder vote could put them in your chair.",
    payout: 38_000_000, market: 0.82, cash: 11_276_000,
    choices: [
      ["Buy back a minority block", "The buyback delays the vote and takes a bite out of reserves.", 0.63, 2],
      ["Threaten to walk", "Two backers take the rival’s offer. You keep a smaller stake.", 0.16, -23],
      ["Build a voting coalition", "Long-term shareholders back your plan and fund two acquisitions.", 1, 7],
    ],
    tasks: ["Read the cap table", "Call the backers", "Record the vote"],
  },
  {
    title: "The Recall", rank: "President", place: "Operations Center",
    brief: "A faulty component makes the morning papers. Your rival is already calling your distributors.",
    payout: 125_000_000, market: 0.68, cash: 49_276_000,
    choices: [
      ["Recall the affected batches", "Distributors stay. The replacement program brings in new contracts.", 1, 8],
      ["Wait for the supplier’s report", "The delays spread. Your biggest distributor walks.", 0.24, -24],
      ["Offer refunds on request", "You keep part of the channel and spend the quarter rebuilding trust.", 0.62, 0],
    ],
    tasks: ["Trace the batches", "Notify partners", "Ship replacements"],
  },
  {
    title: "Crossing Borders", rank: "Group CEO", place: "Global HQ",
    brief: "A global distributor puts three new regions on the table. It wants exclusivity before the first launch.",
    payout: 280_000_000, market: 0.81, cash: 174_276_000,
    choices: [
      ["Sign for every region", "The rollout strains capacity. Penalties cut deep into the deal.", 0.43, -15],
      ["Negotiate one pilot region", "The pilot beats its targets. You renew all three with better terms.", 1, 7],
      ["License the product instead", "You collect royalties and let the distributor own the expansion.", 0.68, 3],
    ],
    tasks: ["Check capacity", "Set pilot targets", "Open the market"],
  },
  {
    title: "The Billion-Dollar Vote", rank: "Chairperson", place: "Boardroom",
    brief: "Your old manager sits across the table. The board has two offers in hand and asks for your final recommendation.",
    payout: 430_000_000, market: 0.90, cash: 454_276_000,
    choices: [
      ["Accept the all-cash offer", "You lock in a clean exit. The buyer takes the growth upside.", 0.76, 4],
      ["Let your rival set the terms", "The board sees control slipping away and votes down the premium.", 0.30, -24],
      ["Float a minority stake", "The flotation values your stake on the open market. You keep the chair.", 1, 8],
    ],
    tasks: ["Publish the filings", "Secure board approval", "Ring the bell"],
  },
];
