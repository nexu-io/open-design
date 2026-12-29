export const ARENA = { x: 11, z: 13 };

export const COLORS = {
  player: '#50f3d2', neutral: '#fff1cd',
  rivals: ['#ff754a', '#b598ff', '#f26eb1', '#ffbd4b', '#6a9eff'],
};

export const RULES = {
  playerSpeed: 7.5, recruitRadius: 1.5, crowdLimit: 48,
  clashCooldown: 0.82, comboWindow: 5, recruitScore: 25, clashScore: 150,
  openingSeconds: 3.5, rivalRecruitDelay: 1.6, homeRecruitDelay: 7, rivalRecruitLimit: 6,
};

const stage = (name, surface, accent, crew, speed, packs, rivals, blocks) =>
  ({ name, surface, accent, crew, speed, packs, rivals, blocks });

// Packs and rivals use [x, z, count]. Props use [x, z, kind].
export const STAGES = [
  stage('Canal Corner', '#303843', '#ff9b62', 5, 2.8,
    [[-5,6,5],[5,5,5],[0,0,4],[-7,-5,4],[7,-6,4]],
    [[-6,-7,6],[6,-8,9]], [[-6,0,'van'],[5,-2,'crates']]),
  stage('Night Market', '#343344', '#f99dbc', 5, 3,
    [[-6,7,6],[6,7,5],[-8,0,6],[7,0,5],[0,-7,5]],
    [[-7,-7,8],[7,-8,10],[0,-3,9]], [[-3,0,'stall'],[3,-1,'stall']]),
  stage('Depot Dash', '#344347', '#f7ba68', 5, 3.15,
    [[0,5,7],[-7,6,5],[7,2,6],[-7,-5,6],[4,-8,5]],
    [[-7,-8,9],[7,-6,12],[0,-4,9]], [[-5,1,'crates'],[4,2,'van'],[1,-9,'crates']]),
  stage('Neon Junction', '#35364d', '#a7a0ff', 7, 3.25,
    [[-6,7,6],[6,7,6],[-7,0,5],[7,0,6],[0,-6,6]],
    [[-8,-7,10],[7,-8,13],[1,-5,10],[7,4,8]], [[-3,1,'stall'],[3,-1,'van']]),
  stage('Rooftop Rumble', '#39444b', '#9bdeb8', 8, 3.4,
    [[-7,7,6],[7,6,6],[-6,-1,7],[6,-1,6],[-3,-9,6]],
    [[-7,-7,13],[7,-8,15],[0,-5,11],[-8,3,9]], [[0,2,'crates'],[-1,-5,'crates']]),
  stage('Freight Row', '#3f3b43', '#ff936d', 8, 3.55,
    [[-7,7,7],[7,7,6],[0,4,6],[-7,-4,7],[7,-5,6],[0,-9,6]],
    [[-8,-8,13],[8,-8,16],[0,-3,12],[8,1,11]], [[-4,0,'van'],[4,-1,'van'],[0,-8,'crates']]),
  stage('Underpass', '#303b4b', '#8bd6ff', 9, 3.7,
    [[-6,7,7],[6,7,7],[-8,0,7],[8,0,6],[0,-7,7],[7,-9,5]],
    [[-8,-7,15],[7,-8,17],[0,-4,13],[-8,3,12]], [[-3,-3,'crates'],[3,-3,'crates'],[0,2,'stall']]),
  stage('The Roundabout', '#3b3949', '#e7a4ef', 10, 3.85,
    [[-6,8,7],[6,8,7],[-8,1,7],[8,1,7],[0,-8,7],[6,-8,6]],
    [[-7,-8,16],[8,-7,18],[0,-5,14],[-8,4,13],[8,4,12]], [[0,0,'stall'],[-4,-4,'crates'],[4,4,'crates']]),
  stage('Ember District', '#443643', '#ff987d', 11, 4.05,
    [[-6,8,8],[6,8,8],[-8,0,7],[8,0,7],[-6,-7,7],[6,-7,7]],
    [[-8,-9,17],[8,-9,20],[0,-6,15],[-8,3,13],[8,3,14]], [[-4,1,'van'],[4,-1,'stall'],[0,-3,'crates']]),
  stage('Last Block', '#39334b', '#ffba74', 12, 4.25,
    [[-7,8,8],[7,8,8],[0,5,7],[-8,-1,8],[8,-1,7],[0,-8,8]],
    [[-8,-8,19],[8,-8,22],[0,-5,17],[-8,4,15],[8,4,15]], [[-4,0,'stall'],[4,0,'stall'],[0,-7,'van']]),
];

export const blockRadius = kind => ({ van: 1.65, crates: 0.9, stall: 1.4 })[kind];
