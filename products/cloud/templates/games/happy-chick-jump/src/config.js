export const VIEW = { width: 390, height: 694 }
export const MOTION = {
  gravity: 1140, bounce: 422, boost: 550, speed: 218, response: 13,
  radius: 16, anchor: 310, tapTime: .10, maxStep: 1 / 120,
}

// Each row is [center X, rise from previous ledge, width, feature].
export const STAGES = [
  { name: 'Sunrise Meadow', rows: [[154,55,108],[222,58,98],[275,60,92,'spring'],[206,57,96],[133,61,96],[190,60,97,'goal']] },
  { name: 'Clover Steps', rows: [[249,57,99],[172,60,88],[99,61,86],[164,63,86,'spring'],[253,61,92],[288,64,83],[216,63,90,'goal']] },
  { name: 'Buttercup Bend', rows: [[132,59,94],[205,61,90],[288,62,86,'beetle'],[218,64,84],[123,65,85,'spring'],[101,60,86],[190,65,86,'goal']] },
  { name: 'Orchard Drift', rows: [[250,60,94],[301,62,80,'drift'],[216,65,84],[122,66,79],[166,65,84,'beetle'],[254,65,81,'drift'],[190,64,88,'goal']] },
  { name: 'Honey Hill', rows: [[126,62,89],[202,64,83,'beetle'],[274,66,78],[210,65,79,'spring'],[110,67,78,'drift'],[155,65,78],[249,67,85],[198,66,88,'goal']] },
  { name: 'Poppy Gust', rows: [[262,61,88],[194,65,80,'drift'],[102,65,76],[149,67,75,'beetle'],[242,65,77],[288,66,76,'spring'],[209,67,78,'drift'],[143,65,85,'goal']] },
  { name: 'Rainbell Rise', rows: [[123,63,82],[190,65,77,'drift'],[280,67,76,'beetle'],[231,67,77],[145,66,74,'drift'],[99,65,75,'spring'],[192,68,75],[272,67,73,'beetle'],[210,66,85,'goal']] },
  { name: 'Golden Hayloft', rows: [[272,63,80],[221,66,75,'beetle'],[129,67,74,'drift'],[85,66,72],[170,68,73,'spring'],[263,68,73],[294,65,70,'drift'],[205,69,72,'beetle'],[142,66,84,'goal']] },
  { name: 'Windmill Run', rows: [[117,64,79],[175,67,73,'drift'],[266,67,72,'beetle'],[311,67,70],[231,68,72,'drift'],[140,67,70,'beetle'],[84,66,70,'spring'],[175,69,72],[268,69,70,'drift'],[203,67,84,'goal']] },
  { name: 'Cloudtop Farm', rows: [[267,65,76],[184,67,72,'drift'],[90,68,68,'beetle'],[145,68,70],[239,69,69,'spring'],[309,66,68,'drift'],[221,69,70,'beetle'],[128,69,68],[83,67,70,'drift'],[170,69,68,'beetle'],[257,69,84,'goal']] },
]

export const LEDGE_COLORS = [
  ['#faffab','#a4d758','#548732','#804c52','#502e4b'],
  ['#fff3b4','#ebae56','#b2683f','#9a535b','#5d3955'],
  ['#e7ffb6','#75cbb1','#398c7e','#665887','#413758'],
  ['#ffe5bc','#f3978e','#bd626e','#864f76','#533955'],
]
