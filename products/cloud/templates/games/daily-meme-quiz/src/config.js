export const RULES = {
  revealTime: 2.5,
  basePoints: 100,
  speedBonus: 100,
  streakBonus: 30,
  streakCap: 5,
  maxFrame: 0.05,
};

export const PALETTE = {
  ink: '#120c29',
  night: '#1c1339',
  violet: '#7851f1',
  lilac: '#c9a8ff',
  lemon: '#f5ff88',
  mint: '#70f4d3',
  coral: '#ff819f',
  white: '#fff9f3',
};

const question = (prompt, choices, answer, note) => ({ prompt, choices, answer, note });

export const LEVELS = [
  {
    name: 'Meme Warm-Up', topic: 'Internet classics', seconds: 17, required: 3,
    questions: [
      question('What kind of dog is the original Doge?', ['Shiba Inu', 'Corgi', 'Pug', 'Husky'], 0, 'Doge is a Shiba Inu named Kabosu.'),
      question('A Rickroll sends you to a video by which singer?', ['George Michael', 'Rick Astley', 'David Bowie', 'Elton John'], 1, 'The song is “Never Gonna Give You Up.”'),
      question('What trails behind Nyan Cat as it flies?', ['A smoke ring', 'A meteor shower', 'A rainbow', 'A row of stars'], 2, 'Nyan Cat flies through space with a rainbow tail.'),
      question('A clip loops forever. What three-letter image format is a classic choice?', ['JPG', 'TXT', 'WAV', 'GIF'], 3, 'GIF can store multiple frames for animation.'),
    ],
  },
  {
    name: 'Animal Scroll', topic: 'Very online animals', seconds: 16, required: 3,
    questions: [
      question('The “Dramatic Chipmunk” clip actually stars a…', ['Prairie dog', 'Guinea pig', 'Ferret', 'Squirrel'], 0, 'That legendary turn belongs to a prairie dog.'),
      question('What is Keyboard Cat doing in the original video?', ['Tapping a laptop', 'Playing a piano keyboard', 'Chasing a mouse', 'Standing on a drum'], 1, 'Fatso the cat appears to play an electronic keyboard.'),
      question('What vegetable sits in front of the confused cat in the “Woman Yelling at a Cat” meme?', ['Broccoli', 'Carrots', 'Salad greens', 'Corn'], 2, 'The cat, Smudge, sits behind a plate of greens.'),
      question('Which animal is the star of the “Surprised Pikachu” reaction?', ['A rabbit from a cartoon', 'A virtual pet fish', 'A real squirrel', 'An Electric-type Pokémon'], 3, 'Pikachu is an Electric-type Pokémon.'),
    ],
  },
  {
    name: 'Chat Room', topic: 'Internet shorthand', seconds: 15, required: 3,
    questions: [
      question('Someone types “BRB.” What are they promising?', ['A quick return', 'A longer reply', 'A rematch', 'A better score'], 0, 'BRB is short for “be right back.”'),
      question('TL;DR usually introduces what?', ['A spoiler warning', 'A short summary', 'A fact check', 'A time limit'], 1, 'TL;DR stands for “too long; didn’t read.”'),
      question('In forum slang, what does “lurking” mean?', ['Posting off topic', 'Editing old replies', 'Reading without posting', 'Opening too many tabs'], 2, 'A lurker reads along without joining the discussion.'),
      question('Which phrase best matches “no cap”?', ['No upper limit', 'Keep it quiet', 'Drop the subject', 'No lie'], 3, '“No cap” emphasizes that you mean it.'),
    ],
  },
  {
    name: 'Pop Rewind', topic: 'Movies and music', seconds: 14, required: 3,
    questions: [
      question('What color pill does Neo take in The Matrix?', ['Red', 'Blue', 'Green', 'Gold'], 0, 'The red pill takes Neo out of the simulated world.'),
      question('What is the name of the cowboy toy in Toy Story?', ['Andy', 'Woody', 'Rex', 'Buzz'], 1, 'Woody is one of Andy’s toys.'),
      question('Which band released “Bohemian Rhapsody”?', ['The Beatles', 'Fleetwood Mac', 'Queen', 'The Rolling Stones'], 2, 'Queen released it in 1975.'),
      question('What is the name of Shrek’s chatty traveling companion?', ['Puss', 'Gingy', 'Pinocchio', 'Donkey'], 3, 'The chatty companion is named Donkey.'),
      question('What object gives the movie Inception its famous final shot?', ['A spinning top', 'A wristwatch', 'A chess piece', 'A coin'], 0, 'The film cuts while the top is still spinning.'),
    ],
  },
  {
    name: 'Brain Glitch', topic: 'Trick questions', seconds: 13, required: 4,
    questions: [
      question('You overtake the runner in second place. What place are you in?', ['Second', 'First', 'Third', 'It depends on the lap'], 0, 'You take the place of the runner you just passed.'),
      question('Which is heavier on the same scale?', ['A kilo of steel', 'They weigh the same', 'A kilo of feathers', 'It depends on the size'], 1, 'Both samples have the same mass.'),
      question('A rooster sits on a sloped roof. Where does its egg roll?', ['Left', 'Right', 'Nowhere', 'Down the steeper side'], 2, 'Roosters do not lay eggs.'),
      question('A shepherd has 12 sheep. All but 4 wander off. How many stay?', ['8', '12', '0', '4'], 3, '“All but 4” means four sheep stayed.'),
      question('What can you hold in your right hand but never in your left hand?', ['Your left elbow', 'Your nose', 'Your right elbow', 'A cube of ice'], 0, 'Your left hand cannot reach its own elbow.'),
    ],
  },
  {
    name: 'Arcade Lore', topic: 'Video game trivia', seconds: 12, required: 4,
    questions: [
      question('Which Pac-Man ghost is red?', ['Blinky', 'Pinky', 'Inky', 'Clyde'], 0, 'Blinky is the red ghost.'),
      question('How many squares make up a standard Tetris piece?', ['Three', 'Four', 'Five', 'Six'], 1, 'The pieces are tetrominoes, each made of four squares.'),
      question('In the Legend of Zelda series, who is usually the playable hero?', ['Zelda', 'Ganon', 'Link', 'Impa'], 2, 'Link is the hero in most entries.'),
      question('What happens just before a Minecraft Creeper explodes?', ['It roars', 'It jumps', 'It whistles', 'It hisses'], 3, 'The hiss is your cue to back away.'),
      question('Which game features a cake that may be a lie?', ['Portal', 'Half-Life', 'Overwatch', 'Terraria'], 0, 'The test chambers in Portal promise cake.'),
    ],
  },
  {
    name: 'Deep Fried', topic: 'Meme history', seconds: 11, required: 4,
    questions: [
      question('What kind of room surrounds the dog in “This Is Fine”?', ['A room on fire', 'A flooded kitchen', 'A dark basement', 'An empty office'], 0, 'The dog sits with a cup while the room burns.'),
      question('The “Distracted Boyfriend” image originally came from what?', ['A music video', 'A stock photo', 'A sitcom', 'A comic panel'], 1, 'It was taken as stock photography.'),
      question('The “Is This a Pigeon?” meme shows someone pointing at what?', ['A paper plane', 'A feather', 'A butterfly', 'A drone'], 2, 'The character mistakes a butterfly for a pigeon.'),
      question('What is the two-button meme character doing as he struggles to choose?', ['Falling asleep', 'Laughing', 'Eating', 'Sweating'], 3, 'In the second panel, he wipes sweat from his face.'),
      question('What animal appears in the original “I Can Has Cheezburger?” image?', ['A cat', 'A dog', 'A hamster', 'A raccoon'], 0, 'The caption is on a photo of a cat.'),
    ],
  },
  {
    name: 'Weird Science', topic: 'Surprising trivia', seconds: 10, required: 4,
    questions: [
      question('How many hearts does an octopus have?', ['Three', 'One', 'Two', 'Four'], 0, 'Two hearts serve the gills and one serves the body.'),
      question('Which planet spins so slowly that one rotation outlasts its year?', ['Mars', 'Venus', 'Neptune', 'Jupiter'], 1, 'Venus takes longer to rotate once than to orbit the Sun.'),
      question('Which of these is botanically a berry?', ['Strawberry', 'Raspberry', 'Banana', 'Cherry'], 2, 'A banana develops from a single flower ovary and qualifies as a berry.'),
      question('What makes flamingos pink?', ['Warm weather', 'Salt water', 'Sunlight', 'Pigments in their food'], 3, 'Carotenoids in their diet tint their feathers.'),
      question('Which travels fastest through air at room temperature?', ['Visible light', 'A whistle', 'A thunderclap', 'A clap'], 0, 'Light travels far faster than sound.'),
    ],
  },
  {
    name: 'Logic Rush', topic: 'Fast brain teasers', seconds: 9, required: 4,
    questions: [
      question('Five machines make five badges in five minutes. How long for 100 identical machines to make 100?', ['5 minutes', '20 minutes', '50 minutes', '100 minutes'], 0, 'Each machine makes one badge in five minutes.'),
      question('How many times do the hands on a normal clock overlap in 12 hours?', ['12 times', '11 times', '10 times', '24 times'], 1, 'The minute hand laps the hour hand eleven times per cycle.'),
      question('Which number comes next? 1, 1, 2, 3, 5, 8…', ['10', '12', '13', '15'], 2, 'Each number is the sum of the two before it.'),
      question('A square has each corner clipped off with a small straight cut. How many sides remain?', ['4', '5', '6', '8'], 3, 'The four original sides remain, and each cut adds a new side.'),
      question('In a room of 13 people, what must at least two share?', ['A birth month', 'A birthday', 'A first initial', 'A favorite color'], 0, 'Thirteen people have only twelve birth months between them.'),
    ],
  },
  {
    name: 'Final Scroll', topic: 'The mixed finale', seconds: 8, required: 5,
    questions: [
      question('What did “floppy” originally describe in “floppy disk”?', ['A flexible magnetic disk', 'A loose cover', 'A wobbly drive door', 'A removable cable'], 0, 'The thin magnetic disk inside the casing could flex.'),
      question('Which planet is home to Olympus Mons?', ['Venus', 'Mars', 'Mercury', 'Earth'], 1, 'Olympus Mons is a giant shield volcano on Mars.'),
      question('“All your base are belong to us” came from which game?', ['Space Invaders', 'Galaga', 'Zero Wing', 'Star Fox'], 2, 'The line appears in the English intro to Zero Wing.'),
      question('What item does the stranded main character befriend in the film Cast Away?', ['A soccer cleat', 'A baseball cap', 'A beach ball', 'A volleyball'], 3, 'The castaway calls his volleyball Wilson.'),
      question('Two fair coins land heads and tails in that order. What was the chance of that exact result?', ['1 in 4', '1 in 2', '1 in 3', '1 in 8'], 0, 'There are four equally likely ordered outcomes.'),
      question('The Wilhelm scream is best known as what?', ['A dance move', 'A recurring sound effect', 'A silent-film subtitle', 'A musical instrument'], 1, 'The stock scream has appeared in many films and games.'),
    ],
  },
];
