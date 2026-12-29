import type { HubShowcaseCase } from '../modelHubs';
import type { StudioDestination } from '../creativeStudios';

export interface VideoHubTemplateEntry {
  id: string;
  title: string;
  tag: string;
  poster: string;
  /** Optional preview clip URL played on card hover/focus and inside the lightbox. */
  video?: string;
  /** Optional higher-resolution clip URL preferred inside the lightbox player. */
  videoHd?: string;
  aspectRatio: number;
  durationSec?: number;
  prompt: string;
  author?: string;
  sourceUrl?: string;
}

const LOCAL_POSTERS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob('./happywan/posters/*.jpg', { query: '?url', import: 'default', eager: true }) as Record<string, string>,
  ).map(([filePath, url]) => [filePath.split('/').pop()!.replace(/\.jpg$/, ''), url]),
);

const MP: Record<string, string> = {
  "c": "https://cdn.higgsfield.ai/",
  "d": "https://d8j0ntlcm91z4.cloudfront.net/",
  "g": "https://storage.googleapis.com/",
  "o": "https://cdn.openai.com/",
  "a": "https://openaiassets.blob.core.windows.net/",
  "b": "https://lf3-static.bytednsdoc.com/"
};

const TAGS = ["Cinema & VFX", "Story & Cinema", "Wonder & Craft", "Fashion & Visual", "Creative Ads", "Architecture & Space"] as const;

function resolveMedia(spec: string): string {
  if (spec.startsWith('local:')) return LOCAL_POSTERS[spec.slice(6)] ?? '';
  if (spec[1] === ':' && MP[spec[0]]) return MP[spec[0]] + spec.slice(2);
  return spec;
}

type HwRow = readonly [
  id: string,
  title: string,
  tagIndex: number,
  posterSpec: string,
  videoSpec: string,
  aspectRatio: number,
  durationSec: number,
  prompt: string,
];

/**
 * Curated watermark-free HD video templates for the Happywan model hub (`/model-hub/happywan`).
 * 157 visually QA'd & user-curated clips arranged in 6 chromatic narrative chapters.
 */
const ROWS: readonly HwRow[] = [
  [
    "hw-v106",
    "Star Train & Floating Snow Station",
    1,
    "c:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_123522_18372552-8648-4f68-b6e2-28e173f84f4b_thumbnail.webp",
    "d:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_123522_18372552-8648-4f68-b6e2-28e173f84f4b.mp4",
    1.7778,
    30.0,
    "Opening frame: the young man and the woman holding hands by the carriage window, warm light ahead. Shot 1 (0-6s): exterior, the sleek dark modern train with plain black carriages descends from the starry sky toward a vast sea of clouds at dawn; far below, a lonely illuminated sky platform floats above the clouds, exactly like image reference 3, covered in fresh snow. Shot 2 (6-12s): wide shot, the train glides onto the snowy floating platform and slows to a stop with a soft cloud of steam, the platform lamps glowing amber against the pale blue dawn, snow falling gently. Shot 3 (12-18s): inside the carriage, the young man with messy black hair, olive canvas jacket and leather backpack (image reference 1) looks out the frosted window and recognizes the station where his journey began, wonder and quiet emotion on his face. Shot 4 (18-24s): the woman with the silver-gray bob and wine-red trench coat (image reference 2) stands up beside him and looks at the platform with deep nostalgia, as if she has seen it many times before; she clutches her antique silver pocket watch to her chest. Shot 5 (24-30s): the carriage door slides open, cold air and snowflakes drift inside; both of them stand at the open doorway side by side, looking out at the empty snowy platform lit by the first golden rays of sunrise breaking over the clouds. Gentle emotional cinematic music with piano and swelling strings, soft wind and snow ambience, no dialogue, anamorphic film look, consistent faces and costumes."
  ],
  [
    "hw-v098",
    "4km Ring-Hull Over Drowned Megacity",
    0,
    "c:user_3BVVTCH8PRxZGkT1lAdWj1ga0YV/hf_20261109_222745_9a2028bb-5fda-4cac-b70e-3ec0cc6513d7_thumbnail.webp",
    "d:user_3BVVTCH8PRxZGkT1lAdWj1ga0YV/hf_20261109_222745_9a2028bb-5fda-4cac-b70e-3ec0cc6513d7.mp4",
    1.7778,
    15.0,
    "A four-kilometre ring-hull descends out of a storm onto a drowned city, and the sea opens beneath it.\n\nPLATE. Dusk on an ocean planet: a drowned megacity of bronze-black monoliths standing half-submerged in a flat, mirror-calm sea, a red star sitting three degrees above the horizon, a wall of black storm cloud advancing from behind camera. Rain sheets from the cloud base in ragged curtains. The water is one dark mirror broken only by slow, heavy swells, and every tower wears a skin of running water. The one thing moving in the background is a distant line of rain sweeping across the water toward the city.\n\nShot 1 — 0.0–5.0s, EWS, water-level at 0.3 m, locked dolly, skiff on the right third. First frame: flat mirror sea, the red sun bleeding on the water, drowned towers in silhouette. Then the storm wall ahead swells and the Ark's underside breaks through it — a colossal ring hull, four kilometres wide, coming down in absolute silence, rain pouring off its rim in eight thin waterfalls. A lone skiff crosses the lower right of frame, tiny, throwing a V of wake. Out going state: the hull's shadow sweeps over the camera and the mirror goes black.\n\nHard cut.\n\nShot 2 — 5.0–10.5s, MCU, low over the water, gimbal float. First frame: the sea bulging up into a ring wave, bronze-black towers emerging streaming water in sheets. The sea pushes outward at four metres per second and the skiff rises over the surge, hull slapping down hard. Above it, the Ark's rim lights ignite one segment at a time with a deep electrical crack, and a beam of pale light comes down through the rain curtain, lighting millions of suspended particles like copper dust. Out going state: the ring wave slams the camera and the frame floods white with spray.\n\nHard cut.\n\nShot 3 — 10.5–15.0s, WS, worm's-eye from between two towers, crane rise. First frame: spray dripping off an antenna overhead, then the camera rises between the monoliths and the whole ring hull fills the sky above the city, its underside a cathedral of ribs and scale. The central ringlight detonates into full brightness; the storm ceiling tears open into hard god-rays; water on every surface lifts and falls upward as fine rain. The hull begins to turn, slow as a planet. Out going state: the light burns the frame to ember-orange and the last raindrops hang in the air.\n\nCAMERA LAW. 24mm anamorphic primary, 2.39:1, 24 fps, 180-degree motion blur, three depth layers at all times, negative space running 80/20 to the right. The camera is never level with the horizon: 0.3 m over the water in shot 1, water-skimming gimbal in shot 2, worm's-eye crane rise in shot 3. Every cut lands on a physical event — the shadow arriving, the wave striking, the ringlight igniting.\n\nGRADE AND AUDIO. Ember-night: copper, basalt black, ember red. Contrast pushed high with blacks crushed. One key light: the red star low behind the Ark, halation blooming through the rain, wet surfaces reflecting every practical. Diegetic sound only: open-sea swell and rain hiss as ambient bed, plus a sub-bass pressure thrum from the hull, a long metal groan rolling across the water, a surge hiss as the sea parts, a hard sheet of water splashing off a tower, a deep electrical ignition crack, and a distant water roar. No music, no score, no bgm, no subtitles.\n\nCONSTRAINTS. Count of spacecraft: one. Count of visible humans: zero. Count of on-screen text: zero."
  ],
  [
    "hw-v013",
    "Gold-Leaf Portrait Dive Into Molten Gold",
    3,
    "c:user_37P1kC0OZCZEvRAhGTo0hq0S9O6/hf_20260220_123648_c7f26332-74db-4f0d-8b13-2260bd67e82d_thumbnail.webp",
    "d:user_37P1kC0OZCZEvRAhGTo0hq0S9O6/hf_20260220_123648_c7f26332-74db-4f0d-8b13-2260bd67e82d.mp4",
    0.7494,
    10.0,
    "The woman opens her eyes, looks at her lollipop, then at the viewer and the camera flies inside her brain, where there is a sea of melted gold."
  ],
  [
    "hw-v133",
    "Chameleon Color-Shift Ultra-Macro",
    2,
    "local:hw-v133",
    "o:sora/videos/chameleon.mp4",
    0.5625,
    40.0,
    "This close-up shot of a chameleon showcases its striking color changing capabilities."
  ],
  [
    "hw-v065",
    "Santorini Blue Hour Aerial",
    5,
    "local:hw-v065",
    "o:sora/videos/santorini.mp4",
    1.7778,
    8.5,
    "Aerial view of Santorini during the blue hour, showcasing the stunning architecture of white Cycladic buildings with blue domes. The caldera views are breathtaking, and the lighting creates a beautiful, serene atmosphere."
  ],
  [
    "hw-v125",
    "First-Person Tactile Hand ASMR",
    4,
    "local:hw-v125",
    "b:obj/eden-cn/lapzild-tss/ljhwZthlaukjlkulzlp/user-upload/4uec3mljdqggc.mp4",
    1.7778,
    8.1,
    "Immersive first-person hand ASMR video. Close-up shot, under warm, soft lighting. A pair of slender hands gently triggers different objects in sequence: the light scratching of frosted glass, rubbing of plush fabric, gentle tapping on an acrylic board, light pinching of bubble wrap, and lightly running fingers across a wooden comb's teeth. Finger movements are slow and gentle. Pure, natural trigger sounds with no background music; the visual atmosphere is relaxing and healing."
  ],
  [
    "hw-v113",
    "Young Man Reading on Floating Cloud",
    1,
    "local:hw-v113",
    "o:sora/videos/man-on-the-cloud.mp4",
    1.7778,
    20.0,
    "A young man at his 20s is sitting on a piece of cloud in the sky, reading a book."
  ],
  [
    "hw-v087",
    "Moonlit Blue Butterflies & White Rabbit",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_004545_b29f61a0-ae0a-4219-a544-e3efaef040b2_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_004545_b29f61a0-ae0a-4219-a544-e3efaef040b2.mp4",
    1.7778,
    6.0,
    "A continuous 6-second cinematic shot. The woman slowly tilts her head farther backward, her eyes closed, breathing softly. The blue butterflies resting on her face gently flutter their wings. Several butterflies lift off and spiral upward, while others fly naturally around her. Her wet hair shifts subtly, delicate ripples spread across the dark water, and the white daisies sway gently. The white rabbit remains still in the background.\n\nThe camera performs a very slow, smooth push-in toward her face. Dreamlike, haunting, ethereal atmosphere. Realistic organic motion, delicate blue moonlight, natural film grain, cinematic photorealism.\n\nPreserve the exact original image, composition, anatomy, lighting, and textures. No CGI, no morphing, no exaggerated movements, no cuts, no music."
  ],
  [
    "hw-v107",
    "Frostfire Titan Dragon Ice-Dive Epic",
    0,
    "c:user_3ENj5kKJXGJr7RgmINfo4zdhKbh/hf_20261027_185220_b5b97701-15d3-4c15-abb9-00f538b43068_thumbnail.webp",
    "d:user_3ENj5kKJXGJr7RgmINfo4zdhKbh/hf_20261027_185220_b5b97701-15d3-4c15-abb9-00f538b43068.mp4",
    0.5625,
    30.0,
    "Ultra-photorealistic cinematic fantasy, one continuous vertical shot sequence, IMAX-scale, Unreal Engine 5 quality, natural motion blur.\n\nTHE DRAGON: one colossal ancient Frostfire Titan dragon. Massive muscular chest, broad shoulders, thick arched neck, two powerful forelegs, two heavy hindlegs, two enormous wings, one long thick tail ending in a broad horizontal crystalline ice fluke like a whale's tail. About 80% of the body is covered in jagged white-blue glacial ice armor with translucent crystalline spikes along the head, neck, shoulders, wing edges and tail. Beneath the ice is black volcanic basalt skin with thin glowing amber-orange magma cracks, strongest on the chest, neck and wing membranes. Wings have dark volcanic membranes with glowing orange veins and frosted icicle edges. Head has a crown of swept-back ice horns, a long predatory muzzle with icy fangs, and glowing amber-orange eyes. Exactly one head, four legs, two wings, one tail. Same design in every moment.\n\n0-5s: Low angle. The dragon stands proudly on the snowy black-rock summit of a jagged mountain above a vast frozen ocean, chest raised, head high, wings half open, claws gripping the rock, ice tail fluke curled behind him. Dark storm clouds drift, distant peaks in mist, a low sun on the horizon.\n\n5-10s: He crouches, compresses his hindlegs and launches straight up in an explosive vertical leap. Rocks break away from the summit. Camera tilts up from below, showing the strain of his chest and hindquarters as he rockets skyward.\n\n10-14s: He spreads both wings to full span and performs exactly ONE colossal downstroke. The membranes flex under pressure, the blast pushes clouds and mist away, and he surges much higher. Wings then stay extended as he glides upward on momentum. No repeated flapping.\n\n14-19s: At the peak of the climb he slows, pitches his head down, and rotates into a perfectly vertical headfirst dive. Wings fold tight against his body, legs tuck in, tail straight behind. Camera follows from above as he plunges like a spear toward the frozen ocean far below, accelerating, the ice surface rushing closer. He does not pull up.\n\n19-23s: He strikes the ice HEADFIRST at tremendous speed. The ice explodes in a circular fracture, massive slabs launch upward, a huge column of water and shattered ice crystals erupts into the air with sparkling spray in the sunset light. His whole body drives through the hole. He is completely unharmed.\n\n23-30s: Seamless underwater tracking shot in dark blue water with falling ice chunks and a cloud of bubbles. Wings stay folded tight against his body, legs tucked, fully streamlined. His spine undulates and the broad ice fluke beats up and down like a dolphin, propelling him fast and deep. Streams of heated vapor bubbles trail from the glowing orange magma cracks, the orange glow vivid against the cold blue. No flames underwater.\n\nSound: wind and storm, rock cracking, a single thunderous wingbeat, rushing air, a massive ice-shattering impact, then muffled deep underwater rumble and bubbles. No music, no dialogue.\n\nNo extra limbs, no extra heads or wings, no morphing, no fire breath, no cartoon look, no plastic textures, no text, no logos."
  ],
  [
    "hw-v069",
    "Koi Pond Bo-Staff Martial Arts",
    1,
    "local:hw-v069",
    "a:$web/nf2/blog-final2/audio/20250929_0337_New%20Video_simple_compose_01k6ags3ztfg8a2xme8kbghq3h%20%281%29.mp4",
    1.75,
    10.1,
    "Martial artist doing a bo-staff kata waist-deep in a koi pond"
  ],
  [
    "hw-v129",
    "Robotic Welding Arms Car Factory",
    4,
    "c:user_3JDZ68hDvjPEG7rYJnPCY2rsx71/hf_20261006_122513_321d7889-00eb-4162-b780-7ae4545a39f3_thumbnail.webp",
    "d:user_3JDZ68hDvjPEG7rYJnPCY2rsx71/hf_20261006_122513_321d7889-00eb-4162-b780-7ae4545a39f3.mp4",
    0.5625,
    5.0,
    "Large automated car factory with rows of orange robotic arms welding car bodies, sparks flying, rhythmic motion, slow tracking shot, cinematic, cold white and steel gray, subtle film grain, no people, realistic."
  ],
  [
    "hw-v110",
    "Colossal Canyon Creature Drone Pullback",
    0,
    "c:user_3BLmG3tyLHDGrlAIKvlSb4JvAAq/hf_20261125_141513_79d9ebda-98aa-4e24-b473-7944d041fa90_thumbnail.webp",
    "d:user_3BLmG3tyLHDGrlAIKvlSb4JvAAq/hf_20261125_141513_79d9ebda-98aa-4e24-b473-7944d041fa90.mp4",
    0.5625,
    12.2,
    "Real documentary drone footage, one continuous take, no cuts. The drone drifts very slowly backward and slightly upward in a straight line, smooth and stable, keeping the whole creature, the cliff edge and the tiny lone person standing on the cliff in frame for the entire shot. No orbit, no rotation, no zoom, no sudden moves. The colossal pale creature draped over the cliff is enormous, heavy and almost still: its head stays in the same position and does not turn; only a very slow, deep breathing rise and fall of its back, like a sleeping animal. Its long fabric-like tendrils hang down the cliff and sway slightly and slowly in the wind, with real weight and inertia, loose ends fluttering. Fine sand and dust stream continuously off the tendrils and drift down into the canyon, carried sideways by the wind. Far below, the river flows naturally, light glinting on the water. Heat haze shimmers over the distant plateau. Sound: constant strong desert wind gusting and howling through the canyon, sand hissing, faint distant rushing river echoing from below, occasional small pebbles falling off the cliff, a very deep slow low-frequency breath. No music, no speech, no text."
  ],
  [
    "hw-v010",
    "Sizzling Flame Wok Macro",
    4,
    "local:hw-v010",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__wok.mp4",
    1.7778,
    8.0,
    "A handheld shot follows a wok as it’s expertly flicked, sending vibrant, sizzling vegetables tumbling over themselves in a flash of motion and steam. Audio: a metallic clank and a sharp whoosh."
  ],
  [
    "hw-v139",
    "Intricate Origami Cat Paper Diorama",
    2,
    "local:hw-v139",
    "g:gdm-deepmind-com-prod-public/media/media/veo__controls__match-style__output-2.mp4",
    1.7778,
    8.0,
    "Rendered in an intricate origami art style using complex, angular folds and crisp creases. A multi-layered diorama depicts a cute neighborhood street entirely from folded paper – houses with sharp rooflines, precise white picket fences, and layered, geometric flowers and rose bushes in vibrant paper hues. Focused lighting enhances the dimensionality. A vibrant origami cat, its body segmented by distinct, sharp folds, moves with articulated, deliberate steps along the paper sidewalk. Its limbs shift segment by segment, maintaining crisp creases as it progresses. The viewpoint tracks smoothly alongside the cat, revealing successive layers of the detailed papercraft neighborhood scrolling past, enhancing the scene's geometric depth and dimensionality."
  ],
  [
    "hw-v023",
    "Twin-Sun Desert Planet Train Station",
    1,
    "c:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_100522_6ba1470b-b34c-4388-a554-9e33def7fbf6_thumbnail.webp",
    "d:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_100522_6ba1470b-b34c-4388-a554-9e33def7fbf6.mp4",
    1.7778,
    30.0,
    "Opening frame: close-up of the young man inside the warm train carriage. Shot 1 (0-6s): exterior wide shot, the sleek dark train descends through thin amber clouds toward a vast desert planet under two setting suns, a lonely station of rusted iron and cracked glass domes standing on a mesa. Shot 2 (6-12s): the train glides into the station with a long hiss of steam, dust swirling across empty platforms, a flickering old station sign with unreadable glyphs. Shot 3 (12-18s): the carriage door opens; the young man with messy black hair, olive canvas jacket and leather backpack (image reference 1) steps down onto the dusty platform, shielding his eyes from the golden light, wind tugging at his scarf. Shot 4 (18-24s): the woman with the silver-gray bob and wine-red trench coat (image reference 2) follows and stands beside him, she checks her antique silver pocket watch and glances at the departing time, her coat fluttering in the warm wind. Shot 5 (24-30s): slow wide crane shot rising over the two small figures walking side by side along the long empty platform toward the glass-domed town beyond, long shadows cast by the twin suns, the train waiting behind them. Gentle cinematic music continues with warm acoustic guitar joining piano and strings, wind ambience, no dialogue, anamorphic film look, consistent faces and costumes."
  ],
  [
    "hw-v122",
    "Blueprint Isometric Tower Simulation",
    5,
    "c:user_3JDZ68hDvjPEG7rYJnPCY2rsx71/hf_20261006_131019_425eebac-1a25-4788-990b-e75a4d6208ef_thumbnail.webp",
    "d:user_3JDZ68hDvjPEG7rYJnPCY2rsx71/hf_20261006_131019_425eebac-1a25-4788-990b-e75a4d6208ef.mp4",
    0.5649,
    5.0,
    "Camera dives down close to the ground of the digital simulation: white trucks arrive in perfect sequence along gold paths, a crane lifts a white steel beam that slides precisely into place on the first try. Clean flawless computer simulation. Sound: precise soft digital ticks, airy electronic tone, no music, no voices."
  ],
  [
    "hw-v032",
    "90s Cel Anime Flames in Eyes",
    0,
    "c:user_2zP3dg3BGPslVk9HYwev7Jyqb2b/hf_20261112_143941_f7498128-d977-4f41-b925-88dab912ba37_thumbnail.webp",
    "d:user_2zP3dg3BGPslVk9HYwev7Jyqb2b/hf_20261112_143941_f7498128-d977-4f41-b925-88dab912ba37.mp4",
    1.3529,
    5.0,
    "[Using image_HGPTAh.png as start frame] A 5-second 1990s dark fantasy adult animated series shot, maintaining the exact gritty 2D cel animation style, thick jagged black ink outlines, comic crosshatching, and VHS rip grain of the reference image. The sorrowful woman's face remains still in tragic shock, her glistening tear-filled eyes trembling slightly without blinking. Inside her glossy dark irises, the reflected crimson and orange flames flicker, dance, and roar upward dynamically. Stylized 2D tongues of red-orange firelight and glowing embers lick and shimmer across the bottom edge of the frame, casting rhythmic, flickering warm firelight reflections across her crimson skin, lower eyelids, and nose bridge. The thin stray strand of dark hair crossing diagonally over her face sways gently in the hot wind, while the pale-teal moonlight rim highlight shimmers faintly along the upper hair edges. Traditional 2D hand-drawn cel animation physics (stepped 12fps motion on twos) for the fire and hair movement, ultra-slow micro-zoom toward the eyes, authentic 1997 HBO Spawn and MTV The Maxx broadcast texture, constant organic 16mm film grain and VHS scanlines --duration 5"
  ],
  [
    "hw-v040",
    "Translucent Candy Keyboard ASMR",
    4,
    "local:hw-v040",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__keyboard.mp4",
    1.7778,
    8.0,
    "A keyboard whose keys are made of different types of candy. Typing makes sweet, crunchy sounds. Audio: Crunchy, sugary typing sounds, delighted giggles."
  ],
  [
    "hw-v141",
    "Papercraft Coral Reef Underwater World",
    2,
    "local:hw-v141",
    "o:sora/videos/origami-undersea.mp4",
    1.7778,
    20.0,
    "A gorgeously rendered papercraft world of a coral reef, rife with colorful fish and sea creatures."
  ],
  [
    "hw-v121",
    "Snowy Tokyo Cherry Blossoms Street",
    1,
    "local:hw-v121",
    "o:sora/videos/tokyo-in-the-snow.mp4",
    1.7778,
    17.1,
    "Beautiful, snowy Tokyo city is bustling. The camera moves through the bustling city street, following several people enjoying the beautiful snowy weather and shopping at nearby stalls. Gorgeous sakura petals are flying through the wind along with snowflakes."
  ],
  [
    "hw-v123",
    "Amalfi Coast Cliffside Church Aerial",
    5,
    "local:hw-v123",
    "o:sora/videos/amalfi-coast.mp4",
    1.7778,
    20.0,
    "A drone camera circles around a beautiful historic church built on a rocky outcropping along the Amalfi Coast, the view showcases historic and magnificent architectural details and tiered pathways and patios, waves are seen crashing against the rocks below as the view overlooks the horizon of the coastal waters and hilly landscapes of the Amalfi Coast Italy, several distant people are seen walking and enjoying vistas on patios of the dramatic ocean views, the warm glow of the afternoon sun creates a magical and romantic feeling to the scene, the view is stunning captured with beautiful photography."
  ],
  [
    "hw-v111",
    "Frozen Methane Sea & Awakening Monolith",
    0,
    "c:user_3MU0UMxYMZSA2UOTbjGzmoZpDAj/hf_20261123_181258_16d7549b-793a-4a9b-a952-5ec5bd6a59e6_thumbnail.webp",
    "d:user_3MU0UMxYMZSA2UOTbjGzmoZpDAj/hf_20261123_181258_16d7549b-793a-4a9b-a952-5ec5bd6a59e6.mp4",
    2.3319,
    15.0,
    "A survey hauler races across a frozen methane sea as a kilometre-tall alien monolith wakes above it.\n\nThe place is a moon of a banded gas giant: a black ice sheet crazed with blue fracture lines, knee-high ground fog of cryo-vapour sliding right to left, and a horizon owned by a single leaning arc of obsidian 800 metres tall, its surface pitted and rimed. Banded ochre and slate sky fills the top half of frame; low raking dawn light enters from screen right.\n\nThe only crew is one pilot, visible only as a silhouette inside the hauler's bubble cockpit, amber visor down, collar zipped to the chin, both hands on a worn yoke. The hauler is a wedge of scuffed white composite on four turbine pods, its cargo rack strapped with sensor drums.\n\n0.0–4.0s · EWS, one metre over the ice, drone tracking right to left at 14 m/s. First frame: the hauler small at five percent of frame, dragging a hard white plume of frost, the monolith a black slab against the banded sky. Turbine wash flings ice grit into the lens.\n\nHard cut.\n\n4.0–8.5s · MS, gimbal running alongside the front quarter at roof height. Amber cockpit glow pulses on the frozen crust; behind the ship, veins of light ignite across the monolith's surface in a spreading wave, each seam snapping alight and throwing its reflection across the ice beneath the hull.\n\nHard cut.\n\n8.5–12.0s · WS from ice level, camera 20 cm off the ground. A seam along the monolith's spine opens and a pillar of white light punches straight up into the sky; the pressure wave lifts a wall of ice shards that tumble and spin past the lens. The hauler banks hard right, nose lifting.\n\nHard cut.\n\n12.0–15.0s · EWS, crane rising from ice level to 30 m over three seconds. The hauler clears a widening black chasm as the shelf behind it breaks into slabs and drops away; the beam widens overhead, halation blooming across the upper frame; outgoing frame holds the fractured plain and the leaning monolith.\n\nCamera: 21:9 anamorphic, 32mm anamorphic primary lens, 24fps with 180-degree shutter, camera always below the horizon line, one anamorphic flare streak dragged from the beam.\n\nPalette slate, cryo-cyan and amber; contrast pushed high with blacks crushed; the key light is the beam itself, cold and enormous, against warm amber practicals inside the cockpit; heavy halation around the light pillar.\n\nAudio: wind screaming over ice, turbine whine, ice cracking in gunshot reports, a sub-bass pressure swell as the monolith wakes, one distant low brass note rising under the final shot, no dialogue.\n\nCount of visible people: one. Count of monoliths: one. Count of hard cuts: three. Count of on-screen text: zero."
  ],
  [
    "hw-v094",
    "Alpine Blizzard Explorers",
    4,
    "local:hw-v094",
    "a:$web/nf2/blog-final2/audio/20250917_1550_Two%20mountain%20explorers%20in%20bright%20technical%20shells%2C%20ice%20crusted%20faces%2C%20eyes%20narrowed%20with%20urgency%20sho_simple_compose_01k5cxxqm3f3as63704h22e6vp%20%281%29.mp4",
    1.7778,
    5.1,
    "Two mountain explorers in bright technical shells, ice crusted faces, eyes narrowed with urgency shout in the snow, one at a time"
  ],
  [
    "hw-v137",
    "Glass Sphere Miniature Zen Garden",
    2,
    "local:hw-v137",
    "o:sora/videos/zen-garden-gnome.mp4",
    1.7778,
    10.0,
    "A close up view of a glass sphere that has a zen garden within it. There is a small dwarf in the sphere who is raking the zen garden and creating patterns in the sand."
  ],
  [
    "hw-v034",
    "Tokyo Twilight Crosswalk Hand-in-Hand",
    1,
    "c:user_31PvWA8v3PCZgftUy8HL0daZVXO/hf_20260321_170031_f456529b-83b5-488b-9e03-9d6bceba0044_thumbnail.webp",
    "d:user_31PvWA8v3PCZgftUy8HL0daZVXO/hf_20260321_170031_f456529b-83b5-488b-9e03-9d6bceba0044.mp4",
    1.7778,
    12.0,
    "Camera starts at street level on a busy Tokyo crosswalk at early night, medium-wide, following the flow of pedestrians from behind. A Japanese office worker in a suit rushes close past the lens holding a takeaway coffee cup that almost spills, slight slow motion, city lights streak softly behind him."
  ],
  [
    "hw-v088",
    "Rotating Neon Hollow Cube in Canyon",
    5,
    "c:user_34H6sUUhDnTPhcKcY1Q5kIY32No/hf_20260214_183933_3cada993-678a-4824-a95b-bca99eda832b_thumbnail.webp",
    "d:user_34H6sUUhDnTPhcKcY1Q5kIY32No/hf_20260214_183933_3cada993-678a-4824-a95b-bca99eda832b.mp4",
    1.7933,
    10.0,
    "Cinematic 10-second shot: Canyon opens into massive hollow cube structure rotating slowly. Purple frame edges (280%) with cyan light nodes at corners (300%). Cube rotates on diagonal axis creating hypnotic geometric motion. Camera approaches then enters cube interior. Internal grid patterns visible on all six faces. Warm gold particles (250%) orbit inside cube. Beat sync: cube rotation syncs to kick (quarter turn every 2 seconds). Architectural groove. Geometric hypnosis. 4K quality. Music video aesthetic."
  ],
  [
    "hw-v089",
    "Desert Sandstorm Stone Deity",
    0,
    "c:user_3MnPG8z0LpQDWgK1AxyjOCCTgY7/hf_20261206_215220_6a6edb6a-bd55-42ae-b227-6c12182fd356_thumbnail.webp",
    "d:user_3MnPG8z0LpQDWgK1AxyjOCCTgY7/hf_20261206_215220_6a6edb6a-bd55-42ae-b227-6c12182fd356.mp4",
    1.7778,
    6.0,
    "Wide shot: a man, seen from behind and dressed in protective gear against the sand, stands in a desert, looking upward. In the sky, a gigantic head of a deity appears—it looks as though it were carved from stone, resembling a Greek god. The expression is serious and wrathful—or perhaps, more accurately, stern. Its eyes glow with a blinding blue light. Clouds of sand sweep across the frame. Scattered throughout the desert are large fragments of statues, embedded in the ground. The cloak of the figure on the ground flutters violently in the wind; he stands with his legs planted wide apart, one hand shielding his eyes from the sand. In the distance, faint electrical discharges are visible. Animation at 8 frames per second. The style is reminiscent of the animation in *Arcane* (rys_01.jpg)."
  ],
  [
    "hw-v134",
    "Emerald Luminous Strands Convergence",
    4,
    "c:user_3GM6t60RjtSllTnJm5iYEwsgt4T/hf_20260713_145813_2fcf486f-0180-4b58-bce5-dce27956333e_thumbnail.webp",
    "d:user_3GM6t60RjtSllTnJm5iYEwsgt4T/hf_20260713_145813_2fcf486f-0180-4b58-bce5-dce27956333e.mp4",
    1.7778,
    5.0,
    "A dark reflective space filled with thin luminous strands moving chaotically in different directions, representing scattered customer conversations.\nThe camera rapidly pushes forward through the tangled strands with strong parallax, subtle handheld movement and motion blur at the edges.\nAs the camera reaches the center, every strand suddenly bends into smooth, precise paths and merges into one powerful emerald stream racing forward.\nThe stream creates a sharp pulse of light across the reflective floor.\nThen — sudden freeze.\nFinal frame: one clean emerald path extending into the distance, perfectly still, surrounded by deep black space.\nRHYTHM:\n0.0–2.0s: chaotic strands, fast forward push.\n2.0–3.5s: strands organize and merge.\n3.5–4.5s: light pulse, brutal stillness.\nVIBE:\nFast growth. Clarity from chaos. Premium, intelligent, confident.\nCAMERA:\nAggressive low-angle push-in, slight Dutch tilt, shallow depth of field, realistic motion blur.\nLIGHTING:\nHard white highlights, restrained emerald glow, glossy reflections, cinematic contrast."
  ],
  [
    "hw-v041",
    "Claymation Orchestra Conductor",
    2,
    "local:hw-v041",
    "a:$web/nf2/blog-final2/audio/Copy%20of%2020250918_1431_a%20claymation%20conductor%20conducts%20a%20claymation%20orchestra_simple_compose_01k5fbtf2cfrtvxgmj5fv44r02%20%282%29.mp4",
    1.7778,
    10.1,
    "a claymation conductor conducts a claymation orchestra"
  ],
  [
    "hw-v039",
    "Editorial Emerald Silk Gown",
    3,
    "c:user_2zNwbf39zZN02pubgFGDT8wwaNX/hf_20260201_104929_85c87e75-88e9-457f-9367-8512b2b00533_thumbnail.webp",
    "d:user_2zNwbf39zZN02pubgFGDT8wwaNX/hf_20260201_104929_85c87e75-88e9-457f-9367-8512b2b00533.mp4",
    0.6667,
    5.0,
    "model creatively posing, wind blowing trough her hair, creative camera movement"
  ],
  [
    "hw-v120",
    "Volcanic Blizzard Antique Black Door",
    5,
    "c:user_3MrPrvzP3vJf23KAI0LRRhuCRqQ/hf_20261201_080704_cd5cd773-5353-4851-8b8b-df29e86ec58e_thumbnail.webp",
    "d:user_3MrPrvzP3vJf23KAI0LRRhuCRqQ/hf_20261201_080704_cd5cd773-5353-4851-8b8b-df29e86ec58e.mp4",
    0.5625,
    4.0,
    "A photorealistic cinematic high-angle aerial shot of a solitary man walking toward an isolated antique black wooden door in a vast, windswept volcanic landscape during a severe winter blizzard.\nThe man walks slowly and steadily toward the door, leaning slightly forward against the powerful icy wind. Each heavy step leaves a natural footprint in the thin layer of snow covering the black volcanic sand.\nHis long dark brown fur coat sways heavily with each step, while the ivory feathers attached to his clothing flutter independently in the strong wind. His long black hair blows backward naturally.\nFine powder snow sweeps horizontally across the black terrain in irregular, layered streaks. Occasional gusts partially obscure the man and the door, creating realistic atmospheric depth and visibility.\nThe isolated wooden door remains completely stationary, preserving its original arched design, weathered black wood, antique silver ring handle and snow-covered frame.\nThe camera performs an extremely slow, smooth aerial push-in from an elevated oblique angle, maintaining the original composition and the vast distance between the man and the door. The surrounding landscape feels immense, desolate and overwhelmingly cold.\nAuthentic live-action cinematography, realistic human movement, physically accurate wind and snow behavior, natural overcast daylight, muted charcoal gray and dark earthy brown tones, subtle 35mm film grain, high-end artistic fashion campaign, documentary-level realism.\nPreserve the original landscape, character identity, costume design, door proportions and color grading. No wreath visible, no additional objects, no glowing portal, no supernatural effects, no landscape morphing, no artificial CGI appearance, no sudden camera movements. One continuous cinematic shot."
  ],
  [
    "hw-v058",
    "Giant Minotaur in Soviet Elevator",
    0,
    "c:user_3KUKcki8qEI5G0ZOiW2jH2OOW1R/hf_20261030_161052_e4601f8a-344f-4137-934e-e54a3d254b9d_thumbnail.webp",
    "d:user_3KUKcki8qEI5G0ZOiW2jH2OOW1R/hf_20261030_161052_e4601f8a-344f-4137-934e-e54a3d254b9d.mp4",
    1.7778,
    4.0,
    "HUGE MINOTAUR with realistic brown bull head wearing winter jacket squeezed inside an ancient little Soviet apartment building elevator, massive horns barely fitting under ceiling. Tiny unsmiling elderly female neighbor with two shopping bags stretches past one horn to press elevator button. The two awkwardly acknowledge each other with a nod. Wide camera from elevator entrance captures both figures and surroundings. Four seconds. Horizontal 16:9 widescreen full-frame cinema composition with all action clearly visible across the frame. Premium dark fantasy live action photoreal filmmaking blended with raw Russian late-autumn realism. Detailed real-world textures, realistic expressive faces, believable creature VFX. Moving cinematic documentary camera, no captions, no subtitles, no written titles, no logos or watermarks. Quiet awkward dark humor, not cartoonish."
  ],
  [
    "hw-v108",
    "Broken Glass Dome Star Train",
    1,
    "c:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_103614_93c84c2c-6e53-43ed-8aea-f7d1bd8ec7b8_thumbnail.webp",
    "d:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_103614_93c84c2c-6e53-43ed-8aea-f7d1bd8ec7b8.mp4",
    1.7778,
    30.0,
    "Opening frame: wide shot inside the broken glass dome at twilight, light motes rising. Shot 1 (0-6s): night falls over the desert; the young man with messy black hair, olive canvas jacket and leather backpack (image reference 1) and the woman with the silver-gray bob and wine-red trench coat (image reference 2) walk back along the station platform toward the waiting dark train, its windows glowing amber, the train whistle echoing. Shot 2 (6-11s): they board; the train departs with a burst of steam and lifts off from the mesa into a sky full of stars. Shot 3 (11-18s): inside the dim carriage, the young man has fallen asleep against the window; the woman sits alone across from him and quietly opens her antique silver pocket watch; extreme close-up: its hands are turning slowly backward. Shot 4 (18-24s): she looks at her reflection in the dark window glass, but the reflection shows a little girl in a small wine-red coat holding the same pocket watch, gazing back at her; the woman's eyes fill with tears. Shot 5 (24-30s): she gently closes the watch as the young man stirs; she quickly composes herself and looks away; exterior wide shot of the train gliding past a huge glowing violet nebula. Melancholic cinematic music with solo cello and piano, train rhythm, no dialogue, anamorphic film look, consistent faces and costumes."
  ],
  [
    "hw-v140",
    "Painted Paper Birds Into Gold Sun",
    2,
    "c:user_3EWkj5Ej18lxqr3M3ms7AJPskO4/hf_20261125_223841_8a1a10cf-b484-4454-943f-3e9811640364_thumbnail.webp",
    "d:user_3EWkj5Ej18lxqr3M3ms7AJPskO4/hf_20261125_223841_8a1a10cf-b484-4454-943f-3e9811640364.mp4",
    1.7778,
    5.0,
    "The paper birds with sketched and painted wings glide and flutter gently through the air, their paper wings flapping softly and naturally as they drift forward and slightly upward. The scene begins in gloomy, muted cool gray-blue lighting, and gradually transitions as warm golden-yellow sunlight enters and spreads across the frame like sun and hope, illuminating the birds and softening the mood. Preserve the exact paper textures, depth of field, and painterly 3D brush strokes, with smooth steady camera motion and no jerky movement."
  ],
  [
    "hw-v042",
    "Aerial Horses Spiral Breakaway",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_134601_c1369e06-d532-4a23-8c66-aa1b12e7d650_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_134601_c1369e06-d532-4a23-8c66-aa1b12e7d650.mp4",
    1.7778,
    8.0,
    "Seamless continuation of the existing overhead aerial shot. Preserve the exact cobalt-blue environment, black horses, crimson silk dress, lighting and cinematic realism.\n\nThe camera begins in a rotating bird’s-eye perspective above the circular formation of galloping horses. Their movement accelerates into a powerful, tightly synchronized spiral around the dancing woman.\n\nSuddenly, the spiral breaks apart. The horses surge outward in multiple directions, galloping powerfully across the blue landscape, creating spectacular expanding patterns.\n\nSimultaneously, the camera performs a dramatic twisting aerial dive, descending rapidly through the opening formation while rotating smoothly toward the dancer.\n\nShe continues her hypnotic spinning dance, her original crimson silk extensions unfurling naturally in the air. Preserve the exact dress design, length, volume and fabric structure.\n\nThe camera sweeps close above the dancer, then banks upward in one final fluid movement, revealing the horses racing toward the distant horizon while she remains alone in the center.\n\nComplex continuous camera motion, breathtaking aerial perspective, realistic galloping mechanics, natural motion blur, dramatic spatial depth, seamless choreography, no cuts, no morphing, no collisions, no costume changes."
  ],
  [
    "hw-v056",
    "Symmetrical Green Doors Corridor",
    5,
    "c:user_38I9Tob4CnyftScpo3emLgvHuMO/hf_20261128_204937_bde18690-c1a7-4c3a-b2ce-000e46d0b75a_thumbnail.webp",
    "d:user_38I9Tob4CnyftScpo3emLgvHuMO/hf_20261128_204937_bde18690-c1a7-4c3a-b2ce-000e46d0b75a.mp4",
    1.3333,
    8.1,
    "Symmetrical corridor of identical green doors, they slam shut one after another toward camera in rapid succession. Hard cut: overhead shot of a narrow night street, the young man in a dark cloak walking fast exactly along the center line. Hard cut: low angle through a crimson lattice window, silhouettes of two men whispering, no audible words. Hard cut: horse hooves kicking up dust. Fast, aggressive pacing. STYLE: hyperrealistic, shot on 35mm film camera, Kodak Vision3 film grain, subtle halation, anamorphic lens, shallow depth of field, perfectly symmetrical centered composition, one-point perspective, highly saturated color palette of crimson red, mustard yellow, emerald green and deep violet, painterly production design, meticulous props, dramatic hard side light. Fast aggressive editing, hard cuts, every shot from a different unexpected camera angle. Vertical 9:16. AUDIO: no music, no dialogue, no voices, ambient sound effects only."
  ],
  [
    "hw-v062",
    "Submerged Atlantis NYC",
    0,
    "local:hw-v062",
    "o:sora/videos/aquarium-nyc.mp4",
    1.7778,
    20.0,
    "New York City submerged like Atlantis. Fish, whales, sea turtles and sharks swim through the streets of New York."
  ],
  [
    "hw-v130",
    "Rotating Wall of Vintage CRT TVs",
    4,
    "local:hw-v130",
    "o:sora/videos/stack-of-tvs.mp4",
    1.7778,
    20.0,
    "The camera rotates around a large stack of vintage televisions all showing different programs — 1950s sci-fi movies, horror movies, news, static, a 1970s sitcom, etc, set inside a large New York museum gallery."
  ],
  [
    "hw-v144",
    "Cut-Paper Eye & Ocean Collage",
    2,
    "c:user_38IRSRZJilm93EnLBPllHHTQpZl/hf_20261127_141646_70b9b57c-6f6b-4d22-ad7b-24298d0dad6a_thumbnail.webp",
    "d:user_38IRSRZJilm93EnLBPllHHTQpZl/hf_20261127_141646_70b9b57c-6f6b-4d22-ad7b-24298d0dad6a.mp4",
    0.5625,
    6.2,
    "Animate this exact mixed-media collage as a sophisticated handmade cut-paper motion artwork. Preserve the original photographic eye, photographic blue ocean, illustrated violet tree, engraved ivory snake, coral paper background, yellow and coral paper leaves, all textures, original shapes and composition. Six-second continuous shot. The ocean flows naturally and gently out of the iris and down the collage, white foam moving. Paper leaves softly unfold and tilt with delicate stop-motion articulation. The engraved snake slowly slides a short distance along the tree branches with graceful restrained motion, maintaining its engraved paper appearance and single consistent body. Clouds drift slightly as separate paper layers. The eye stays open and stable without blinking or distortion. Fixed camera with very subtle layered parallax, no cuts, no zoom, no new objects, no text. Keep the handmade layered collage clearly visible, no transformation into unified photorealistic imagery. Calm poetic surreal mood. Silent visual animation test."
  ],
  [
    "hw-v051",
    "Ballerina 360-Degree Spiraling Orbit",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261117_124710_5cf50985-0fea-4feb-b7db-f4c8cc648da9_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261117_124710_5cf50985-0fea-4feb-b7db-f4c8cc648da9.mp4",
    1.7778,
    10.0,
    "One continuous complex cinematic camera movement. Begin with a fast, ground-level tracking shot circling the ballerina's feet. Accelerate into a sweeping 360-degree counterclockwise orbit while she performs rapid clockwise pirouettes. The camera then tilts upward, passing close to her extended arm before pulling back into a wide, rising spiral. Continue ascending into a dramatic overhead shot, rotating above her as the flowing dress forms a circular shape. Finish with a smooth descending arc toward her final pose. Precise subject tracking, fluid gimbal movement, strong parallax, continuous momentum, no cuts, no static framing, no abrupt transitions."
  ],
  [
    "hw-v124",
    "Classical Art Gallery Smooth Tour",
    5,
    "local:hw-v124",
    "o:sora/videos/art-museum.mp4",
    1.7778,
    20.0,
    "Tour of an art gallery with many beautiful works of art in different styles."
  ],
  [
    "hw-v105",
    "Purple-Cyan Particle Wormhole Tunnel",
    0,
    "c:user_34H6sUUhDnTPhcKcY1Q5kIY32No/hf_20260214_161947_322f9474-7545-4277-b59c-48e6c5687db0_thumbnail.webp",
    "d:user_34H6sUUhDnTPhcKcY1Q5kIY32No/hf_20260214_161947_322f9474-7545-4277-b59c-48e6c5687db0.mp4",
    1.7933,
    10.0,
    "Cinematic 10-second shot: Tunnel walls dissolve into thousands of floating particles. Purple (280%) and cyan (300%) particles expand outward from center creating spherical formation around camera. Particles move in synchronized geometric patterns - some orbit, some pulse. Ambient occlusion for depth. Beat sync: particle pulse wave every 2 seconds. Elegant chaos. Dark atmospheric space. 4K quality. Music video aesthetic."
  ],
  [
    "hw-v050",
    "Levitating Red Velvet Cinema Chair",
    1,
    "c:user_3MDIm89pwXI8YKB3WcrqP4DkrVj/hf_20261117_015355_bb26808d-ed4c-49c7-b2f8-50a05e0108e6_thumbnail.webp",
    "d:user_3MDIm89pwXI8YKB3WcrqP4DkrVj/hf_20261117_015355_bb26808d-ed4c-49c7-b2f8-50a05e0108e6.mp4",
    1.7778,
    13.0,
    "Single cinematic continuous shot in a red velvet movie theater, camera locked off looking toward the screen from behind the audience. IMPORTANT: At time 0, the chair is FULLY SEATED AT NORMAL HEIGHT in its original row, with Jonathan sitting in it, seen FROM BEHIND, as in the START reference. Do NOT begin with chair hovering. From seconds 0 to 5, his entire red theater chair physically LIFTS OUT OF THE ROW, visibly rising vertically from seat level until it floats high above neighboring chairs. Show clear upward displacement relative to the stationary adjacent seats. No turning yet: chair BACK faces camera throughout ascent. From seconds 5 to 13, the elevated chair slowly rotates exactly 180 degrees around a vertical axis, revealing Jonathan smiling in glasses, short curly hair, beard, navy tuxedo, black bowtie, holding popcorn, and ending precisely in the floating FRONT-FACING position shown in the END reference. Keep cinema screen, neighboring red seats, warm spotlight, and architecture stationary; no camera movement or cuts, no morphing, no seat duplication. The levitation MUST start from the seated row, not from midair."
  ],
  [
    "hw-v011",
    "Cathedral Sunbeams Golden Elephant Clock",
    2,
    "c:user_3KWD3whnWDfV6TaAa8wI3sVSQj1/hf_20261125_071840_f5de3092-ed88-4609-b706-21382bfcb73f_thumbnail.webp",
    "d:user_3KWD3whnWDfV6TaAa8wI3sVSQj1/hf_20261125_071840_f5de3092-ed88-4609-b706-21382bfcb73f.mp4",
    1.7778,
    18.0,
    "The famous elephant clock: a large ornamental clock built on the back of an elephant sculpture, with a tower, a driver figure on the elephant and small figures that move; a ball drops and the driver strikes, rich colors, palace hall. Photorealistic, cinematic, historically accurate, natural light, film grain. Audio: only natural ambient sound effects of the scene. No music, no speech, no voices, no narration, no text on screen."
  ],
  [
    "hw-v046",
    "4K 80s Retro-Anime Morphing Loop",
    3,
    "c:user_36GJXNCFmmZwKaOlfIk3zfBXHCA/hf_20261115_193832_95b75c24-e84d-4553-a173-a6c6c15b4007_thumbnail.webp",
    "d:user_36GJXNCFmmZwKaOlfIk3zfBXHCA/hf_20261115_193832_95b75c24-e84d-4553-a173-a6c6c15b4007.mp4",
    1.7778,
    15.0,
    "A surreal retro-anime animation loop: a mysterious woman’s red visor sunglasses become an endless night highway; the highway lifts into a red ribbon-snake; the snake coils into a swirling cocktail; the cocktail transforms into a floating jellyfish; the jellyfish opens into an umbrella; the umbrella’s dark folds become the woman’s black hair, returning seamlessly to the opening portrait. Unrelated subjects connected through precise visual transformations, continuous movement and shared silhouettes. Hypnotic, stylish, slightly strange, with premium hand-drawn music-video energy.\nSTYLE & VISUAL LANGUAGE\nEntirely 2D hand-drawn animation in the visual language of late-1980s and early-1990s Japanese anime films. Bold ink contours with subtle line-weight variation, flat painted color fields, sharply defined cel shadows, restrained highlights and beautifully composed close-ups. Slight analog softness, fine film grain and delicate painted texture, consistent throughout the loop. Fluid animation with carefully drawn intermediate shapes.\nNO photorealism, NO 3D rendering, NO glossy CGI materials, NO plastic skin, NO watercolor, NO pencil-sketch appearance. Transformations must feel intentionally animated frame by frame, with recognizable silhouettes throughout.\nCOLOR WORLD\nA tightly controlled palette: saturated vermilion red and burnt coral backgrounds, near-black with a deep green undertone, dusty rose skin, dark burgundy shadows, icy periwinkle-blue accents and occasional muted cobalt reflections. The red atmosphere and blue accents connect every scene. Large confident areas of color; very limited gradients. No rainbow colors, no white backgrounds, no neon lighting effects.\nMAIN CHARACTER\nAn adult woman with a sharply cut jet-black bob, heavy straight bangs, narrow almond-shaped eyes, long graphic eyelashes and glossy burgundy lips. Oversized angular red visor sunglasses with opaque red lenses and two near-black diagonal bands. A black high-collared jacket, long slender fingers and pointed burgundy nails. Her expression is calm, self-assured and slightly aloof. Dusty rose skin with crisp burgundy cel shadows. No cigarette, no jewelry, no lettering on her glasses or clothing.\nFORMAT MODE\nVertical 9:16 composition. A 15-second seamless loop, one continuous animated visual journey, no cuts. Each transformation has enough time to register before flowing into the next. The last frame matches the first frame exactly in composition, color, scale and movement phase.\nCAMERA & MOVEMENT\nThe viewpoint moves fluidly through the illustrated world: an intimate push toward the sunglasses, a low glide along the highway, a gentle rise around the coiling snake, an overhead approach to the cocktail, a floating side view of the jellyfish, then a close passage through the umbrella folds back to the portrait.\nMovement remains controlled and graceful. No whip pans, no sudden acceleration, no camera shake. Transitions are carried by object movement and changing perspective. No crossfades, no dissolves, no flash transitions, no black frames.\nFIRST FRAME\nAn extreme close-up of the woman, her face occupying most of the vertical frame. Her black bob frames the upper and left edges; her head tilts slightly downward while her eyes look toward the viewer over the upper rim of the red visor. One hand lightly touches the outer corner of the glasses. A flat vermilion background surrounds her silhouette. Two narrow icy-blue reflections run into the depth of the red lens. Her hair tips are drifting gently from left to right.\nACTION TIMING & TRANSFORMATION CHOREOGRAPHY\n0.0s–2.5s — THE PORTRAIT BECOMES THE HIGHWAY\nThe camera pushes smoothly toward one red lens. The two icy-blue reflections lengthen into parallel road markings, while the lens’s near-black diagonal band broadens into asphalt. The glasses’ frame travels beyond the image edges. WITHOUT A CUT, the lens surface becomes an entire landscape: a near-black highway flowing through a flat vermilion world. The road fills the lower frame and narrows into a soft coral distance. No cars, buildings, signs or scenery. The camera is already gliding forward just above the asphalt.\n2.5s–5.0s — THE HIGHWAY BECOMES THE SNAKE\nThe highway begins one slow, elegant S-curve. Its far end lifts away from the ground like a flexible ribbon, revealing a vermilion underside. The blue markings narrow and disappear as the road’s edges draw together into the long body of a stylized red snake. The transformation travels continuously from the lifted far end toward the foreground: road becoming snake along its length. A small angular head forms at the leading tip. The snake floats upward through the coral field, its near-black shadow defining the underside. The camera follows its curve as it begins to coil.\n5.0s–7.5s — THE SNAKE BECOMES THE COCKTAIL\nThe snake curls into a clean circular spiral as the viewpoint rises toward an overhead angle. Its red body flattens into a vermilion ribbon swirling across an icy-blue liquid surface. The snake’s head follows the circular motion and smoothly merges into the ribbon. A thin elliptical glass rim becomes visible around the swirl, revealed by the widening composition. We are now looking into a delicate cocktail glass. The camera tilts gently away from overhead to reveal its shallow bowl, slender stem and small circular foot. The blue liquid continues turning with exactly the same direction and rhythm as the snake’s coil.\n7.5s–10.0s — THE COCKTAIL BECOMES THE JELLYFISH\nThe cocktail glass tilts and rotates gracefully until its bowl faces downward. The blue liquid remains gathered inside the bowl as a single suspended volume. The glass rim softens into a gently scalloped edge, while the bowl becomes a translucent icy-blue jellyfish bell. The stem separates into several long, fine illustrated tentacles; the circular foot unfurls into their trailing ends. No shattering and no liquid splash. One coherent silhouette transforms into another. The jellyfish contracts once and floats upward through the vermilion field, its tentacles following in loose, elegant curves.\n10.0s–12.5s — THE JELLYFISH BECOMES THE UMBRELLA\nThe jellyfish bell widens with its next pulse. Fine dark radial lines appear within its existing contour and become umbrella ribs. Its soft bell firms into a fully opened canopy with alternating near-black and muted cobalt panels. The trailing tentacles sweep together beneath it, aligning and merging into one slender curved umbrella handle. The umbrella turns slowly, carrying its dark canopy toward the camera. Its panels expand across the frame until only the near-black folds and thin cobalt highlights remain visible.\n12.5s–15.0s — THE UMBRELLA BECOMES THE PORTRAIT\nAt extreme proximity, the umbrella’s dark radial folds straighten and separate into the woman’s black hair strands. Cobalt panel highlights become restrained blue reflections along her bob. The viewpoint eases backward as the hair’s lower edge resolves into her blunt bangs. Beneath them, the red visor, dusty rose face and burgundy lips are revealed in one continuous movement. Her raised hand settles lightly against the glasses. The framing returns precisely to the opening portrait. The two icy-blue lens reflections are already aligned for the next push into the highway. Her hair continues drifting gently from left to right.\nTRANSFORMATION RULES\nEvery transition is built from a visible continuity of contour, direction, color or rotational momentum. An existing shape must visibly develop into the next object. Objects never disappear to make room for replacements. No random melting, no shapeless blobs, no particles concealing transitions, no unrelated objects appearing suddenly.\nOnly one central subject dominates at a time. Preserve clear silhouettes and uncluttered compositions. The woman appears only at the beginning and end, with identical facial proportions, hairstyle, glasses, outfit and expression.\nLOOP CONTINUITY\nThe ending and opening share the EXACT SAME portrait drawing, framing, hand position, hair position, background color and lens reflections. Match movement velocity across the loop boundary as well as appearance. No pause or hold at the end; the final backward movement eases into the opening forward push with zero velocity at the shared boundary. Hair motion continues uninterrupted. The result feels like an endless visual dream.\nLIGHTING & TEXTURE\nPainted cel-animation lighting: dusty rose highlights, burgundy shadow shapes, near-black silhouettes and selective icy-blue reflections. Highlights remain graphic and restrained. Fine analog grain stays consistent across all transformations. No exposure changes, no flickering outlines, no changing art style.\nAUDIO\nA restrained instrumental electronic groove with a warm bass pulse, dry percussion and soft atmospheric synths. Gentle flowing sounds follow the transformations without overpowering the music. No voices, no dialogue. The music and ambience loop seamlessly, with no final hit or fade-out.\nGLOBAL EXCLUSIONS\nNo readable text, captions, logos, branding, watermarks, additional people, extra faces, split screens, borders or scene cuts."
  ],
  [
    "hw-v064",
    "Blue Hour Apartment Facade Push",
    5,
    "c:user_3LGag1OCy4ZczwmYdSRJ7Oupely/hf_20261126_084851_a4e6dff7-875a-4db2-a599-11f838d5387c_thumbnail.webp",
    "d:user_3LGag1OCy4ZczwmYdSRJ7Oupely/hf_20261126_084851_a4e6dff7-875a-4db2-a599-11f838d5387c.mp4",
    1.7792,
    30.0,
    "Style: stylized cartoon, same building and palette as reference. Start frame: the apartment building reference image, full facade, blue hour, quiet street, street lamp flickers on.\n\n0–8s: Wide establishing shot of the whole building, gentle ambient motion (leaves, a cat crossing, curtains moving). Camera A: slow cinematic push-in toward the ground-floor left window. Camera B: locked-off wide frame, the window light slowly brightens.\n8–22s: We now see inside the left ground-floor window: Grandpa Hassan and Grandma Fawzia on a floral sofa watching a glowing cartoon TV (abstract colorful shapes, no logos). They laugh together, she rests her head on his shoulder, he offers her a cookie, she feeds him one back. Warm golden light on their faces.\n22–30s: He holds her hand, both smile contentedly. Camera A: smooth lateral slide to the right, along the facade, leaving the window and drifting toward the neighboring window as the sound of an argument faintly rises. Camera B: locked frame, the right window slowly flickers into view with a cold blue glow.\n\nAudio: soft warm TV chuckles, gentle cozy piano, ambient evening street, no speech needed.\nConstraints: consistent character design, 16:9, no text, no logos, no real brands, smooth professional camera motion."
  ],
  [
    "hw-v090",
    "Salt Flat Red-Hat Astronaut",
    0,
    "local:hw-v090",
    "o:sora/videos/mitten-astronaut.mp4",
    1.7778,
    17.1,
    "A movie trailer featuring the adventures of the 30 year old space man wearing a red wool knitted motorcycle helmet, blue sky, salt desert, cinematic style, shot on 35mm film, vivid colors."
  ],
  [
    "hw-v003",
    "Sunlit Baroque Hall Violinist",
    1,
    "local:hw-v003",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__violinist.mp4",
    1.7778,
    8.0,
    "A woman, classical violinist with intense focus plays a complex, rapid passage from a Vivaldi concerto in an ornate, sunlit baroque hall during a rehearsal. Their bow dances across the strings with virtuosic speed and precision. Audio: Bright, virtuosic violin playing, resonant acoustics of the hall, distant footsteps of crew, conductor's occasional soft count-in (muffled), rustling sheet music."
  ],
  [
    "hw-v119",
    "Giant Wooly Mammoths in Snow Meadow",
    2,
    "local:hw-v119",
    "o:sora/videos/wooly-mammoth.mp4",
    1.7778,
    10.0,
    "Several giant wooly mammoths approach treading through a snowy meadow, their long wooly fur lightly blows in the wind as they walk, snow covered trees and dramatic snow capped mountains in the distance, mid afternoon light with wispy clouds and a sun high in the distance creates a warm glow, the low camera view is stunning capturing the large furry mammal with beautiful photography, depth of field."
  ],
  [
    "hw-v054",
    "White Horse & Ivory Lace Meadow",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261126_174718_b37cf293-063e-4b4c-9a4b-67cd32d1fe49_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261126_174718_b37cf293-063e-4b4c-9a4b-67cd32d1fe49.mp4",
    1.7778,
    5.2,
    "The white horse walks gracefully through the windswept meadow, its muscles shifting naturally beneath its coat. The woman remains reclined across its back, slowly raising both arms toward the sky in fluid, expressive contemporary ballet movements, delicately rotating her wrists and extending her fingers. Her long dark hair and ivory lace gown respond naturally to the wind and the horse’s rhythmic steps. The camera begins with a low-angle lateral tracking shot through the foreground grass, gradually sweeping into a cinematic three-quarter orbit while maintaining the full composition. Warm sunlight intermittently filters through her translucent sleeves, creating subtle organic lens flares. Ethereal, intimate, emotionally liberating, photorealistic live-action cinematography, natural motion blur, intricate fabric physics, no CGI appearance, no music."
  ],
  [
    "hw-v128",
    "Art Deco Chrome Car Grille Macro",
    4,
    "c:user_3GvDn9J9jQYmj9zzmowR6ttvIJ9/hf_20261006_235908_87a0488a-5431-46b9-98e2-a2f431131357_thumbnail.webp",
    "d:user_3GvDn9J9jQYmj9zzmowR6ttvIJ9/hf_20261006_235908_87a0488a-5431-46b9-98e2-a2f431131357.mp4",
    0.5625,
    5.0,
    "Slow push-in toward the silver car's grille; a thin white square frames the vertical chrome ribs, inset close-ups of the grille and of the archer hood ornament grow out on hairlines. One smooth continuous premium architecture-film camera move and transformation, like a luxury design reveal. Keep every shape exactly as in the start and end images. No text, no people, no new random objects."
  ],
  [
    "hw-v103",
    "Cosmic Train Piercing Nebula Storm",
    0,
    "c:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_120441_eeb741a1-228e-455c-a38f-c2265eb81742_thumbnail.webp",
    "d:user_3FcUiNxEkqc8sepvTcXEKrgPT4n/hf_20261119_120441_eeb741a1-228e-455c-a38f-c2265eb81742.mp4",
    1.7778,
    30.0,
    "Opening frame: exterior view through the train windows of the two travelers inside the amber-lit carriage at night. Shot 1 (0-5s): exterior wide shot, the sleek dark train races toward a colossal swirling cosmic storm of crimson and electric-blue lightning, giant ice shards and debris tumbling in the void. Shot 2 (5-11s): inside, the carriage shakes violently, lamps swing and flicker, frost cracks across the windows; the young man with messy black hair, olive canvas jacket and leather backpack (image reference 1) is jolted awake and grips the seat. Shot 3 (11-17s): the woman with the silver-gray bob and wine-red trench coat (image reference 2) stands firm in the swaying aisle, her antique silver pocket watch spinning wildly in her gloved hand, its glow flaring bright white. Shot 4 (17-24s): a huge lightning bolt strikes beside the train; the young man lunges forward and catches her hand as she stumbles, they brace together against the window, faces lit by flashes of blue and red light. Shot 5 (24-30s): exterior, the watch's white light expands outward from the carriage into a shimmering shield around the whole train; the train pierces through the eye of the storm into sudden calm, silent starfield ahead. Intense cinematic music with pounding timpani, driving strings and brass, thunder and metal creaking sound effects, then a sudden hush, no dialogue, anamorphic film look, consistent faces and costumes."
  ],
  [
    "hw-v131",
    "White Moth on Ceramic Robot Fingertip",
    1,
    "c:user_3IHgOr7srUdciMrE5PCbAAtqpGh/hf_20261112_202623_77714843-acaa-4e95-9afe-c102df46d64a_thumbnail.webp",
    "d:user_3IHgOr7srUdciMrE5PCbAAtqpGh/hf_20261112_202623_77714843-acaa-4e95-9afe-c102df46d64a.mp4",
    1.7778,
    7.0,
    "A tiny white moth clings to the cold canopy of a parked graphite experimental plane before dawn. A brushed ivory mechanical fingertip enters frame and waits. The moth climbs onto it. Reveal a silent worn ceramic robot pilot, one amber glass eye and a repaired brass index finger, holding the moth out into wind. It flies free. Restrained photoreal cinema, macro lens, quiet airfield room tone, no music, no text."
  ],
  [
    "hw-v135",
    "Victoria Crowned Pigeon Plumage Macro",
    2,
    "local:hw-v135",
    "o:sora/videos/victoria-crowned-pigeon.mp4",
    0.5625,
    40.0,
    "This close-up shot of a Victoria crowned pigeon showcases its striking blue plumage and red chest. Its crest is made of delicate, lacy feathers, while its eye is a striking red color. The bird’s head is tilted slightly to the side, giving the impression of it looking regal and majestic. The background is blurred, drawing attention to the bird’s striking appearance."
  ],
  [
    "hw-v036",
    "Black Horses & Crimson Silk Dancer",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_131125_e3584c85-c0ff-4cf0-8b79-6a732493382e_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261114_131125_e3584c85-c0ff-4cf0-8b79-6a732493382e.mp4",
    1.7778,
    12.0,
    "One continuous cinematic shot with complex, fluid, high-energy camera choreography.\n\nThe camera begins at ground level, racing alongside the galloping black horses. It sweeps between their moving bodies, curves sharply around the formation, then executes a powerful twisting spiral ascent into the air.\n\nThe horses gallop dynamically in a large rotating circle around the dancing woman, their bodies naturally leaning into the turns, muscles flexing, manes whipping through the wind. Their movement creates a mesmerizing vortex of galloping horses and swirling dust.\n\nThe camera performs a fluid 360-degree corkscrew movement, twisting upward while tracking the horses, then banks dramatically sideways and sweeps over the formation. Strong cinematic parallax, smooth acceleration, dynamic changes in perspective and altitude.\n\nThe woman continues dancing gracefully in the exact center, performing elegant continuous spins and expressive arm movements. Preserve her original dress completely: identical design, length, volume, fabric extensions, color and silhouette. The long silk responds naturally to her movements without changing its structure or appearance.\n\nThe camera rises into a sweeping overhead orbit, revealing the horses forming a magnificent moving circle around the dancer. It transitions into a rotating bird’s-eye perspective, capturing the hypnotic geometry of the galloping horses and flowing crimson silk.\n\nSeamless aerial transitions, complex three-dimensional camera movement, realistic horse anatomy and galloping mechanics, powerful dust trails, natural motion blur, fluid fabric physics.\n\nNo cuts, no static framing, no zoom-only movement, no dress alterations, no additional fabric, no horse morphing, no collisions, no teleportation, no music."
  ],
  [
    "hw-v132",
    "4K Breathing Indigo Particle Field",
    4,
    "c:user_3ER85iA3xSpfKiDqYTkUUKEVoJy/hf_20260530_111505_895adfa6-9354-4693-85fa-7631414b1b35_thumbnail.webp",
    "d:user_3ER85iA3xSpfKiDqYTkUUKEVoJy/hf_20260530_111505_895adfa6-9354-4693-85fa-7631414b1b35.mp4",
    1.7952,
    10.0,
    "Animate this particle/dot-field form with slow, premium, hypnotic motion. The thousands of individual points gently undulate and flow across the surface like a living, breathing organism — a soft, continuous wave rippling through the form. Keep the pure black background perfectly clean and static.\nMotion details:\nThe whole form slowly breathes: subtly expanding and contracting, as if alive.\nA gentle, looping flow travels across the particle surface — like wind moving over a field of light points.\nEvery few seconds, the particles briefly converge and pulse with a synchronized glow — a moment of coherence — then relax back into gentle drift. (This \"alignment pulse\" is the key beat.)\nVery slow, subtle camera parallax / rotation (no more than 5–10 degrees) to reveal depth and dimensionality.\nColor stays blue/indigo dominant with magenta mid-tones and a thin warm rim-light; colors shift temperature very subtly during the convergence pulse (cooler when dispersed, a touch warmer at the pulse).\nMood: calm, intelligent, alive — a data-intelligence core organizing itself, not chaotic, not flashy. Cinematic, high-fidelity, smooth, with subtle bloom. Seamless loop."
  ],
  [
    "hw-v038",
    "Embroidering the Crescent Moon",
    0,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261009_011027_2fb61629-f6f7-4c45-91a1-68dd1e7f1947_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261009_011027_2fb61629-f6f7-4c45-91a1-68dd1e7f1947.mp4",
    0.75,
    5.0,
    "They are working on the moon, like painting and taking care of them, like building the moon embroidering"
  ],
  [
    "hw-v091",
    "Glenfinnan Viaduct Steam Train",
    1,
    "local:hw-v091",
    "o:sora/videos/photoreal-train.mp4",
    1.7778,
    8.5,
    "The Glenfinnan Viaduct is a historic railway bridge in Scotland, UK, that crosses over the west highland line between the towns of Mallaig and Fort William. It is a stunning sight as a steam train leaves the bridge, traveling over the arch-covered viaduct. The landscape is dotted with lush greenery and rocky mountains, creating a picturesque backdrop for the train journey. The sky is blue and the sun is shining, making for a beautiful day to explore this majestic spot."
  ],
  [
    "hw-v100",
    "ISS Perspective Earth Terminator Orbit",
    2,
    "c:user_3BSIukxCyequhfkojvjXcenxqZ1/hf_20260327_225420_c43741ee-2b49-41fd-b728-43cf1687d92b_thumbnail.webp",
    "d:user_3BSIukxCyequhfkojvjXcenxqZ1/hf_20260327_225420_c43741ee-2b49-41fd-b728-43cf1687d92b.mp4",
    0.5625,
    12.0,
    "Ultra-realistic view of Earth from space, ISS perspective, glowing blue atmosphere, city lights visible in darkness, slow rotation, cinematic 4K, golden hour light on the terminator line, no watermarks"
  ],
  [
    "hw-v052",
    "Glacier Fissure Burgundy Chiffon",
    3,
    "c:user_38NDAPMYvxvyt1cxrnZNkR0YEY1/hf_20261202_134645_cea1ceb3-7683-4d29-8ab7-802c0cb919b6_thumbnail.webp",
    "d:user_38NDAPMYvxvyt1cxrnZNkR0YEY1/hf_20261202_134645_cea1ceb3-7683-4d29-8ab7-802c0cb919b6.mp4",
    0.5637,
    3.0,
    "Animate the supplied vertical 9:16 aerial still. Maintain a true straight-down 35mm view over the glacier fissure. The camera tracks slowly along the fissure at constant altitude, keeping the burgundy ribbon crossing visible near the middle of the frame. A single light gust lifts the unsupported middle of the chiffon into a shallow curve. The sections resting on the snow stay pinned by their own weight. The blue depth of the fissure remains visible through the translucent cloth. Preserve the original ice contours, natural snow texture and soft overcast light. Smooth stabilized motion, no yaw, tilting horizon, widening cracks, multiplying ribbons, people or drone shadow."
  ],
  [
    "hw-v126",
    "Off-Road Rally Mud Explosion",
    4,
    "local:hw-v126",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__off-road.mp4",
    1.7778,
    8.0,
    "The scene explodes with the raw, visceral, and unpredictable energy of a hardcore off-road rally, captured with a dynamic, almost found-footage or embedded sports documentary aesthetic. The camera is often shaky, seemingly mounted inside one of the vehicles or held by a daring spectator very close to the action, frequently splattered with mud or water, catching unintentional lens flares from the natural, often harsh, sunlight filtering through trees or reflecting off wet surfaces. We are immersed in a challenging, untamed natural environment – perhaps a dense, muddy forest trail, a treacherous rocky incline littered with loose scree, or a series_of shallow, fast-flowing river crossings. Several heavily modified, entirely unidentifiable, and unbranded off-road vehicles are engaged in a frenetic, no-holds-barred race. These are not showroom models; they are custom-built, rugged machines – open-wheeled buggies with exposed engines and prominent roll cages, heavily armored pickup trucks with oversized, knobby tires and snorkel exhausts, their original forms and manufacturers completely obscured by extreme modifications, layers of caked-on mud, and a general air of brutal functionality. The dominant sounds are the deafening, guttural roar of powerful, untamed engines, the whine of transmissions, the percussive impact of suspension bottoming out, and the constant spray of mud and water. Within an 8-second sequence, one of the lead vehicles, a low-slung, open-cockpit buggy so caked in thick, brown mud that its original color is a mystery, approaches a wide, shallow river crossing at incredible speed. Without the slightest hesitation, its unseen driver powers straight into the water. The impact sends an enormous, almost solid, opaque sheet of muddy water, mixed with stones and debris from the riverbed, spectacularly high into the air, completely engulfing the small buggy for a terrifying moment, obscuring it from view as if it has been swallowed by the river itself. Right on its tail, a pursuing, equally mud-encrusted, custom-built truck – a hulking, high-clearance beast with a heavily reinforced external roll cage and no discernible badging – arrives at the river crossing just as this massive wall of airborne water reaches its peak. Instead of slowing or attempting to find a clearer path, the truck's driver, with unwavering aggression, plunges directly into and through this opaque, turbulent curtain of muddy spray at full throttle. A split second later, the truck bursts out from the other side of the deluge, water cascading from its roof and chassis, its oversized windshield wipers struggling frantically to clear the torrent of muddy water obscuring the driver's vision. It lands heavily on the far bank, suspension groaning, but still in hot pursuit of the now-reappearing buggy. This thrilling, messy, and visually spectacular sequence of one vehicle creating a massive environmental obstacle and the next immediately conquering it through sheer force, forms the core, immersive, attention-grabbing event of the 8-second sequence. The race continues with undiminished ferocity, the natural terrain itself an active participant in the conflict."
  ],
  [
    "hw-v012",
    "Pirate Ships in Espresso Cup",
    0,
    "local:hw-v012",
    "o:sora/videos/ships-in-coffee.mp4",
    1.7778,
    15.0,
    "Photorealistic closeup video of two pirate ships battling each other as they sail inside a cup of coffee."
  ],
  [
    "hw-v150",
    "35mm B&W Flooded Ballroom Waltz",
    1,
    "c:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135830_3da8a7e3-325f-4661-be0f-eeab10827f75_thumbnail.webp",
    "d:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135830_3da8a7e3-325f-4661-be0f-eeab10827f75.mp4",
    1.3382,
    15.0,
    "Three-shot black-and-white film, one continuous moment, same elderly couple, same night, same place. Look of a pushed 35mm night photograph: true monochrome, heavy coarse film grain, soft grey-white highlights, lifted blacks, harsh flash falling off into black. Cameras stay still on a tripod in every shot; hard cuts between shots, no camera moves.\n\nShot 1 (0-5s), wide, exactly the start image: an elderly couple dance cheek to cheek, eyes closed, in an empty grand ballroom flooded with still black water, beside a low crystal chandelier; they sway through one slow turn and ripples spread across the water.\n\nShot 2 (5-10s), close-up on their clasped hands raised together: her old fingers wrapped around his; a plain, thin white hospital wristband on his wrist, small and worn. They sway gently. Soft focus, flash light.\n\nShot 3 (10-15s), back to the same wide shot: the white hospital wristband slips off his wrist, drops softly onto the water and drifts slowly away; the chandelier's reflection shivers. They keep dancing, eyes closed, unaware. Hold.\n\nKeep both faces, her dress, his suit, the chandelier and the ballroom identical across all three shots. Slow, tender, restrained movement, real water physics. No colour, no other people, no chandelier falling, no text, no fast motion, no warping faces or hands."
  ],
  [
    "hw-v008",
    "Honeybee & Pollen Micro-FPV",
    2,
    "c:user_32R7Eh6tWVoXjHPz52zzslAYSqv/ea1cef05-c0e4-476f-b96f-8eb840d44743_thumbnail_min.webp",
    "d:user_32R7Eh6tWVoXjHPz52zzslAYSqv/ea1cef05-c0e4-476f-b96f-8eb840d44743.mp4",
    0.5625,
    12.1,
    "An 12-second hyper-realistic macro video with seamless natural transitions and floating micro-camera motion.[0–3s] — OPEN / HOOK• Extreme macro close-up of a honeybee’s compound eye, each lens shimmering with refracted light. Camera micro-dolly-in as sunlight glints across the surface, revealing tiny pollen grains stuck to its hairs. Soft ambient hum of wings and distant meadow ambience builds tension.[3–6s] — TRANSITION / INSERT• The bee turns its head slightly — focus shift to its antennae twitching, tiny specks of dust falling in slow motion. The camera orbits 45° around its face, capturing golden reflections. Transition through a natural focus blur. SFX: gentle flutter of wings and crisp close-up buzz.[6–9s] — RUN / DEVELOPMENT• The bee launches from a flower petal, captured in ultra-slow-motion. Pollen scatters in glowing particles as the camera tracks in micro-FPV style, following the bee’s movement across blurred green and yellow background bokeh. Wind rush and rising hum layer into the soundscape.[9–11s] — IMPACT / REVEAL• The bee lands onto another flower — the frame bursts with pollen clouds illuminated by golden sunlight. The camera locks into a shallow-focus side angle, capturing the bee’s tongue (proboscis) extending to collect nectar. Soft chime sound blends with the hum for a gentle climax.[11–12s] — OUTRO / BUTTON• Hero macro angle: reflection of the sky and flowers in the bee’s glossy eye. Camera holds steady, gentle fade-out as the buzz fades into ambient silence.VISUAL CUES AND VIBE:Photorealistic macro cinematography (8K realism), razor-sharp depth of field, natural sunlight with warm-golden tone, high-frame-rate slow motion, shallow DOF bokeh, dust and pollen particles visible, natural handheld micro-drift camera motion, immersive sound design (bee buzz, wind, light chime)."
  ],
  [
    "hw-v018",
    "Queen Sefara Indigo & Gold Portrait",
    3,
    "c:user_3LUfanLHgeE4hGMh5Wkoyo2F0PK/hf_20261122_144330_1cd83487-45d1-4e0b-b233-8137dbda7afb_thumbnail.webp",
    "d:user_3LUfanLHgeE4hGMh5Wkoyo2F0PK/hf_20261122_144330_1cd83487-45d1-4e0b-b233-8137dbda7afb.mp4",
    1.7778,
    12.0,
    "Queen Sefara: regal African woman in her 40s, deep brown skin, silver-threaded braids, tall indigo-and-gold headwrap, layered indigo robes with gold woven geometric patterns, bronze astrolabe pendant, calm commanding gaze."
  ],
  [
    "hw-v136",
    "Minimalist Crystal Sphere on Raw Stone",
    4,
    "c:user_39wNXh4t9zcPPAFrmZ9NSdVVSTP/hf_20260413_135029_ad34ff9c-6db2-4f55-9fc6-a5eb925f6197_thumbnail.webp",
    "d:user_39wNXh4t9zcPPAFrmZ9NSdVVSTP/hf_20260413_135029_ad34ff9c-6db2-4f55-9fc6-a5eb925f6197.mp4",
    0.5625,
    10.0,
    "Transition to modern Japan. Neon lights, minimalism, futuristic Tokyo vibe, clean urban environment. Smooth transition from old to modern. Cinematic lighting, no hookah."
  ],
  [
    "hw-v115",
    "Runaway Arctic Nuclear Train Battle",
    0,
    "c:user_3Jr1UkwCXzETFEhDmC55ceEduCA/hf_20261122_020059_e7ac7a8c-0b20-425b-a40b-4c42d052fabd_thumbnail.webp",
    "d:user_3Jr1UkwCXzETFEhDmC55ceEduCA/hf_20261122_020059_e7ac7a8c-0b20-425b-a40b-4c42d052fabd.mp4",
    1.7778,
    30.0,
    "A grizzled engineer fights a cyborg raider across the roof and through the engine room of a runaway nuclear freight train, and settles it by throwing a track switch at dawn.2071. The engine car of a colossal armored nuclear freight train, a cathedral of greasy black iron: riveted bulkheads, three caged reactor cores burning in their housings, arterial pipes venting steam at every joint, spark showers drifting down through a torn roof hatch, a grated floor slick with meltwater. Outside runs the same frozen arctic wasteland under a hard blizzard, snow streaming horizontally, the train's floodlights strobing across the drifts, a girder bridge ahead spanning a blue gorge, and at the far end of the line a raw orange dawn tearing open under the storm ceiling. One thing moving in the background throughout: the bent steel flap of the torn roof hatch hammering in the wind.The soldier: grizzled ex-soldier in his forties, a deep scar through his left eyebrow, a thick black beard furred with ice, heavy winter combat rig — plate carrier over a canvas parka with a torn shoulder seam, oil-stained leather gloves, a twisted wool scarf, a heavy shotgun on a sling, a flare pistol on his hip.The partner: young hotshot mechanic, mid-twenties, fur-lined jacket with the hood up, welding goggles over his eyes, frost in his stubble, one bare hand because his glove is gone.The warlord: towering cyborg in segmented black armor, a glowing orange furnace burning behind a barred cage in his chest, one arm a heavy powered gauntlet, a grin of iron-capped teeth.0.0-5.0s — WS, low angle on the roof line, handheld locked to the plating, soldier in the right third. First frame: the soldier hauls himself up off the vent pipe at the roof edge, swings his whole weight up, and drives his shoulder into the warlord's armored chest. The plating buckles under them, the roof hatch folds inward with a shriek of steel, and both figures drop out of the bottom of frame into the engine car below. Outgoing: inside, they land apart on the grated floor, sparks bursting up off the steel, the furnace in the warlord's chest throwing orange light up the bulkheads and across the pipes. Warlord, shouting over the roar: \"You can't stop a train this big!\"Hard cut.5.0-10.0s — MCU, dutch 15 degrees, handheld drifting back, both figures in the frame's lower half. First frame: the warlord's powered gauntlet sweeps a wide hook through the air; the soldier drops below it; the gauntlet hammers a steel steam pipe, denting it into a flat crease and blasting a hard jet of white steam across the lens. Outgoing: the soldier steps in through the jet of steam, and they circle apart down the machinery corridor, the steam screaming between them, warning lamps pulsing red on the bulkhead. Soldier, wiping his mouth, calm: \"Don't need to stop it. Just need to turn it.\"Hard cut.10.0-15.0s — WS, eye-level, sprinting drone tracking alongside the train, partner in the right third. First frame: outside in the blizzard, the partner's stolen snowmobile comes up hard alongside the wheel line, rooster-tailing ice. Two raider sleds close from either side; he swerves between them, one sled clipping his rear ski. He draws a flare pistol in his bare hand and fires at the second sled's engine cowling; the sled spins out and its rider tumbles clear into a deep drift, the burning flare trailing red smoke into the snow wake. Outgoing: the partner looks left at the train's window line and yells into his collar radio. Partner: \"Bridge in twenty! Whatever you're doing, do it faster!\"Hard cut.15.0-20.0s — MS, low angle then high angle as the car tilts, handheld, both figures across the frame's centre. First frame: inside, the soldier takes the giant track-switch lever in both hands and hauls it down. The warlord's gauntlet catches his collar and drags him back. Outgoing: the whole car lurches — the floor rotates under them, the walls swing, loose tools and chain fly sideways off the racks — and both go off their feet into the steel wall together, the lever locked over and the points grinding outside.Hard cut.20.0-25.0s — WS, high angle from the rear of the departing cars, gimbal, train sweeping from the right third to the left. First frame: the soldier's gloved palm comes down flat on the magnetic charge seated on the coupling clamp, its lamp flipping green, his other arm braced against the bulkhead. The charge fires; the rear cars break away and roll the opposite way onto the girder bridge, which sags and then folds, dropping the whole rake into the blue gorge in a wall of snow, fire and black smoke. Outgoing: the engine car holds its line; the warlord loses his footing in the open side doorway and is gone into the blizzard.Hard cut.25.0-30.0s — WS to EWS, eye-level then crane rising and pulling back, train in the lower third. First frame: the blizzard is breaking; the train roars on into raw dawn light, cold steel-blue gone warm sunrise gold on the rails and the snow haze. The partner's snowmobile pulls alongside and the soldier reaches down from the side doorway and hauls him aboard by the collar. Outgoing: the partner lands on the grate grinning, goggles up on his forehead. Partner, grinning: \"Ninety seconds, huh?\" The soldier strikes a flare, its red light on his scarred face, and leans back against the bulkhead. Soldier, lighting a flare and leaning back: \"Eighty-nine.\" The camera rises and pulls back over the endless ice until the train is a lit thread crossing a white world under a gold sky.Camera law: 35mm anamorphic, constant movement, handheld as the default mount with the drone's sprint and the final crane pull as the only two releases; camera height never level with either figure, always slightly above or below the eyeline; 24fps with 180-degree motion blur; the frame stays off-centre and lets machinery or roof steel cut the negative space; one anti-default — the camera stays inside the steam and never finds a clean angle on the action.Grade and audio: cold steel-blue with orange fire highlights inside the car, then warm sunrise gold as the dawn breaks outside; pushed contrast with crushed blacks in the engine car and bloomed highlights over the ice; key light from the reactor cores and the furnace inside, from the dawn itself outside; halation blooming through steam and falling snow. Dialogue in English, all lines spoken clearly and audibly over the roar, in rough American accents. Heavy industrial-orchestral score with pounding drums, driving through the action and opening into warm brass at the dawn. Diegetic bed: diesel roar, steel-on-steel grind, steam shriek, snowmobile two-stroke, flare pop, girder collapse, wind.Count of shots: six. Count of spoken lines: five. Count of speaking characters: three. Every move has its target clearly on screen. Dialogue is spoken exactly as written, once each, in the shot where it appears."
  ],
  [
    "hw-v151",
    "35mm B&W Bus Stop Above Clouds",
    1,
    "c:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135237_c4ea61b7-0e6c-4f90-9d8d-9c2da8ef90f4_thumbnail.webp",
    "d:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135237_c4ea61b7-0e6c-4f90-9d8d-9c2da8ef90f4.mp4",
    1.3317,
    15.0,
    "Three-shot black-and-white film, one continuous moment, same old man, same night, same place. Look of a pushed 35mm night photograph: true monochrome, heavy coarse film grain, soft grey-white highlights, lifted blacks, harsh flash falling off into black. Cameras stay still on a tripod in every shot; hard cuts between shots, no camera moves.\n\nShot 1 (0-5s), wide, exactly the start image: an old man in a worn overcoat and cap waits on a metal bus-stop bench at the edge of a narrow rock pillar above an endless sea of cloud, a small timetable sign beside him, a small tin toy rocket held loosely in his hand on his knee. Cloud mist drifts slowly up past the bench. He slowly lifts his chin as if he hears a distant engine. Nothing comes.\n\nShot 2 (5-10s), close-up on his hands in his lap: the wrinkled hand resting on the cane, the other holding the small tin toy rocket. His fingers slowly loosen around the rocket. Grain, soft focus, flash light.\n\nShot 3 (10-15s), back to the same wide shot: the tin toy rocket slips off his knee, tips over the rock edge and falls silently away into the clouds below. He does not look down; he keeps looking at the empty road ahead. Hold.\n\nKeep his face, clothes, bench, sign, rock and clouds identical across all three shots. Slow, restrained, real movement and gravity. No colour, no bus, no other people, no text, no smiling, no fast motion, no warping."
  ],
  [
    "hw-v085",
    "Nocturnal Woodland Silver-Blue Butterflies",
    2,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261202_004128_00f2e495-ab9e-4c09-a821-e5c42dfb01f8_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261202_004128_00f2e495-ab9e-4c09-a821-e5c42dfb01f8.mp4",
    1.7778,
    17.0,
    "Raw handheld nighttime wildlife documentary footage, filmed from the POV of a photographer unexpectedly encountering a mythical woodland creature. Disposable-camera flash aesthetic, imperfect framing, subtle hand tremors, spontaneous camera movements, occasional autofocus hunting, natural motion blur and coarse analog film grain.\n\nAn ethereally beautiful platinum-haired woman walks barefoot through the dark forest. Her movements are relaxed, instinctive and imperfect. Her hair and ivory gown move independently with every step. Hundreds of living silver-blue butterflies actively flutter around her, constantly changing direction, taking flight from her shoulders, landing briefly and passing extremely close to the camera. Fireflies blink irregularly throughout the darkness.\n\nThe photographer follows her on foot, struggling slightly to keep her in frame. White wolves wander naturally beside her while rabbits hop independently through the vegetation.\n\nShe reaches the pond, casually crouches down, adjusts her balance and leans forward until her lips touch the water. She drinks directly from the pond without using her hands, mimicking the animals. The wolves and rabbits naturally gather beside her and begin drinking almost simultaneously. Their ears twitch, noses move and bodies shift independently.\n\nThe photographer crouches near the water and cautiously moves closer. The handheld camera briefly loses focus as several butterflies fly directly across the lens. Water ripples, wings flutter rapidly and intermittent harsh photographic flashes expose fragments of the surrounding darkness.\n\nShe lifts her head naturally, swallows, breathes softly and opens her eyes, revealing completely milky-white, sightless eyes. Water drips unevenly from her lips. Her expression is peaceful and instinctive, not posed. The photographer makes a small startled backward movement before refocusing on her face.\n\nNational Geographic nocturnal wildlife documentary realism combined with amateur disposable-camera photography. Unpolished, spontaneous, intimate, organic and atmospheric. Real skin pores, imperfect exposure, realistic animal anatomy, active butterfly movement, natural breathing and subtle involuntary movements. No plastic skin, no robotic movements, no stabilized gimbal, no perfect choreography, no artificial slow motion, no CGI particles, no music. Only natural woodland ambience, fluttering wings and water sounds."
  ],
  [
    "hw-v037",
    "Crimson Tulle Compression Bloom",
    3,
    "c:user_2vbB1XLzJPjjAbUUY5g2vEfXyZ7/hf_20260301_155332_f030eb83-fae1-43ab-88b1-c70352630708_thumbnail.webp",
    "d:user_2vbB1XLzJPjjAbUUY5g2vEfXyZ7/hf_20260301_155332_f030eb83-fae1-43ab-88b1-c70352630708.mp4",
    0.5625,
    8.0,
    "Hands gently compress the layers, hold, then release, allowing the tulle to bloom back into shape in slow, hypnotic waves.Sound : ASMR tactile emphasis."
  ],
  [
    "hw-v007",
    "Ripe Pear Dewdrop Macro Dolly",
    4,
    "c:user_3GGmj9Vh6iBro9EincnmM3PLNyb/hf_20260831_180851_a637fe38-e694-4cde-be39-37ad6340c2ae_thumbnail.webp",
    "d:user_3GGmj9Vh6iBro9EincnmM3PLNyb/hf_20260831_180851_a637fe38-e694-4cde-be39-37ad6340c2ae.mp4",
    1.7667,
    5.0,
    "Extremely slow macro dolly across the skin of the ripe pear, the water droplet catching and shifting light as the camera glides. Shallow depth of field, soft focus falloff. Smooth continuous motion, no cuts, no people, no text."
  ],
  [
    "hw-v101",
    "IMAX Astronaut EVA Over Earth Clouds",
    0,
    "c:user_33nCGcw1THRR5NAMQ0OmrhquPS2/hf_20260916_213430_c47e9725-8b10-4a2f-a211-469a15180122_thumbnail.webp",
    "d:user_33nCGcw1THRR5NAMQ0OmrhquPS2/hf_20260916_213430_c47e9725-8b10-4a2f-a211-469a15180122.mp4",
    0.7494,
    15.0,
    "Cinematic 12K masterpiece, IMAX hyper-realistic documentary style, 15 seconds long video. Breathtaking high-angle master shot of an astronaut in a detailed white spacesuit on a robotic arm outside the space station. Over the course of 15 seconds, the planet Earth below smoothly rotates from the bright sunlit day side into the deep shadow of the night side. A beautiful, glowing orange and blue atmospheric terminator line sweeps across the planet's surface. As the darkness engulfs the continents, thousands of intricate, golden city light networks gradually spark to life and glitter through the photorealistic translucent cloud layers. The harsh sunlight on the astronaut’s suit subtly shifts into soft, deep blue earthshine reflections. The camera executes a majestic, slow floating pan, capturing the jaw-dropping contrast between day and night. Crisp shadow transitions, cinematic space-documentary color grading, flawless 60fps orbit physics. Motion Intensity : Medium. Camera Movement: Leave the camera in Dolly Side Free Float mode"
  ],
  [
    "hw-v147",
    "Candlelit Couple on Cracking Black Ice",
    1,
    "c:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_095952_e6bc031b-21fa-4c4e-9742-a6455679c7b6_thumbnail.webp",
    "d:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_095952_e6bc031b-21fa-4c4e-9742-a6455679c7b6.mp4",
    1.3344,
    10.0,
    "Single continuous shot, camera locked low on the frozen lake with barely perceptible handheld drift. A young couple at a candlelit table on clear black ice at night. She slowly pours water from the glass jug into his glass; he watches her hands, then looks up at her. The short candle flames thrash and tear sideways in gusting wind that grows stronger through the shot. Around the sixth second, on the smooth ice just in front of the nearest table leg, a small white crack suddenly forms with a sharp splinter and spreads a short distance through the clear ice, fine white fracture lines branching inside it. Neither of them notices. Preserve the starting image exactly: harsh flash black-and-white, crushed black background, heavy grain, clear black ice with trapped bubbles and reflections, their young faces, table and clothing. No cuts, zoom, orbit or new objects. End with the crack still small, before the ice breaks."
  ],
  [
    "hw-v138",
    "Ground-Level Translucent Ocean Foam",
    2,
    "c:user_3Akl8St2pF37D7zXYAzb9529vjh/hf_20260729_194307_46f528e0-27d3-4b2c-a752-46e50e566b41_thumbnail.webp",
    "d:user_3Akl8St2pF37D7zXYAzb9529vjh/hf_20260729_194307_46f528e0-27d3-4b2c-a752-46e50e566b41.mp4",
    0.5581,
    3.0,
    "A 3-second cinematic shot. Extreme low angle, ground level on a sandy beach — a shallow wave of white foam slides slowly up the wet sand toward camera, filling the foreground with soft bubbling water. The wet sand surface glistens in the warm pale light. Open sea and pale horizon in soft bokeh behind, delicate pastel sky above.\nCAMERA: completely static throughout. Zero movement, zero zoom. The camera sits at ground level — the sand and foam fill the lower frame, the blurred horizon and sky the upper frame. This locked low perspective makes the foam feel vast and intimate simultaneously.\nTHE WATER — the entire subject: a soft, thin wave of white foam advances slowly and continuously up the wet sand toward camera — the foam edge moving forward in a natural, uneven line, bubbles forming and popping quietly along the surface. The water is shallow, clear, translucent — catching the pale warm light and glinting softly. As the foam reaches its furthest point on the sand, it pauses for a moment then begins its slow, gentle recession — pulling back with a soft hiss, the wet sand darkening as the water retreats, leaving a thin glistening film behind.\nTHE SEA BEHIND: soft rolling waves continue in the blurred background — the horizon line steady, the water surface alive and shifting in the warm coastal light.\nTHE SKY: pale, clean, almost white — completely still throughout.\nINTEGRITY: sand texture, foam detail, and horizon stay consistent. No warping.\nSerene, ethereal, cinematic coastal atmosphere. Warm diffused pastel light, golden hour softness. No film grain."
  ],
  [
    "hw-v049",
    "High-Energy Luxury Fashion Film",
    3,
    "c:user_3MpJFqoV9aKJ3p1pVCTAkIwrz5A/hf_20261130_133747_d09c2808-686f-473c-ae84-2752e865dfbb_thumbnail.webp",
    "d:user_3MpJFqoV9aKJ3p1pVCTAkIwrz5A/hf_20261130_133747_d09c2808-686f-473c-ae84-2752e865dfbb.mp4",
    1.3333,
    20.0,
    "Create a high-energy, dramatic luxury fashion film with a bold cinematic visual language. The film should feel fast, immersive and visually striking, with the camera acting as an active participant rather than simply documenting the model.\nCAMERA & MOVEMENT\nUse fast, dynamic camera movements throughout:\nRapid push-ins and pull-outs to create impact.\nWhip pans and sharp lateral camera movements between shots.\nLow-angle tracking shots that make the model feel commanding.\nSudden overhead and extreme low-angle perspectives.\nTight close-ups of the face, eyes, hands, fabric, accessories and garment details.\nFast orbiting movements around the model.\nQuick transitions from wide establishing shots to intimate extreme close-ups.\nOccasional handheld movement for raw, immediate energy.\nDutch angles, tilted horizons and unexpected framing to create visual tension.\nPlay with speed: alternate between fast camera movements, quick cuts and brief moments of slow motion. Let the contrast make the film feel more dramatic.\nLIGHTING & ATMOSPHERE\nUse expressive, high-contrast cinematic lighting. Move between hard directional light, deep shadows, dramatic backlighting, sharp highlights and silhouettes. Allow the model to move in and out of light. Use changing light patterns, reflections, shadow play and occasional lens flares to create depth and atmosphere. Avoid flat, evenly lit imagery.\nMODEL DIRECTION\nThe model should move with confidence, attitude and instinct. Use strong directional movement, sudden turns, walking towards and past the camera, looking directly into the lens, movement through the frame and spontaneous gestures. Capture moments between poses rather than a sequence of conventional fashion poses. The performance should feel instinctive, expressive and unapologetic.\nEDITING & RHYTHM\nBuild the film around a fast, rhythmic edit. Use match cuts, jump cuts, whip-pan transitions, motion blur and sharp visual interruptions. Let some shots last only a fraction of a second, then hold on a powerful close-up or striking full-body frame. Build towards a dramatic final hero shot.\nOVERALL AESTHETIC\nHigh-fashion editorial meets contemporary cinematic filmmaking. Visually bold, edgy, sophisticated and slightly unpredictable. Rich contrast, tactile textures, dimensional lighting, striking compositions and an intentional sense of movement. Every frame should feel like a still from a luxury fashion film, not a conventional commercial or social media montage.\nPreserve the exact garment design, styling, accessories, model identity and overall art direction from the supplied references. Do not redesign or reinterpret the clothing."
  ],
  [
    "hw-v127",
    "Vintage White SUV Mountain Dust Track",
    4,
    "local:hw-v127",
    "o:sora/videos/suv-in-the-dust.mp4",
    1.7778,
    20.0,
    "The camera follows behind a white vintage SUV with a black roof rack as it speeds up a steep dirt road surrounded by pine trees on a steep mountain slope, dust kicks up from its tires, the sunlight shines on the SUV as it speeds along the dirt road, casting a warm glow over the scene. The dirt road curves gently into the distance, with no other cars or vehicles in sight."
  ],
  [
    "hw-v066",
    "Twilight Moon-Dust Crystal Flowers",
    0,
    "local:hw-v066",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__moon-dust.mp4",
    1.7778,
    8.0,
    "A snow-covered plain of iridescent moon-dust under twilight skies. Thirty-foot crystalline flowers bloom, refracting light into slow-moving rainbows. A fur-cloaked figure walks between these colossal blossoms, leaving the only footprints in untouched dust."
  ],
  [
    "hw-v153",
    "35mm B&W Step-Printing Runner",
    1,
    "local:hw-v153",
    "o:sora/videos/backward-jogger.mp4",
    1.7778,
    20.0,
    "Step-printing scene of a person running, cinematic film shot in 35mm."
  ],
  [
    "hw-v077",
    "Slow Tilt Into Churning Storm Clouds",
    2,
    "c:user_39G9Cxj4Cn1A1nXI74mIsTFo2A5/hf_20260401_095809_382ea225-24d3-4ed1-859f-abaec6181a67_thumbnail.webp",
    "d:user_39G9Cxj4Cn1A1nXI74mIsTFo2A5/hf_20260401_095809_382ea225-24d3-4ed1-859f-abaec6181a67.mp4",
    1.7778,
    8.0,
    "Extremely slow upward tilt. Clouds roll and churn organically. Lightning pulses deep within clouds — never sharp, always diffused."
  ],
  [
    "hw-v048",
    "Deep Plum Editorial With Python",
    3,
    "c:user_3MQCQPTdlDeMFctPloQzpWDMLAP/hf_20261201_092732_b6e7134d-dc8f-43a6-a265-7616dac41e13_thumbnail.webp",
    "d:user_3MQCQPTdlDeMFctPloQzpWDMLAP/hf_20261201_092732_b6e7134d-dc8f-43a6-a265-7616dac41e13.mp4",
    1.7778,
    5.0,
    "Continuous single shot, flat deep plum studio, hard key light from left. Starts exactly on the start image: the Burmese python strikes at the camera with a sharp hiss, mouth wide, then pulls back and slides away to the right across the floor as the camera pulls back smoothly to a wide full-body shot. The woman from the references (long wavy black hair, thick brows, grey-green eyes, silver septum ring), wearing the long red floral brocade coat open over a black turtleneck, black trousers and pointed black boots, bare hands with silver rings, walks slowly toward camera with the python now draped over her shoulders and coiled around one arm, calm and unbothered, ending on the composition of the reference still. Sound: a sharp python hiss, scales sliding on the floor, boot heels on a hard floor, low sub-bass hum. No music, no voice, no text."
  ],
  [
    "hw-v095",
    "Competitive Pair Figure Skating",
    4,
    "local:hw-v095",
    "b:obj/eden-cn/lapzild-tss/ljhwZthlaukjlkulzlp/user-upload/4uec3mljczzlv.mp4",
    1.7778,
    15.1,
    "Competitive figure skating live performance. Opening with a low-angle shot following the skate blades gliding on ice, with clear details of ice shavings and light reflections. Entering the spin sequence: the male skater makes a minor error due to slight axis deviation, causing a brief disruption in spin rhythm. The female skater quickly adjusts her center of gravity, keeps a calm gaze, and signals \"Stay with me\" with eye contact, guiding the male skater to regain alignment. This transitions seamlessly into clean, stable lift movements with sharp, consistent body posture. The climax is a synchronized jump combination: upright aerial posture, decisive ice landings, with perfect audio-visual alignment. The female skater wears a deep-blue figure skating dress; the male skater is in competitive athletic attire. The full sequence delivers a complete narrative from tense mistake to calm, successful execution, highlighting the technical skill and mental strength of elite pair figure skating."
  ],
  [
    "hw-v082",
    "Mumbai 2090 Monsoon Sci-Fi Night",
    0,
    "c:user_3KMl9iTZaq52PoeVDK0i7VMkRag/hf_20261121_085918_ae9f41af-b11b-4d76-b28b-17fbae310797_thumbnail.webp",
    "d:user_3KMl9iTZaq52PoeVDK0i7VMkRag/hf_20261121_085918_ae9f41af-b11b-4d76-b28b-17fbae310797.mp4",
    1.7778,
    5.2,
    "SCENE CONTEXT\nMumbai in 2090 during a heavy monsoon night. Flying auto-rickshaws weave between towering neon skyscrapers, and a young woman on a rooftop watches a giant cargo ship descend through the rain clouds.\n\nFORMAT\nControlled multi-shot sequence, three shots, 15 seconds total, HARD CUTS only, real-time motion.\n\nSHOT 1, 0:00 to 0:05\n107° diagonal field of view, wide rectilinear. The camera flies forward between rain-soaked skyscrapers covered in glowing Hindi and English signs, old balconies with laundry and satellite dishes stacked on top of glass towers. Yellow and black flying auto-rickshaws with small glowing thrusters zip past the lens on both sides, splashing rain. Far below, flooded streets glow with reflected neon.\n\nSHOT 2, 0:05 to 0:10\n47° diagonal field of view. On a wet rooftop beside a water tank, a young Indian woman in a translucent yellow raincoat stands with her back to the camera, the hood down, rain running off her shoulders. She looks up. Above the clouds a deep low hum begins and the clouds glow orange from within.\n\nSHOT 3, 0:10 to 0:15\n18° diagonal field of view, camera low on the rooftop looking up past her silhouette. A massive rusted cargo ship, as long as a city block, slowly pushes down out of the clouds, its belly lit with hundreds of orange lights, rain streaming off its hull in waterfalls. Flying rickshaws scatter around it like moths.\n\nPHYSICS\nHeavy realistic rain with wind direction, splashes on every surface, water sheeting off metal, mist around thrusters, the ship has enormous mass and moves very slowly.\n\nLIGHTING\nLow-key night, wet surfaces reflecting magenta, cyan and orange neon, backlit rain streaks, the woman as a dark silhouette against the glowing sky. Photoreal cinematic film still quality, anamorphic lens flares, fine grain.\n\nAUDIO\nPouring rain, thruster whines passing by, distant traffic horns, then a deep rumbling hum that shakes the frame. No music, no dialogue, no subtitles."
  ],
  [
    "hw-v057",
    "Post-Wedding Bathtub Carp Backward Oner",
    1,
    "c:user_31eRqPvxK5cw1U6rTxp1PDMO4mG/hf_20261115_005112_c6bd3d77-c12f-40d0-be0c-d3d376c8df5e_thumbnail.webp",
    "d:user_31eRqPvxK5cw1U6rTxp1PDMO4mG/hf_20261115_005112_c6bd3d77-c12f-40d0-be0c-d3d376c8df5e.mp4",
    1.7778,
    15.0,
    "STYLE: A real frame of modern digital cinema, NOT a 3D render, NOT a game engine, NOT a cartoon. Art-directed, colour-blocked interior look with a precise palette: dusty-rose panelled walls, mustard-ochre velvet, terracotta, cream and honey wood, with accents of leaf green, teal tile and deep navy; always one warm patch against one cool patch in the frame; every room densely dressed with lived-in props. Wide-angle cinema lens 24mm throughout, moderate perspective stretch and light barrel curvature only at the edges, deep focus with every room readable. Motivated morning light only: soft low sun through windows from screen-right, warm bars of light across floors and walls, cool shade between them, soft contrast, clean deep shadows with detail, gentle halation and a light haze with floating dust and confetti in the beams. Real skin with pores and a soft healthy sheen, warm peach tones, believable morning-after tiredness. Fine natural texture, minimal grain. Real-time 24fps, true 180-degree shutter, natural motion blur, no frame interpolation.\n\nONE CONTINUOUS TAKE: 15.0 s, a single unbroken shot, no cuts, no edits, no dissolves, no time jumps; one gimbal operator walking smoothly BACKWARD through the apartment at a slow, steady pace, the camera always facing the way it came from, revealing each room as it backs out of the previous one. Camera height 1.3 m.\n\nCAST (adults 25-32, same outfits throughout):\nGROOM = dark curly hair, black tuxedo soaking wet, white shirt, black bow tie hanging crooked, one shoe missing.\nBRIDE = long dark hair in a slightly undone updo, white wedding dress, long sheer veil, bare feet.\nBEST MAN 1 = blond, grey suit, jacket off, white shirt.\nBEST MAN 2 = curly red hair, navy suit, loosened tie.\nGOAT = a small white goat.\nFISH = one large live golden-bronze carp.\n\nAPARTMENT LAYOUT (in the order the camera backs through it): teal-tiled bathroom → narrow dusty-rose hallway → large living room → kitchen with the open front door. The door frames line up so the camera passes straight through them.\n\nTIMELINE:\n0.0-3.0s HOOK. The camera starts 1.2 m from a white bathtub full to the brim with water, in the teal-tiled bathroom: the GROOM sits upright in the tub fully dressed in his wet tuxedo, completely calm and serious, holding the live carp in both arms like a baby, the carp's tail slowly flapping, water dripping from his sleeves; rubber ducks and a wilted boutonniere float around him; he looks straight into the lens without blinking. The camera starts moving slowly backward.\n3.0-6.0s The camera backs out through the bathroom door into the narrow dusty-rose hallway: the groom and his carp stay visible in the doorway, getting smaller; in the hallway a shower curtain is draped over the coat hook like a veil, a man's black shoe sits on top of a wall lamp, rose petals and champagne corks lie along the honey wood floor, a trail of wet footprints leads back toward the bathroom.\n6.0-11.0s The camera keeps backing into the large living room, slowly turning 45 degrees to the left so the whole room opens up: BEST MAN 1 sleeps standing upright inside an open wardrobe on screen-left, arms crossed; BEST MAN 2 snores under the coffee table hugging a disco ball; a two-tier white wedding cake on the mustard sofa is half eaten with a fork stuck upright in it; the GOAT stands calmly eating white flowers from a fallen floral arch; balloons on the ceiling, confetti on the rug; on the sideboard an EMPTY fish tank with clear water and the bride's bouquet standing inside it instead of a fish.\n11.0-15.0s The camera backs into the kitchen by the open front door, still at 1.3 m, and settles to a stop: the BRIDE sits on the kitchen counter in her wedding dress and veil, barefoot, legs crossed, perfectly calm, holding a big mug of coffee with both hands; she takes a slow sip, looks straight into the lens and raises one eyebrow with a tiny knowing half-smile; behind her, deep in the frame through the doorways, the living room chaos and the tiny lit bathroom door are still visible. Hold on her. The lower third of the frame stays calm and uncluttered for a logo and slogan added in the edit.\n\nCAMERA: one slow, steady backward gimbal move through all four spaces, a 45-degree turn left in the living room, then a soft stop in the kitchen. 24mm throughout. Never cutting, never speeding up.\n\nAUDIO: quiet morning room tone, water dripping from the tuxedo, the carp's tail slapping the water, a distant snore, the goat chewing and one short bleat, a balloon squeaking, a fridge hum, the bride's slow sip of coffee, then a single soft piano note exactly when she raises her eyebrow. No speech, no lyrics, no music before 14.0 s.\n\nCONTINUITY: the groom stays in the bathtub holding the carp the whole time and is still visible far away through the doorways at the end; nobody in the living room wakes up or moves except the goat chewing; the fish tank stays empty with the bouquet in it.\n\nLOCKS: one continuous take with no cuts; the camera moves only backward; adults only, natural skin; no text, no letters, no logos anywhere; real photographic look, no CGI."
  ],
  [
    "hw-v156",
    "IMAX Monochrome Storm Cloud Wall",
    2,
    "c:user_394ZxXrzZj8NGU3dgFlcx0qEd4R/hf_20260227_134806_98e0dd7d-e87c-477b-be69-4e2789b0e6c0_thumbnail.webp",
    "d:user_394ZxXrzZj8NGU3dgFlcx0qEd4R/hf_20260227_134806_98e0dd7d-e87c-477b-be69-4e2789b0e6c0.mp4",
    1.7778,
    8.0,
    "Ultra realistic cinematic shot of dramatic storm clouds filling the sky as radio static grows louder, lightning flashing behind clouds, cinematic lighting, IMAX scale. Camera slowly zooming into dark clouds. Sound of heavy radio static.\nUnknown distorted voice over radio: “Stay… inside.”"
  ],
  [
    "hw-v029",
    "Sandstone Cliff Luxury Fashion Glide",
    3,
    "c:user_3LSkJsZtN8e67o2yGBrlMLaQLVR/hf_20261101_114730_8581a274-051e-499c-bdc8-826189db27e1_thumbnail.webp",
    "d:user_3LSkJsZtN8e67o2yGBrlMLaQLVR/hf_20261101_114730_8581a274-051e-499c-bdc8-826189db27e1.mp4",
    0.7985,
    10.0,
    "Create a 10-second ultra-realistic cinematic luxury fashion film based on the uploaded reference image. Start with a spectacular wide-angle aerial drone shot, smoothly flying forward and descending toward the two models seated beside the monumental red sandstone cliff. Reveal the entire desert landscape and dining table. Gradually approach the table, capturing the three glowing candles, wine glass, fruit arrangement and red checkered tablecloth in beautiful detail. Continue with a smooth cinematic camera glide toward the woman, showcasing her elegant ivory-white sculptural quilted outfit, intricate stitching, padded sleeves, gold buttons and accessories. Finish with a slow, intimate close-up of her face, eyes, makeup and feather headpiece. Preserve both models' exact facial identities, hairstyles, body proportions, original poses and clothing. Maintain the original environment, composition and all important objects. Golden hour lighting, warm terracotta color grading, realistic skin texture, natural fabric details, subtle atmospheric haze, shallow depth of field and premium editorial cinematography. Smooth stabilized drone movement, seamless camera progression, natural motion and photorealistic 4K quality. No cuts, no flickering, no camera shake.\n\nNEGATIVE: Face distortion, identity change, clothing deformation, altered facial features, extra fingers, extra limbs, duplicated objects, disappearing accessories, warped table, artificial skin, excessive motion blur, jitter, flickering, random logos, text artifacts, low resolution."
  ],
  [
    "hw-v061",
    "Marble Ocean Portal Freezing Waves",
    5,
    "c:user_2x2BEYYaMmUIFqILEjK4coH6sPW/hf_20260205_170653_ef5ad394-d28b-4291-b185-59dfc9b5528f_thumbnail.webp",
    "d:user_2x2BEYYaMmUIFqILEjK4coH6sPW/hf_20260205_170653_ef5ad394-d28b-4291-b185-59dfc9b5528f.mp4",
    0.9972,
    10.0,
    "Waves crash against slabs, splashes, and at some point everything freezes and stops. A cold wind begins to blow and snow falls."
  ],
  [
    "hw-v112",
    "Arctic Icebreaker & Shadow Beneath",
    0,
    "c:user_31lBtVQtCqFahggHl81gnmBPXnS/hf_20261126_073119_069c804f-2b61-4e4b-916e-162b6df85b21_thumbnail.webp",
    "d:user_31lBtVQtCqFahggHl81gnmBPXnS/hf_20261126_073119_069c804f-2b61-4e4b-916e-162b6df85b21.mp4",
    2.3319,
    15.1,
    "# global_caption\n\ncore_caption:A 15-second sequence of three shots of photoreal live-action film footage in which a small icebreaker sits trapped in pack ice at night under its floodlights while a colossal dark shape glides beneath the ice; the ice heaves into a ridge, cracks race to the hull, and a pressure ridge bursts upward beside the ship in standing slabs and black water, moving from frozen stillness to violent upheaval.\nformat_and_structure:15 seconds, 21:9, real-time motion. Three shots joined by hard cuts at 5.0s and 10.0s.\nnarrative_and_emotional_design:Silence and cold; a shadow too big to be anything known; then the ice itself becomes the threat; the thing is never seen, only felt through the ice; the clip ends as a new crack races under the camera; the emotion is carried by scale, sound and the crew's frozen stillness.\nvisual_design:Photoreal live-action film, anamorphic 2.39:1 look with horizontal flares from the floodlights; arctic night, a near-black sky and a pale moon low on the horizon; the ship's hard white floodlights pooling on blue-white ice; translucent ice near the ship where the light reveals dark water beneath; breath vapour, ice crystals glittering in the beams, drifting snow; cold blue-steel grade with the red hull as the only strong colour; fine 35mm film grain.\naudio_design:Near silence at first: wind over ice, the ship's low diesel hum, metal creaking in the cold; then deep groaning ice and booming cracks like thunder underfoot, the hull groaning, slabs of ice breaking and crashing, black water surging; the crew's sharp breathing; No music; No dialogue.\n\ncontinuity_requirements:Exactly one ship: the small icebreaker with a red hull and white superstructure | Exactly two crew members, both in orange cold-weather suits, seen only in shot 2; each keeps one head, two arms and two legs | The shape under the ice is only ever a dark shadow seen through the ice; it never breaks the surface and is never fully seen | The ship stays upright and whole; it only lurches and lists slightly | The floodlights stay on and the moon stays low behind the ship | Cracks and broken ice only accumulate\n\n# reference_bank\n\n## reference_bank1\n\nreference_identifier:ref_ship\nreference_type:object\nlabel:Icebreaker\nrole:The trapped ship and the source of all light on the ice.\ndescription:the small icebreaker with a red hull and white superstructure\nappearance_or_design:A 60-metre icebreaker with a red steel hull scraped pale by ice, a white superstructure and bridge, a single yellow funnel, bright white floodlights on its masts pointing down onto the ice, steel rails along the deck, frost on every surface.\n\n## reference_bank2\n\nreference_identifier:ref_crew\nreference_type:character\nlabel:Crew\nrole:Two crew members watching the ice from the deck.\ndescription:two crew members in orange cold-weather suits\nappearance_or_design:Two adults in bulky orange insulated suits with fur-trimmed hoods up, dark goggles pushed up on their foreheads, thick gloves, each holding a long black flashlight; faces red from the cold, breath steaming.\n\n## reference_bank3\n\nreference_identifier:ref_shape\nreference_type:object\nlabel:The shape\nrole:The colossal thing moving under the ice, felt but never seen.\ndescription:a colossal dark shadow gliding beneath the ice\nappearance_or_design:A long, smooth, dark silhouette more than twice the length of the ship, visible only through the translucent ice where the floodlights fall, with a faint long ridge along its back; it moves slowly and steadily; its outline is soft and its details stay hidden in the dark water.\n\n## reference_bank4\n\nreference_identifier:ref_ice\nreference_type:setting\nlabel:Pack ice\nrole:The only location; the floodlights and the moon are the only light.\ndescription:a frozen sea of pack ice at night around the trapped ship\nappearance_or_design:Flat white and blue pack ice stretching to the horizon, old pressure ridges and snow drifts, patches of clear translucent ice around the ship, a near-black sky with a few stars, a pale low moon behind the ship.\n\n# shot_timeline\n\n## shot_timeline1\n\nshot_identifier:shot_01_shadow\n\ntime_range_seconds:0.0 | 5.0\nscene_reference_identifier:ref_ice\nshot_caption:High aerial wide: the ship sits motionless in its pool of floodlight on the ice; a vast dark shadow slides beneath the ice past the bow and fades into the dark; the ice lies still again.\ncamera_lighting_and_composition:Drone high wide looking down at 45 degrees, 24mm anamorphic, a slow steady descent and push toward the ship; the ship in the centre, the moon low at the top of frame; the floodlights making a bright pool around the ship with black ice beyond; deep focus.\nmotion_and_physical_logic:From 0.0s snow drifts through the floodlight beams; at 1.6s a dark shadow appears beneath the ice at the left edge of the floodlit pool; from 2.0s to 4.4s it glides slowly and steadily past the bow from left to right, more than twice as long as the ship; at 4.4s its tail end fades into the dark ice on the right; the ice surface stays still.\n\nreference_identifiers:ref_ship | ref_shape | ref_ice\n\naudio_event_identifiers:audio_night | audio_ice\n\n## shot_timeline2\n\nshot_identifier:shot_02_deck\n\ntime_range_seconds:5.0 | 10.0\nscene_reference_identifier:ref_ice\nshot_caption:Cut to a medium shot on deck behind the two crew at the rail: they sweep flashlights over the ice; the ice beyond the bow heaves upward in a long ridge; black cracks race to the hull; the ship lurches and both crew grab the rail.\ncamera_lighting_and_composition:Handheld medium shot from behind the two crew at the rail, 35mm anamorphic, looking past their shoulders down onto the floodlit ice; subtle drift, then strong shake when the ship lurches; focus shifting from the crew to the heaving ice.\nmotion_and_physical_logic:From 5.0s the crew sweep their flashlight beams across the ice; at 6.4s the ice 40 m beyond the bow bulges upward in a long low ridge, snow sliding off it; at 7.4s black cracks shoot across the ice toward the hull in a branching pattern; at 8.2s the cracks reach the hull and the ship lurches, listing slightly to the left; both crew grab the rail with both hands, one flashlight dropping and rolling across the deck; at 9.2s the ship settles at its slight list, the crew frozen at the rail.\n\nreference_identifiers:ref_ship | ref_crew | ref_ice\n\naudio_event_identifiers:audio_night | audio_ice | audio_hull | audio_crew\n\n## shot_timeline3\n\nshot_identifier:shot_03_ridge\n\ntime_range_seconds:10.0 | 15.0\nscene_reference_identifier:ref_ice\nshot_caption:Cut to a low wide shot on the ice 80 m from the ship: a pressure ridge bursts upward in tall standing slabs and black water; the highest slabs crash back down; a new crack races across the ice straight under the camera.\ncamera_lighting_and_composition:Low static camera on the ice surface, 24mm anamorphic, the floodlit ship on the right side of frame, the ice field in the foreground; deep focus; the camera jolts and tilts as the ice beneath it cracks.\nmotion_and_physical_logic:From 10.0s the ice between the camera and the ship groans and bulges; at 10.8s it bursts upward into a 15-metre ridge of tilted slabs, each slab thick and white with blue edges, black water surging up between them and spilling across the ice; at 12.4s the highest slabs topple and crash back down, shattering into blocks; at 13.6s a black crack races across the ice from the ridge straight toward and under the camera; the clip ends as the ice under the camera tilts.\n\nreference_identifiers:ref_ship | ref_shape | ref_ice\n\naudio_event_identifiers:audio_night | audio_ice | audio_hull\n\n# audio_event_timeline\n\n## audio_event_timeline1\n\naudio_event_identifier:audio_night\nevent_type:ambient\n\ntime_range_seconds:0.0 | 15.0\nsource_reference_identifier:ref_ice\naudio_caption:Wind moving over open ice, the ship's low diesel hum, metal creaking in the cold, the faint hiss of drifting snow.\nsynchronization_note:Continuous and low under every other sound.\n\n## audio_event_timeline2\n\naudio_event_identifier:audio_ice\nevent_type:sound effect\n\ntime_range_seconds:1.6 | 15.0\nsource_reference_identifier:ref_shape\naudio_caption:A deep, slow groan travelling through the ice as the shadow passes, then booming cracks like close thunder and the long grinding rumble of ice heaving.\nsynchronization_note:Groan from 1.6s, cracks at 7.4s and 13.6s, the burst at 10.8s.\n\n## audio_event_timeline3\n\naudio_event_identifier:audio_hull\nevent_type:sound effect\n\ntime_range_seconds:8.2 | 15.0\nsource_reference_identifier:ref_ship\naudio_caption:The steel hull groaning under pressure, the rail rattling, a flashlight clattering across the deck, then ice slabs crashing down and black water surging over the ice.\nsynchronization_note:Hull at 8.2s, flashlight at 8.4s, slabs at 12.4s.\n\n## audio_event_timeline4\n\naudio_event_identifier:audio_crew\nevent_type:foley\n\ntime_range_seconds:5.0 | 10.0\nsource_reference_identifier:ref_crew\naudio_caption:Two people breathing sharply and fast close to the camera, gloves squeaking on the frozen rail; wordless.\nsynchronization_note:Breathing quickens at 6.4s; a sharp intake of breath at 8.2s.\n\ngeneration_requirements:Cuts: exactly two, at 5.0s and 10.0s | Ship: exactly one; it stays whole and upright | Crew: exactly two, on deck in shot 2 only | The shape stays a shadow under the ice; it never surfaces and never shows eyes, teeth or a face | Spoken lines: none. Music: none | The only lights are the floodlights, flashlights and moon; nothing else glows | No logos, names or text on the ship | No slow motion | Live-action film look throughout, never game or CG"
  ],
  [
    "hw-v035",
    "Bearded Elder Artist Leica Close-Up",
    1,
    "local:hw-v035",
    "o:sora/videos/closeup-man-in-glasses.mp4",
    1.7778,
    20.0,
    "An extreme close-up of an gray-haired man with a beard in his 60s, he is deep in thought pondering the history of the universe as he sits at a cafe in Paris, his eyes focus on people offscreen as they walk as he sits mostly motionless, he is dressed in a wool coat suit coat with a button-down shirt , he wears a brown beret and glasses and has a very professorial appearance, and the end he offers a subtle closed-mouth smile as if he found the answer to the mystery of life, the lighting is very cinematic with the golden light and the Parisian streets and city in the background, depth of field, cinematic 35mm film."
  ],
  [
    "hw-v059",
    "Green Leaf Raindrop Splash Macro",
    2,
    "c:user_33QBKaWiSbokEr3eoT9tYg6AUiZ/hf_20260501_083132_65d62149-7407-47ff-834c-293b2f66397a_thumbnail.webp",
    "d:user_33QBKaWiSbokEr3eoT9tYg6AUiZ/hf_20260501_083132_65d62149-7407-47ff-834c-293b2f66397a.mp4",
    0.5625,
    8.0,
    "extreme macro shot of a single water droplet forming at the tip of a green leaf after rain, the droplet slowly growing larger and heavier, the leaf tip bending slightly under the weight, tiny veins and natural imperfections visible on the leaf, soft natural daylight, realistic water physics, shallow depth of field, natural background bokeh, subtle handheld micro movement, organic texture, looks like real phone macro footage, the droplet finally falls in the last second and creates a soft splash on another leaf below, the splash briefly fills the frame to create a seamless loop back to a new droplet forming, no fantasy style, no cartoon, no CGI look, no AI look, no text, no logo, 9:16 vertical, 8 seconds"
  ],
  [
    "hw-v047",
    "Forest-Green Studio & Bengal Tiger",
    3,
    "c:user_3MQCQPTdlDeMFctPloQzpWDMLAP/hf_20261201_093201_f3f5cf08-38b4-4f94-932a-360d28266511_thumbnail.webp",
    "d:user_3MQCQPTdlDeMFctPloQzpWDMLAP/hf_20261201_093201_f3f5cf08-38b4-4f94-932a-360d28266511.mp4",
    1.7778,
    5.0,
    "Continues seamlessly from the last frame, same forest-green studio, same hard key light from the left. The woman stops and stands still, the Bengal tiger sits down at her side. The camera pushes in slowly toward her until the red floral brocade of the coat fills the frame, the woven pink peonies catching the raking light, then tilts down to the tiger's face as it stares straight into the lens with amber-gold eyes. Ends holding on the stare. Sound: continuing low sub-bass hum, one low chuffing growl at the end. No music, no voice, no text."
  ],
  [
    "hw-v027",
    "Coastal Road Rom-Com Opening",
    1,
    "c:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261121_041806_b80ebb96-bba0-4824-8e6d-d251a9611a92_thumbnail.webp",
    "d:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261121_041806_b80ebb96-bba0-4824-8e6d-d251a9611a92.mp4",
    1.7778,
    30.0,
    "PROJECT CONTEXT:This is the opening scene of a 3-minute-40-second cinematic romantic comedy short film titled “DIVINE RECALIBRATION.”The film is a sophisticated live-action romantic comedy with subtle magical realism, grounded humor, emotional warmth, and natural human performances. It follows a witty, elegant woman in her mid-50s who writes a humorous letter to the universe asking for a kind, emotionally available partner. Later, a refined gentleman’s malfunctioning GPS and mysterious brass compass will guide him toward her on a California coastal trail.Maintain a premium independent feature-film look: ARRI Alexa 35-inspired image quality, anamorphic cinematic lenses, 24 fps, widescreen 16:9, natural California coastal lighting, shallow depth of field, realistic colors, elegant camera movement, and believable human acting.Use consistent fictional characters throughout the film. No celebrity likenesses. No subtitles. No text overlays. No artificial montage. No distorted hands or faces."
  ],
  [
    "hw-v154",
    "19th-Century Ship Storm Top-Down",
    0,
    "c:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260711_222358_80481acc-23e6-42f9-9bb8-9436785c7143_thumbnail.webp",
    "d:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260711_222358_80481acc-23e6-42f9-9bb8-9436785c7143.mp4",
    1.7918,
    10.0,
    "Use the uploaded image as the exact visual reference. Preserve the high overhead bird’s-eye view looking straight down on a 19th-century sailing ship cutting through violent ocean water. Keep it true black-and-white only, silver-toned monochrome, never sepia, never brown, with aged historical realism, visible film grain, light scratches, soft vignetting, deep blacks, bright sea foam, and no AI gloss.\nCreate a cinematic overhead moving shot where the ship is actively traveling forward through the frame, not rocking in place. The vessel should drive steadily ahead through rough water, the bow cutting into waves and leaving churned white foam around the hull. Let the ship move completely through the shot — entering lower frame, advancing powerfully across the image, and continuing forward until it nearly exits the upper frame, so the audience feels real progress across the ocean.\nThe people on deck must have clear natural action, not stand frozen. Sailors and passengers move with purpose: one crewman hurries across the deck carrying a line, another braces himself and pulls rope, another crouches near the bow securing gear, another steadies himself at the rail, one figure crosses the center deck quickly, and one person near the hatch turns and grabs hold as the ship surges. Their movements should feel reactive to the sea — shifting weight, gripping rigging, ducking spray, adjusting stance, pulling lines, securing loose objects. Everyone should move at slightly different rhythms so the deck feels alive and real.\nKeep the camera mostly overhead and stable, with only subtle drift, allowing the forward travel of the ship to tell the story. Emphasize the geometry of the rigging, the sweep of the foaming water, and the sense of relentless passage across the Atlantic.\nAudio: crashing waves, water surging hard against the hull, rigging creaks, ropes straining, sails snapping in the wind, deck boards groaning, footsteps running across wet planks, distant shouted effort without clear dialogue.\nNegative: no talking, no lip sync, no mouths visibly speaking, no frozen figures, no posing, no synchronized movement, no modern objects, no modern ship details, no cartoon motion, no exaggerated swaying, no ship drifting sideways, no sepia, no color, no glossy AI finish."
  ],
  [
    "hw-v055",
    "Green-Wall Red Ribbon & Passing Horse",
    1,
    "c:user_33h11Cz2WhMxjw4lNvVTQbs3Kxz/hf_20261117_171834_a6ef587d-58fd-4655-b262-68afc2220ed4_thumbnail.webp",
    "d:user_33h11Cz2WhMxjw4lNvVTQbs3Kxz/hf_20261117_171834_a6ef587d-58fd-4655-b262-68afc2220ed4.mp4",
    1.7778,
    5.0,
    "A wide, frontal, symmetrical tableau on a carpeted floor in a room with a dark green wall: two people rocking toward each other, tied by a red ribbon, eyes locked, while a horse walks through.\n\nA blonde woman in a light purple long-sleeved shirt and tan skirt sits with her legs tucked under her, a shaven-headed man in a black blazer and purple striped trousers sits opposite her with his legs extended. A long red ribbon is stretched between them, pulled taut; a brown wicker basket stands between them untouched.\n\nThe shot is one held moment. Their eyes are open and fixed on each other the whole time and never leave: he leans forward and pulls her toward him, she leans back and draws him with her, then she pulls and he yields. The rocking is slow and continuous, one pulling while the other gives, the ribbon trembling but never slackening, their upper bodies creeping toward and away from each other like a slow argument. Their hands stay where they are, her hands in her lap, his flat on the carpet. At the same time, from the left edge of the frame the front legs of a horse step into the room - shod hooves on the carpet, pale fetlocks, the slow weight of a large animal walking past behind them - the legs cross the frame and leave at the right. Neither of them turns, blinks or breaks the look, and the rocking never stops for the animal.\n\nCamera: completely static, frontal, eye-level, symmetrical, locked for the whole take - no movement, no zoom, no cut. The animal enters and leaves a still frame while they keep moving inside it.\n\nTone: deadpan, theatrical, editorial; absurd and ceremonial, a private ritual continuing undisturbed while something enormous walks past behind them.\n\nSound: ribbon creaking with every pull, fabric shifting on skin, hooves pressing into carpet in a slow rhythm, the animal's breath, two quiet breaths in rhythm with the rocking, a hollow room tone. no music, no score.\n\nKeep the opening frame's composition, the two figures, their wardrobe, the green wall, the carpet and the basket exactly; the only changes are their continuous rocking, their open eyes on each other, and the horse's legs crossing the frame."
  ],
  [
    "hw-v143",
    "Minimalist Origami Field Top-Down",
    2,
    "local:hw-v143",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__paper.mp4",
    1.7778,
    8.0,
    "The scene opens with a top-down or wide-angle shot showcasing a vast, perfectly flat, neutral-colored surface – perhaps the polished concrete floor of an enormous, empty aircraft hangar, or a giant, minimalist tabletop stretching beyond the frame, under bright, even, shadowless studio lighting. This surface is meticulously covered with thousands upon thousands of small, identical, brightly colored paper squares, arranged in a simple, orderly grid. Each square is a single, vibrant, uncreased sheet – a sea of reds, blues, yellows, greens, oranges, creating a stunning, static mosaic of pure potential. The atmosphere is one of quiet anticipation, a sense of immense latent energy waiting to be unleashed. There is no visible mechanism, no hint of how these papers might be manipulated. Within an 8-second sequence, initiated by an unseen cue – perhaps a subtle, almost inaudible, low-frequency hum that ripples almost invisibly across the surface, or a sudden, soft flash of diffused light – all the thousands of paper squares simultaneously, and with breathtaking precision, leap a few inches into the air as if startled into life. Then, in a mesmerizing, perfectly synchronized, and incredibly high-speed aerial ballet, they begin to fold themselves in mid-air. With impossible, almost magical celerity and accuracy, unseen forces guide each individual square through a complex series of sharp creases, neat tucks, and intricate folds. The swarm of fluttering, self-constructing papers is a blur of color and motion, a chaotic yet utterly controlled explosion of activity. Within a mere five to six seconds, this frenetic process of airborne origami completes. Each of the thousands of squares has transformed into an identical, perfectly formed, complex origami figure – perhaps graceful cranes with outstretched wings, delicate multi-petaled lotus flowers, or miniature, intricately detailed dragons. In the final two to three seconds of the sequence, these newly formed origami figures, still hovering in mid-air, then smoothly and rapidly arrange themselves, like a flock of perfectly trained birds or a sophisticated, self-organizing swarm of nanobots, into a stunning, larger, three-dimensional collective pattern or a recognizable mosaic image – perhaps a giant, hovering sphere composed of countless tiny birds, or a complex, flowing wave of flowers, or even a pixel-perfect, three-dimensional representation of a face or symbol. This collective sculpture holds its form for a beat before the individual origami figures begin to gently, gracefully, and silently settle back down onto the surface, now arranged in their magnificent new configuration. This entire rapid, impossible, and beautiful transformation – from simple squares to a synchronized swarm of self-folding forms creating a complex collective artwork – is the core, eye-popping, and meticulously detailed VFX spectacle of the 8-second sequence. The visual is one of magical precision, emergent complexity, and the beauty of mass synchronized action."
  ],
  [
    "hw-v045",
    "White Desert Iridescent Silk Couture",
    3,
    "c:user_2vWZBg8VOZs8G5cX4jFf1me7uWi/hf_20260910_223651_e25fce63-e2d5-4043-87c1-1ca21b4a2562_thumbnail.webp",
    "d:user_2vWZBg8VOZs8G5cX4jFf1me7uWi/hf_20260910_223651_e25fce63-e2d5-4043-87c1-1ca21b4a2562.mp4",
    1.3333,
    30.0,
    "Cinematic high-fashion commercial in a surreal dreamscape. A tall, elegant woman in a flowing floor-length iridescent silk dress that shifts between lavender and gold walks barefoot across an endless desert of pure white sand beneath a deep violet sky, two pale moons hanging low on the horizon. She moves slowly and gracefully along the crest of a dune, the hem of her dress trailing behind her as grains of sand lift from the ground and float upward around her. She pauses, looks back over her shoulder, then turns and holds a still pose with her chin raised as the wind lifts her dress into slow, billowing waves that ripple like liquid. Behind her the stars streak across the sky and the dunes gently ripple like water. She continues walking toward a lone mirror standing in the sand that reflects a golden sunset instead of the purple sky, her reflection moving slightly out of sync with her. Dreamy, hypnotic, and trippy, with soft haze, drifting particles, anamorphic lens flares, shallow depth of field, and 35mm film grain."
  ],
  [
    "hw-v081",
    "Neon Wet Asphalt Dual-Car Drone Drop",
    4,
    "c:user_3ByNrTf7DUrNUmdSoHmFFJuzb0E/hf_20260413_082851_31496c30-82d6-4044-8705-2b2de5f68739_thumbnail.webp",
    "d:user_3ByNrTf7DUrNUmdSoHmFFJuzb0E/hf_20260413_082851_31496c30-82d6-4044-8705-2b2de5f68739.mp4",
    1.7933,
    3.0,
    "Drone straight-down descent at 60fps; two dark cars split left/right lanes below; teal and amber light streaks on wet asphalt; camera slowly rotates 8° clockwise mid-shot."
  ],
  [
    "hw-v078",
    "Stormy Sea Chair 360 Orbit & Wave",
    0,
    "c:user_3AHaIYwGK4sGQemkhRt3Y4p2Dr2/hf_20260228_053402_f6da0408-445a-494f-8aa1-99b091d5d1b3_thumbnail.webp",
    "d:user_3AHaIYwGK4sGQemkhRt3Y4p2Dr2/hf_20260228_053402_f6da0408-445a-494f-8aa1-99b091d5d1b3.mp4",
    1.7918,
    12.0,
    "A dark cinematic scene, man in black hoodie sitting on a chair in the middle of the sea, camera orbiting around him in a smooth 360 cinematic shot, dramatic clouds, strong wind, emotional atmosphere, realistic ocean simulation, suddenly a giant wave appears behind him, massive water crash, the wave hits him and he disappears under the water, slow motion splash, film color grading, moody lighting, realistic storm, movie scene, masterpiece, ultra realistic, 4k, cinematic"
  ],
  [
    "hw-v152",
    "35mm B&W Snowfield Armchair",
    1,
    "c:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135828_d7dbe412-8033-43b6-b6a3-3d7974f154c1_thumbnail.webp",
    "d:user_3CPRMRgIcqK6KCgFIGJsRME95wo/hf_20261115_135828_d7dbe412-8033-43b6-b6a3-3d7974f154c1.mp4",
    1.3382,
    15.0,
    "Three-shot black-and-white film, one continuous moment, same young woman, same night, same place. Look of a pushed 35mm night photograph: true monochrome, heavy coarse film grain, soft grey-white highlights, lifted blacks, harsh flash falling off into black. Cameras stay still on a tripod in every shot; hard cuts between shots, no camera moves.\n\nShot 1 (0-5s), wide, exactly the start image: a young woman in a pale cardigan sits in an old armchair alone in a snowfield at night, calmly knitting a long pale scarf; snow falls steadily; an old dented British First World War helmet, half full of snow, rests on the armrest beside her.\n\nShot 2 (5-10s), close-up on her hands: the knitting needles slowly finish a row of soft wool; snowflakes land and melt on her knuckles. Small, quiet, tender. Soft focus, flash light.\n\nShot 3 (10-15s), back to the same wide shot: she pauses, takes the loose end of the scarf and gently wraps it once around the old helmet on the armrest, as if keeping someone warm, then lowers her eyes and goes back to knitting. Hold.\n\nKeep her face, hair, cardigan, the armchair, the helmet shape and the snowfield identical across all three shots. Slow, restrained, real snowfall and wool. No colour, no other people, no crying, no text, no fast motion, no warping hands or needles."
  ],
  [
    "hw-v024",
    "Eagle-Eye Aerial Golden Desert Walker",
    2,
    "c:user_351djw9olRbdfPRZBxbzApY42Ij/hf_20260131_122032_4fc3631c-abe5-419c-ba48-1bf429657186_thumbnail.webp",
    "d:user_351djw9olRbdfPRZBxbzApY42Ij/hf_20260131_122032_4fc3631c-abe5-419c-ba48-1bf429657186.mp4",
    1.7918,
    10.0,
    "“Cinematic eagle-eye aerial shot over a vast golden desert at sunset. The camera remains mostly stationary in the air with a very slow, subtle backward drift, maintaining a high top-down perspective. A lone human figure is walking toward the camera, moving from the far distance into the foreground, crossing over natural sand dunes instead of following a fixed footpath. The footprints appear dynamically behind the person as they advance. The desert dunes stretch endlessly in all directions, creating a strong sense of isolation and scale. Soft wind moves fine sand particles across the surface. The distant city skyline stays far in the background, hazy and atmospheric. Motion is smooth, cinematic, drone-like, with ultra-realistic lighting, warm golden tones, natural shadows, atmospheric depth, epic scale, film-quality realism, 4K.”"
  ],
  [
    "hw-v043",
    "Stormy Cliff Crimson Gown Letter",
    3,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261120_112528_a510abf4-c5b1-47e3-a88c-12bdfadd696c_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261120_112528_a510abf4-c5b1-47e3-a88c-12bdfadd696c.mp4",
    1.7778,
    13.0,
    "One continuous, intensely cinematic shot at stormy blue hour. A woman in a magnificent flowing crimson silk gown stands on a vast coastal cliff, holding a handwritten letter.\n\nShe closes her eyes, takes a deep breath, slowly extends her arm and deliberately opens her fingers, surrendering the letter to the powerful ocean wind. She never tries to retrieve it.\n\nCAMERA CHOREOGRAPHY: Begin with a distant three-quarter tracking shot, rapidly accelerate into a tight orbit around her extended arm as her fingers release the paper. Execute a sharp whip-pan following the letter as it catches a violent gust and spirals upward. The camera dives beneath the airborne letter, rolls 180 degrees around its trajectory, then performs an aggressive backward tracking movement as the paper tumbles across the immense coastline.\n\nWithout cutting, the camera sweeps past the flying letter, arcs high above the cliff, then executes a dramatic descending spiral to reveal the woman standing completely still, her crimson dress violently streaming behind her. Finish with an explosive aerial pullback, leaving her as a tiny red silhouette against the monumental dark ocean.\n\nThe letter must visibly travel away from her, carried by realistic turbulent wind. Her emotional release is expressed through complete stillness after opening her hand. Natural human anatomy, physically accurate paper aerodynamics, realistic fabric dynamics, powerful parallax, dynamic focal transitions, extreme camera acceleration and deceleration, breathtaking cinematic scale, photorealistic live-action cinematography.\n\nNo cuts, no slow motion, no reaching for the letter, no regretful gestures, no duplicated paper, no CGI, no artificial floating."
  ],
  [
    "hw-v142",
    "Out of Frame Cut-Paper Stop-Motion",
    2,
    "c:user_3AJ81yVOPcV4i0DyMlx2anRkNOj/hf_20261128_081634_b93dd21e-9c42-4600-a595-97de1a6d4e4f_thumbnail.webp",
    "d:user_3AJ81yVOPcV4i0DyMlx2anRkNOj/hf_20261128_081634_b93dd21e-9c42-4600-a595-97de1a6d4e4f.mp4",
    0.5625,
    9.0,
    "OUT OF FRAME. One vertical 9:16 handmade paper cutout stop-motion cartoon. Use uploaded composition, adapting it to vertical by extending blue paper at the top. Locked overhead camera. One small faceless orange paper puppet on a cobalt-blue textured cardstock sheet over matte charcoal backing. Keep same puppet shape, color, paper fibers and soft fixed side light. 0–2 seconds: the loose lower-right corner lifts and the puppet notices. 2–4 seconds: the puppet grabs the lifted corner with both hands and pulls. 4–7 seconds: that same blue cardstock curls diagonally into a paper roll exposing charcoal underneath. The puppet tips and tumbles off the moving blue sheet, descending out of view. 7–9 seconds: match cut to the same puppet landing in a squat on another identical blue cardstock sheet, and the same lower-right corner lifts again. Precise handmade frame-stepped movement, natural physical paper curl and little contact shadows. Audio: only synced dry paper rustle on the lift, crisp cardstock crackle during the roll, and one short muted paper thump on landing. No music, vocals, melody or ambient score. No text, logos, frames or other characters."
  ],
  [
    "hw-v104",
    "Colossal Blue Energy Shockwave",
    0,
    "c:user_3464q2CuR3ox2nFIK4R7iGBavd9/hf_20260124_032610_7a106ebe-6e9c-4db1-b300-2f519f2dfcac_thumbnail.webp",
    "d:user_3464q2CuR3ox2nFIK4R7iGBavd9/hf_20260124_032610_7a106ebe-6e9c-4db1-b300-2f519f2dfcac.mp4",
    1.7918,
    5.1,
    "Epic cinematic energy transformation video.\nA colossal glowing blue energy sphere grows rapidly in the center of the scene.\nThe sphere pulses and expands, crackling with intense blue sparks and radiant light.\nAs it grows, the blue energy intensifies, spreading across the screen.\nSuddenly, the sphere erupts into a blinding white light, completely filling the entire frame.\nDebris, energy particles, and shockwaves scatter outward as the city/environment is bathed in pure white energy.\nCinematic motion blur, camera shake, and dramatic lighting emphasize the overwhelming power and scale.\nThe transformation from blue to white creates a visually spectacular, total-screen cinematic effect."
  ],
  [
    "hw-v025",
    "Coastal Turn & Brass Compass",
    1,
    "c:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261123_020451_59f441d8-ef6b-46a5-9f7d-70692e540624_thumbnail.webp",
    "d:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261123_020451_59f441d8-ef6b-46a5-9f7d-70692e540624.mp4",
    2.3333,
    30.0,
    "SCENE 2B — THE WRONG TURN\n\nCreate a 10–15 second original live-action transition scene.\n\nA fictional man in his late 50s to early 60s drives alone along a quiet coastal road during warm late-afternoon light. He is the same man from the parked car scene: fair skin, mostly gray thinning hair, calm serious face, light blue button-up shirt, navy jacket, reserved warmth, and understated humor.\n\nThe road curves beside the ocean. Coastal grass, cliffs, soft haze, and golden sunlight are visible through the windshield. The man drives calmly but looks slightly confused, glancing from the road to the dashboard.\n\nA calm car navigation voice says:\n“Recalculating.”\n\nThe man exhales, mildly amused.\n\nA small antique brass compass sits near the dashboard or passenger seat. Its needle slowly turns toward the ocean.\n\nThe man notices the compass, looks ahead toward the coast, and makes a quiet decision to pull over.\n\nCamera: brief exterior shot of the car moving along the coastal road, interior close-up of the man driving, close-up of the compass needle turning, then a final shot of the car approaching the coastal pullout.\n\nStyle: realistic live-action, warm golden coastal light, soft background blur, smooth camera movement, believable acting, gentle romantic-comedy tone.\n\nAudio: quiet car engine, tires on road, soft wind, distant ocean, gulls, gentle piano, light comedic musical accent.\n\nNo subtitles. No text on screen. No logos. No famous people. No distorted hands. No artificial montage."
  ],
  [
    "hw-v063",
    "Rooftop Leap Over Surreal City",
    0,
    "c:user_2vWZBg8VOZs8G5cX4jFf1me7uWi/hf_20261019_181650_69063d8d-8f2a-4241-9cb1-a10261d879f2_thumbnail.webp",
    "d:user_2vWZBg8VOZs8G5cX4jFf1me7uWi/hf_20261019_181650_69063d8d-8f2a-4241-9cb1-a10261d879f2.mp4",
    2.2963,
    30.0,
    "A young man in socks and a gray hoodie stands at the edge of an impossibly tall rooftop at night. Below him is a vast city built from cardboard moving boxes with handwritten labels, under a flat, glowing laptop-screen blue sky. Slow push-in from behind as he bends his knees and leaps, floating briefly with arms out and hoodie rippling. Then he tips backward and falls. The camera drops with him from above, looking down past his face as the boxes rush closer, his arms flailing and hoodie whipping. The image stutters with frame-drop glitches and smeared pixels. Surreal and dreamlike, with cold blue light, soft-focus edges, faint digital shimmer, motion blur, muted colors, and a cinematic 35mm look."
  ],
  [
    "hw-v092",
    "1860s Rural Ireland Sea Cliffs",
    1,
    "local:hw-v092",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__ireland.mp4",
    1.7778,
    8.0,
    "In rural Ireland, circa 1860s, two women, their long, modest dresses of homespun fabric whipping gently in the strong coastal wind, walk with determined strides across a windswept cliff top. The ground is carpeted with hardy wildflowers in muted hues. They move steadily towards the precipitous edge, where the vast, turbulent grey-green ocean roars and crashes against the sheer rock face far below, sending plumes of white spray into the air."
  ],
  [
    "hw-v030",
    "Wild Rabbit Kit Burrow POV to Sunlight",
    2,
    "c:user_3FTtjuEGHuholZaESk7tAmFxKed/hf_20260822_180658_616cf6f0-131c-48c4-975d-ff4c897ff159_thumbnail.webp",
    "d:user_3FTtjuEGHuholZaESk7tAmFxKed/hf_20260822_180658_616cf6f0-131c-48c4-975d-ff4c897ff159.mp4",
    1.7778,
    5.0,
    "Nature-documentary POV shot: a micro camera mounted on the head of a fluffy two-week-old wild rabbit kit as it hops through a dark underground burrow tunnel toward a warm glow of daylight, ears folding back with each hop, whiskers brushing past roots, dust motes drifting in the light beams. Camera: slight natural shake synced to its hops, shallow depth of field, lens flare as it nears the exit. Lighting: soft golden sunlight pouring in from the tunnel mouth ahead, deep earthy shadows behind. Style: photorealistic 35mm documentary footage, National Geographic color grade. Audio: muffled underground hush, tiny paws thudding softly on dirt, distant birdsong swelling as it approaches the exit."
  ],
  [
    "hw-v002",
    "Melting Wax Figure Holding Flame",
    0,
    "local:hw-v002",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__candle.mp4",
    1.7778,
    8.0,
    "A meticulously detailed scene opens, displaying a small, pale yellow, humanoid figure crafted from wax. This figure stands centered in a warm, ethereal landscape composed entirely of molten wax, which forms gently undulating hills and reflective pools. In its raised hand, a delicate, bright flame flickers with a vibrant glow, casting soft, warm light on the figure's smooth, slightly reflective surface. To the left, a larger, partially melted candle drips viscous wax onto a nearby mound, its own blue-tinged flame barely visible. The atmosphere is serene, illuminated by the golden light of the small figure's flame, highlighting the glossy textures and subtle translucence of the wax environment. (0-1 seconds) The camera initiates a smooth, tracking shot, maintaining an eye-level perspective with the small wax person. As the figure begins to gently walk forward, its small feet creating subtle ripples in the viscous, pale yellow wax terrain, the camera gracefully follows its movement. The figure takes slow, deliberate steps across the shimmering, honey-colored landscape, its arm steadily raised to protect the precious, unwavering flame. Each step is deliberate, conveying a sense of purpose. The soft glow of the flame remains the primary light source, illuminating the path ahead and emphasizing the intricate, dripping textures of the surrounding wax formations. (1-7 seconds) The wax person continues its quiet journey, steadily progressing across the glowing, soft landscape. The camera holds its smooth, tracking motion, subtly receding slightly to reveal a broader view of the wax world, emphasizing the figure's determined, solitary walk through its unique environment. The flame continues to burn brightly, a beacon in the warm, diffused light. (7-8 seconds)"
  ],
  [
    "hw-v026",
    "Coastal Car & Turning Brass Compass",
    1,
    "c:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261122_183539_83fc3b19-2169-4d55-b38f-29c83857a040_thumbnail.webp",
    "d:user_3HskdK2XKus9uqKofk4D8Cwrxit/hf_20261122_183539_83fc3b19-2169-4d55-b38f-29c83857a040.mp4",
    1.7778,
    30.0,
    "A kind man in his late 50s sits in a parked car near the ocean during warm afternoon light. He has salt-and-pepper hair, calm eyes, a light blue shirt, and a navy jacket.\n\nHe looks at a small antique brass compass on the passenger seat. The compass needle slowly turns toward the ocean. He smiles with quiet curiosity.\n\nRealistic movie style, warm natural light, soft background blur, calm acting, quiet car interior, distant ocean sound, gentle piano music.\n\nNo subtitles. No logos. No famous people. No text on screen."
  ],
  [
    "hw-v017",
    "Sunglasses Meteor Reflection Fly-Through",
    0,
    "c:user_37nx0HzFGrQZBev2kh8bmyau6hz/hf_20260208_042259_af628d67-3107-4590-a982-e60ccf9f2745_thumbnail.webp",
    "d:user_37nx0HzFGrQZBev2kh8bmyau6hz/hf_20260208_042259_af628d67-3107-4590-a982-e60ccf9f2745.mp4",
    2.3632,
    5.0,
    "Ultra-realistic live-action cinematic video shot starting on a close-up of a man, camera pushing forward toward his sunglasses, reflections in the lenses already showing fiery meteors racing through the sky and exploding mid-air, no static reflection. The camera continues a smooth, uninterrupted dolly straight into the glasses without changing angle or direction, no portal effect, no cut, the reflection seamlessly becomes reality. As the camera passes through the glass, the exact same forward trajectory and framing are preserved and we are now fully inside the sky, flying directly toward the incoming meteors. Hard, aggressive handheld motion begins immediately after the transition, dynamic shake with realistic inertia while maintaining a consistent forward vector. Flaming meteors roar past the camera, some narrowly missing the lens, others exploding with shockwaves and debris, all motion physically plausible with strong motion blur and scale. Cinematic lighting from burning meteor trails illuminates clouds and atmosphere, deep contrast, high dynamic range, volumetric smoke and fire. Natural lens behavior with subtle distortion, flares, rolling highlights, filmic color grading, ARRI Alexa look, grounded realism, no CGI feel, no stylization, one continuous shot, intense cinematic spectacle."
  ],
  [
    "hw-v093",
    "Vikings North Sea Launch Epic",
    1,
    "local:hw-v093",
    "a:$web/nf2/blog-final2/cinematic/cinematic/20250911_2156_Vikings%20Go%20To%20War%20%E2%80%94%20North%20Sea%20Launch%20%2810.0s%2C%20Winter%20cool%20daylight%20_%20early%20medieval%29__Clinker-built%20o_simple_compose_01k4y4g0gbe15r9b2j32bhdyme%20%282%29.mp4",
    1.7778,
    10.1,
    "Vikings Go To War — North Sea Launch (10.0s, Winter cool daylight / early medieval)..."
  ],
  [
    "hw-v014",
    "Big Sur Golden Cliffs Aerial",
    2,
    "local:hw-v014",
    "o:sora/videos/big-sur.mp4",
    1.7647,
    8.5,
    "Drone view of waves crashing against the rugged cliffs along Big Sur’s garay point beach. The crashing blue waters create white-tipped waves, while the golden light of the setting sun illuminates the rocky shore. A small island with a lighthouse sits in the distance, and green shrubbery covers the cliff’s edge. The steep drop from the road down to the beach is a dramatic feat, with the cliff’s edges jutting out over the sea. This is a view that captures the raw beauty of the coast and the rugged landscape of the Pacific Coast Highway."
  ],
  [
    "hw-v076",
    "Deep-Sea Armored Dive Suit MULE-9",
    0,
    "c:user_3Jr1UkwCXzETFEhDmC55ceEduCA/hf_20261122_021226_2b4fa6ec-5140-4627-bc18-bc74f63edd7c_thumbnail.webp",
    "d:user_3Jr1UkwCXzETFEhDmC55ceEduCA/hf_20261122_021226_2b4fa6ec-5140-4627-bc18-bc74f63edd7c.mp4",
    1.7778,
    30.0,
    "A salvage diver in a three-metre dive suit sprints across the seabed and climbs a rig leg while something colossal keeps pace with him in the dark, and he reaches the surface pod with one arm.\n\nTwo miles under the ocean, pitch black except where the floodlights reach. The seabed is a plain of grey silt that boils up into slow storms behind every impact, running from the sunken battleship to the steel leg of a salvage rig that climbs out of frame into the dark, cables and hoses strung along it, marine snow drifting through the beams. One thing moving throughout: the silt never settles, it hangs and curls in the water after everything that moves through it.\n\nROOK: a man in his forties, scarred, close-cropped beard, sealed inside a cockpit and seen only through a scratched viewport as a face lit red by alarms.\n\nMULE: a three-metre armored atmospheric dive suit, riveted gunmetal and brass, twin floodlights on the shoulders throwing two hard white beams, a claw arm on the right, a cutting torch arm on the left, a scratched round viewport, hydraulic lines braided along the spine, harpoon anchors racked on the back. On the chest plate, stencilled in worn white block letters: MULE-9.\n\nCAPTAIN VOSS: a calm, dry voice in the comms, close and compressed, never on screen.\n\n0.0-5.0s — WS, tracking alongside at suit height, MULE in the right third. First frame: MULE sprints across the seabed, boots punching craters, a storm of silt boiling up behind it and rolling over the frame. Outgoing: alongside it, the silt surface lifts and bulges and a mass the size of a freight train rises through it and glides level with the suit, matching its pace, its shape never resolving in the dark. Count of visible creatures in frame: zero.\n\nHard cut.\n\n5.0-10.0s — WS, low angle from the seabed up, MULE centre frame. First frame: a colossal appendage comes down across the suit's path and the deck plates of a sunken hatch buckle and peel under it, silt driven out in a ring. The suit skids low under the mass, torch arm flaring blue-white, and cuts through the edge of it. Outgoing: the suit slides free through the gap, silt pouring off its shoulders, the appendage dragging away behind it.\n\nHard cut.\n\n10.0-15.0s — MS to WS, low angle up the rig leg, camera rising with the suit. First frame: MULE reaches the rig leg and the harpoon anchors fire from its back, biting into the steel above. The winch takes up and the suit lifts off the seabed. Outgoing: below it, the seabed erupts upward in a dome of silt that rises after the suit, and the suit keeps climbing, boots kicking off the leg, beams swinging across rusted rungs.\n\nHard cut.\n\n15.0-20.0s — MCU, camera locked to the shoulder, viewport filling the upper third. First frame: the claw arm is seized and crushed flat, hydraulic fluid jetting in a bright spray, alarms hammering, the cockpit washing red. Outgoing: the suit braces, the torch arm swings back against its own shoulder joint, and the claw arm blows off at the shoulder in a burst of sparks and bubbles and tumbles down into the dark; the suit keeps climbing with one arm, red light strobing across the leg. Rook, roaring over the alarms.\n\nHard cut.\n\n20.0-25.0s — MS, wide angle at the ascent pod platform, gimbal. First frame: the one-armed suit hauls itself over the lip of the ascent pod and drops inside. The hatch swings and slams. Outgoing: the pod releases and launches up the guide cable, black water rushing past the viewport, bubbles streaming off the hull, the leg falling away below.\n\nHard cut.\n\n25.0-30.0s — MCU at the viewport, then pull back to the pod in the water column. First frame: through the scratched viewport, looking straight down, the abandoned floodlights of the wreck shrink into a cluster of dim points far below. Outgoing: something enormous circles those lights, slow and patient, and blots them out as it passes; the lights come back a beat after it has gone. Voss, quietly: \"Tell the surface what?\" Rook, flat: \"Tell them it's awake.\" Fade to black.\n\nCamera law: 35mm anamorphic, no shot parked — float, drift, cable sway and streaming bubbles carry every frame; camera height always above or below the suit's eyeline, never level; 24fps with 180-degree motion blur; frame stays off-centre with silt or rig steel cutting the negative space; one anti-default — the lens sits inside the marine snow so every image is half-veiled by drifting particles.\n\nGrade and audio: near-monochrome blue-black grade, light existing only where floodlights and torch flare reach; pushed contrast, crushed blacks with the highlights burning out in the beam; one red accent from the alarms, one blue-white accent from the torch; halation blooming through silt and suspended sediment. Dialogue only over crackling comms, in English, calm and dry, in rough American accents. Deep sub-bass score with sonar pings under it, felt more than heard. Diegetic bed: suit servos and winch motor, silt impacts, harpoon launches, hull pressure creaks, alarm tones, rushing water past the pod, sonar ping.\n\nCount of shots: six. Count of spoken lines: two. Count of creatures fully shown: zero. Count of suit arms attached at the end: one. Lettering stencilled on the chest plate reads exactly MULE-9. Dialogue is spoken exactly as written, once each, in the shot where it appears."
  ],
  [
    "hw-v006",
    "Lamplight Historical Cartographer",
    1,
    "local:hw-v006",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__historical-adventure.mp4",
    1.7778,
    8.0,
    "A medium shot, historical adventure setting: Warm lamplight illuminates a cartographer in a cluttered study, poring over an ancient, sprawling map spread across a large table. Cartographer: \"According to this old sea chart, the lost island isn't myth! We must prepare an expedition immediately!"
  ],
  [
    "hw-v157",
    "White-Shroud Figure Into Storm",
    0,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261101_144944_ee7bcff0-ffe9-4aa6-b8db-216d30077c75_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261101_144944_ee7bcff0-ffe9-4aa6-b8db-216d30077c75.mp4",
    1.7778,
    8.0,
    "Create a 7-second continuous cinematic video using the original image as the exact visual reference.\n\nMaintain the original extreme wide shot, fixed camera position, distance, composition, lighting, colors, and dark minimalist atmosphere.\n\nThe figure concealed entirely beneath the white sheet slowly walks forward against an extremely strong wind. The fabric struggles naturally against the wind, pulling backward, rippling and fluttering while preserving its original sculptural silhouette. No human body, face, arms, legs, or anatomical outlines should ever become visible. The figure must remain completely concealed, appearing only as the original white fabric shape.\n\nIn the dark background, the existing smoky clouds move continuously, stretching and curling into enormous, subtle wave-like formations driven by powerful wind and atmospheric pressure. Their movement feels organic, heavy, and haunting, without introducing new elements.\n\nThe reddish ground remains unchanged. The subject stays small and distant throughout.\n\nCamera: Completely locked, no zoom, no panning, no reframing.\n\nMotion: Continuous, realistic wind-driven movement, subtle forward progression, natural fabric physics.\n\nPreservation: No transformation, no additional objects, no changes to the original scene, no visible human form, no CGI appearance.\n\nAudio: No music, no sound, completely silent."
  ],
  [
    "hw-v155",
    "19th-Century Monochrome Stone Wall",
    1,
    "c:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260711_013718_e9bb7e26-6063-4a7f-b85f-dee761b8616f_thumbnail.webp",
    "d:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260711_013718_e9bb7e26-6063-4a7f-b85f-dee761b8616f.mp4",
    1.7918,
    10.0,
    "Use the uploaded image as the exact visual reference. Preserve the group of Irish men gathered by the low stone wall, the ruined potato field, the cottages, the muddy ground, the overcast sky, and the black-and-white historical setting. Make the shot feel more realistic, candid, and documentary-like, with no AI gloss and no posed group-portrait feeling.\nThe men should feel like real famine-era laborers and tenant farmers, all slightly different in age, build, posture, and expression. Their clothing should look genuinely worn, patched, frayed, and lived-in, with imperfect fit and natural wrinkles. Their faces should be less polished and less “designed” — more weathered, asymmetrical, tired, and ordinary. Skin should look rough and natural, not smoothed or hyper-detailed. Avoid overly handsome or dramatic faces.\nTheir body language should feel casual and unposed, as if they have paused during a hard day and are quietly talking, waiting, or listening. Some lean on the wall, some stand awkwardly, one sits with a cane, one looks down, one glances sideways, one shifts his weight. No one should feel like they are performing for camera.\nThe environment should also feel more real: damp mud, uneven stones, rough field textures, ruined cottages, soft haze in the distance, and imperfect natural light from a bleak overcast sky. Keep contrast restrained and photographic, not overly cinematic. The image should feel like an authentic 19th-century documentary photograph captured in a real place, with subtle grain, soft falloff, slight lens imperfection, faint dust and scratches, and silver-toned monochrome only. No sepia, no brown, no glossy finish.\nAudio if animating: natural wind only, soft cloth movement, shifting boots in mud, faint murmur or silence if needed, no music."
  ],
  [
    "hw-v070",
    "Black Manta Ray Above Freediver",
    2,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261128_015752_6ea607c1-1d75-4d39-9944-a296c167c907_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261128_015752_6ea607c1-1d75-4d39-9944-a296c167c907.mp4",
    1.7778,
    13.2,
    "Atmospheric deep blue ocean, sunlight shafts from the surface far above. The black manta ray, in silhouette, swims continuously forward in one slow, wide circle around the freediver, banking like a glider, one wingtip lower during the turn, long heavy wing strokes, never stopping or rotating in place, always staying above and at a distance from her. Short tail. The freediver floats in the same spot, gently sculling her arms and slowly kicking her fins, her head turning to follow the manta. As the manta completes the circle and glides overhead through the light, she slowly lifts one arm up toward it, fingers open, reaching but not touching. The manta passes above her hand and continues away into the blue. She stays still with her arm raised. Static camera far below, slight natural drift. Real water haze and drifting particles."
  ],
  [
    "hw-v004",
    "Great Pyramid Torchbearers Crane",
    0,
    "c:user_3DblnAOQbsu6zPwqIq4vEkTzZsg/hf_20261206_014411_d5f3c37b-eb2a-44f5-b45e-4572a4efc980_thumbnail.webp",
    "d:user_3DblnAOQbsu6zPwqIq4vEkTzZsg/hf_20261206_014411_d5f3c37b-eb2a-44f5-b45e-4572a4efc980.mp4",
    1.7778,
    15.0,
    "Grainy vintage 35mm film, 1990s arthouse thriller look, heavy film grain, soft halation, warm amber and deep blue tones, slight gate weave and dust specks. Night at the Great Pyramid of Giza under a starry black sky. Dozens of silent figures in long hooded black cloaks and ornate white and gold Venetian masks stand in rows up the giant stone steps of the pyramid, each one holding a burning torch, forming glowing lines of fire climbing the pyramid's face. At the very top of the pyramid, at its peak, stands a lone figure in a flowing red cloak and mask, lit from below by the torches, motionless and commanding. Slow, hypnotic camera crane up the steps past the masked torchbearers toward the red-cloaked figure at the summit, who slowly raises their arms. The torchbearers turn their masked faces toward the camera in unison. Flames flicker in the desert wind, smoke drifts across the frame. Eerie, dreamlike, ritualistic atmosphere. Ambient sound: crackling torches, desert wind, a low droning ceremonial chant."
  ],
  [
    "hw-v080",
    "North Sea Storm Wooden Boat",
    1,
    "c:user_39oo7d83uPS9U6hgXfGoNY26s2p/hf_20261127_175015_ba9891d7-32dd-4fa1-947e-c6619a116c6b_thumbnail.webp",
    "d:user_39oo7d83uPS9U6hgXfGoNY26s2p/hf_20261127_175015_ba9891d7-32dd-4fa1-947e-c6619a116c6b.mp4",
    2.3319,
    8.1,
    "NO MUSIC. No score.\n\nFORMAT\nEight seconds, exactly three shots, hard cuts at 3.0 s and 5.5 s and no other cut. Real live-action footage of a small wooden fishing boat caught in a storm on the open North Sea at dusk. Nobody is visible on deck in the whole video.\n\nSHOT 1, 0.0–3.0 s. An extreme wide shot from far away across the water, a long lens, the camera rising and falling slightly with the swell: the small red-hulled fishing boat, eight metres long with one white wheelhouse, climbs the face of a huge dark grey wave about ten metres high, its bow pointing at the sky; at 2.0 s a fork of lightning strikes the sea far behind it and lights the whole scene for an instant.\nCUT at 3.0 s.\nSHOT 2, 3.0–5.5 s. A medium shot on the deck, the camera fixed to the rail at the stern looking forward toward the wheelhouse: the deck tilts steeply; at 3.6 s a wall of green-grey water breaks over the bow and floods the deck knee-deep, washing a coil of yellow rope and a plastic crate toward the camera; a storm lantern on the wheelhouse wall swings hard on its hook.\nCUT at 5.5 s.\nSHOT 3, 5.5–8.0 s. An underwater shot looking up from two metres below the surface: the dark hull of the boat passes overhead from left to right, its propeller turning in a cloud of white bubbles, the wave surface above it heaving silver-grey with the last of the dusk light.\n\nLIGHT\nLow stormy dusk: a narrow band of cold pale light on the horizon, everything else slate grey and deep blue-black; the warm yellow window of the wheelhouse the only warm colour; lightning only once. Real filmic contrast, true blacks, fine film grain.\n\nAUDIO\nNo music. Howling wind, the roar of breaking waves, the wooden hull creaking and groaning, a single crack of thunder after the lightning, the deep muffled rumble of the propeller underwater in shot 3. No voices.\n\nLOCK\nOne boat only, the same red hull and white wheelhouse in every shot; real water weight and real-time speed; the boat keeps its size.\n\nNEGATIVE\nmusic, people, a second boat, a ship, a lighthouse, text, CGI look, video game look, slow motion, cartoon, sunny sky."
  ],
  [
    "hw-v075",
    "Apocalyptic Supercell Over Metropolis",
    0,
    "c:user_38vEk772GOcSRa1hyRO0GjrhJgp/hf_20260213_053838_938e6337-054d-4f9a-a222-cacbf3405853_thumbnail.webp",
    "d:user_38vEk772GOcSRa1hyRO0GjrhJgp/hf_20260213_053838_938e6337-054d-4f9a-a222-cacbf3405853.mp4",
    1.7778,
    6.0,
    "dark apocalyptic storm clouds forming above destroyed city skyline, lightning flashing inside clouds, heavy rain, cinematic high contrast lighting, ultra realistic atmosphere"
  ],
  [
    "hw-v028",
    "Dawn Birch Forest Raven & Viking",
    1,
    "c:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260823_105251_d13f149d-cab3-40ff-b6bf-11c39d85a396_thumbnail.webp",
    "d:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260823_105251_d13f149d-cab3-40ff-b6bf-11c39d85a396.mp4",
    1.7778,
    5.0,
    "Low angle cinematic shot, young Viking warrior with short blonde hair and weathered pale face walks slowly through a dense Scandinavian birch forest at dawn, golden amber light piercing through tall white trees, thick low fog over snowy ground, black raven perched on a snowy branch in foreground bokeh, grey tattered cloak flowing, no armor, realistic anime film style, dramatic atmosphere, 24fps, cinematic color grading"
  ],
  [
    "hw-v114",
    "Dark Fantasy Thunder Sword Arrival",
    0,
    "c:user_3FVGRB7zHcjY6gOMnzEe7LxPG1B/hf_20261130_182701_43bfc228-c942-4356-af60-5499837d8dd0_thumbnail.webp",
    "d:user_3FVGRB7zHcjY6gOMnzEe7LxPG1B/hf_20261130_182701_43bfc228-c942-4356-af60-5499837d8dd0.mp4",
    1.7778,
    30.0,
    "**30-Second Epic Entry Prompt (Dark Fantasy)**\n\nCreate a 30-second ultra-realistic cinematic dark fantasy video. Heavy dark clouds, stormy atmosphere, long open field battlefield, dramatic lighting, high detail, no text, no logos.\n\n**Sequence:**\n\n0–6s: Wide shot of a long battlefield under dark storm clouds. Goats, pigs, and other animals are fighting alongside alien-looking humanoid creatures. A small team of fighters is being pushed back. Camera slowly moves across the chaos.\n\n6–10s: Close-up of a young girl in the middle of the losing side. She looks up at the dark sky with tears in her eyes, face full of fear and fading hope. Lightning flashes in the clouds above.\n\n10–16s: The camera reveals a large ancient sword stuck in a rock in the distance. Heavy metal locks are clamped on both sides of the blade. A man in a dark hoodie wearing a Prince of Persia-style outfit walks into frame. He stops, raises one hand, and bright thunder begins crackling in his palm.\n\n16–22s: The sword starts shaking violently. The ground trembles. Lightning strikes around the rock. The locks break and shatter. The sword flies through the air, crackling with thunder, and lands in the man’s open hand.\n\n22–30s: He grips the sword, lightning exploding around his body. He sprints forward and leaps high into the air with a bright lightning trail. Mid-air, he slashes downward in a powerful arc. The lightning slash cuts through the undead and alien creatures below. Final wide shot shows him landing in the center of the battlefield as the enemies fall around him and the storm rages.\n\n**Style:**\nDark, cloudy, cinematic atmosphere, realistic animals mixed with alien creatures, strong thunder and lightning effects, epic buildup, dramatic camera movement, high detail, original scene.\n\n**Audio:**\nHeavy wind, distant battle sounds, low thunder, sword shaking, lock breaking, intense lightning crackle, and a powerful slash impact.\n\n---\n\nThis version has a clear buildup (girl’s hope → sword unlocking → lightning entrance and slash)."
  ],
  [
    "hw-v145",
    "Train Station Spies Exchange",
    1,
    "local:hw-v145",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__spies.mp4",
    1.7778,
    8.0,
    "A close up of spies exchanging information in a crowded train station with uniformed guards patrolling nearby \"The microfilm is in your ticket\" he murmured pretending to check his watch \"They're watching the north exit\" she warned casually adjusting her scarf \"Use the service tunnel\" Commuters rush past oblivious to the covert exchange happening amid announcements of arrivals and departures"
  ],
  [
    "hw-v148",
    "35mm B&W Eclipse Knight",
    0,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261118_205904_ac0f85f7-0b15-41e9-bdb2-b365c5292086_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261118_205904_ac0f85f7-0b15-41e9-bdb2-b365c5292086.mp4",
    1.7778,
    13.0,
    "The knight suddenly whips around and swings his sword through empty air. One boot slips in the mud. He catches himself and jerks his helmet toward the opposite side. The camera rushes in as he turns, whips low around his shoulder, then snap-zooms back out to a tilted full-body view as he stumbles. His black cloak lashes past the lens, briefly warping the edges of the frame. Keep the sword rigid and the solid steel faceplate fully closed and opaque. Grainy black-and-white 35mm. Silent."
  ],
  [
    "hw-v083",
    "Static Neon Rain Puddle Ripples",
    1,
    "c:user_3AFZw7n7t0mIYxbfBW6pLtcIHgU/hf_20260821_192251_17d7e7bf-3763-4ee8-afd8-9ea339c0ada4_thumbnail.webp",
    "d:user_3AFZw7n7t0mIYxbfBW6pLtcIHgU/hf_20260821_192251_17d7e7bf-3763-4ee8-afd8-9ea339c0ada4.mp4",
    1.7722,
    5.0,
    "Rain falls continuously into the puddle, neon reflections rippling and breaking on the water surface, occasional larger drops disturbing the reflection. Camera holds completely still, no movement. Ambient rain and distant muffled city sound."
  ],
  [
    "hw-v020",
    "Solar Flare Electromagnetic Wave Ribbon",
    0,
    "c:user_3428eVRvd8VStJmhXmHmLFP3pSo/hf_20260516_112216_26166798-c991-4823-b0c0-18d2de028da8_thumbnail.webp",
    "d:user_3428eVRvd8VStJmhXmHmLFP3pSo/hf_20260516_112216_26166798-c991-4823-b0c0-18d2de028da8.mp4",
    1.7778,
    10.0,
    "macro shot of a explosion on sun surface ejecting massive eletromagnetic waves, camera back dinamifollowing through the waves until reach the earth then open to wide view. the waves keep moving. IMAX documentary, anamorphic light and haze, flares and motion blur"
  ],
  [
    "hw-v005",
    "1920s Jazz Club Charleston",
    1,
    "local:hw-v005",
    "b:obj/eden-cn/lapzild-tss/ljhwZthlaukjlkulzlp/user-upload/4uec3mljdroek.mp4",
    1.7778,
    15.0,
    "1920s jazz club-style Charleston dance. A female dancer in a gold fringe dress and a male dancer in a striped suit perform a high-intensity routine. Moves include hyper-fast syncopated footwork, aerial catches, and exaggerated arm swings. The camera uses dynamic tracking, interspersed with close-ups of footwork. Emphasis is on physical details: the fringe swinging wildly with every kick, the sheen of sweat on their skin, and the smoky, vintage film grain cinematic texture. A background jazz band and cheering audience amplify the frenzied party atmosphere."
  ],
  [
    "hw-v102",
    "Alien Ice Moon & Giant Eye Below",
    0,
    "c:user_3KMl9iTZaq52PoeVDK0i7VMkRag/hf_20261121_085932_df51ced5-7183-45ee-bf21-4892542a4a6c_thumbnail.webp",
    "d:user_3KMl9iTZaq52PoeVDK0i7VMkRag/hf_20261121_085932_df51ced5-7183-45ee-bf21-4892542a4a6c.mp4",
    1.7778,
    5.2,
    "SCENE CONTEXT\nA lone astronaut drills a sample on a frozen alien moon under a giant ringed planet. The ice under her boots turns transparent, and a gigantic eye opens far below.\n\nFORMAT\nControlled multi-shot sequence, three shots, 15 seconds total, HARD CUTS only, real-time motion.\n\nSHOT 1, 0:00 to 0:05\n107° diagonal field of view, wide. A vast flat plain of white and pale blue ice stretches to the horizon. A huge ringed planet fills a third of the black sky. A single astronaut in a bulky white and orange suit kneels in the centre, operating a small drill rig, a trail of boot prints behind her.\n\nSHOT 2, 0:05 to 0:10\n29° diagonal field of view, close on the astronaut's helmet visor from the side. Her face is visible behind the visor, lit by her suit lights, breath fogging the glass. She stops drilling and looks down. In her visor reflection, the ice below her begins to glow faintly from beneath.\n\nSHOT 3, 0:10 to 0:15\nTop-down overhead camera 30 meters above her, 84° diagonal field of view, slowly rising. The ice under her becomes clear as glass, revealing deep dark water below. Far beneath the tiny astronaut, an enormous amber eye, hundreds of meters wide, slowly opens and its pupil narrows, focusing on her.\n\nPHYSICS\nLow gravity: ice dust from the drill floats slowly and drifts down. Hairline cracks spread through the ice with a sharp sound. The eye moves with immense slow mass.\n\nLIGHTING\nCold low-key light from the ringed planet, pale blue on the ice, warm orange suit lights, the amber glow from below lighting the astronaut from underneath. Deep blacks in space. Photoreal, hard science fiction realism, fine grain.\n\nAUDIO\nMuffled breathing inside the helmet, the drill whine, deep ice creaking and cracking, then a low distant whale-like groan from below. No music, no dialogue, no subtitles."
  ],
  [
    "hw-v084",
    "Night Rain Window Bokeh Seamless Loop",
    1,
    "c:user_3J2vz41DeNvM2bIeAEmnWV6Zxgb/hf_20260916_184554_52037cdc-58f9-4300-8d7c-46d9ac3d79a1_thumbnail.webp",
    "d:user_3J2vz41DeNvM2bIeAEmnWV6Zxgb/hf_20260916_184554_52037cdc-58f9-4300-8d7c-46d9ac3d79a1.mp4",
    1.7778,
    10.0,
    "rainfall on a window nigjtime distant lights i need the video to be able to loop for 8 hours so have the same beginning and end"
  ],
  [
    "hw-v109",
    "Survey Craft Under Shattered Orbital Ring",
    0,
    "c:user_3Lk3HG8MPWwvQ2I5utwtw4dYjEi/hf_20261116_090059_38ed0678-34fc-4890-aa0c-1595d40f71e5_thumbnail.webp",
    "d:user_3Lk3HG8MPWwvQ2I5utwtw4dYjEi/hf_20261116_090059_38ed0678-34fc-4890-aa0c-1595d40f71e5.mp4",
    2.3333,
    15.0,
    "A single survey craft skims the black water of a drowned alien city as the shadow of a shattered orbital ring falls across the sea.\n\nPLATE: An ocean world at dusk just after a storm, the sea flat and black as engine oil, broken into channels between reefs. Out of the water rise hundreds of tilted megastructure pillars, each fifty metres wide and sheared off at a different height, their glass-steel faces scabbed with rust and barnacle, interior beams exposed like splintered bone. In the sky a broken orbital ring arcs horizon to horizon — a band of grey metal slabs, fractured, drifting a few metres out of alignment, rotating slowly. Low overcast, with one slit of pale gold light along the western horizon. Salt spray drifts east in visible sheets. The eye lands on one sheared pillar face where the water laps at a rusted emergency marker lamp, still blinking a faint orange every two seconds.\n\nCRAFT: A wedge-shaped survey hauler, forty metres long, matte charcoal hull, three dented thruster nacelles, atmospheric skirts of worn white ceramic with the paint burned off the leading edges, one amber running light on the port fin. It flies low and heavy, nose down, ploughing a permanent V of white water behind it, and the hull shudders every time it passes through a pillar's pressure wave.\n\nSHOT 1 — 0:00–0:03.5 — EWS, low angle from 3 m above the swell, drone, craft at the left third and 4% of frame. First frame: the broken ring fills the upper two thirds of a black, still sea, its slabs hanging with visible gaps between them; two pillars stand in foreground silhouette, out of focus in the near 10 m. The craft enters from the right edge as a bright dot with a thin spray wake, crosses the ring's dark band, and at frame's end passes behind a foreground pillar — the camera's exposure lifts half a stop as the ring's shadow starts to swallow the water from left to right.\n\nSHOT 2 — 0:03.5–0:07.5 — WS, water level 1.2 m, gimbal glide tracking 40 m abeam. First frame: a wall of spray and the craft's starboard flank hammering past, wake peeling off in hard sheets. It banks between two pillar bases, thruster wash punching a circular hole in the water that collapses back in, and the ring's shadow sweeps over the whole channel like a curtain, dulling the highlights on the hull as it goes.\n\nHard cut.\n\nSHOT 3 — 0:07.5–0:11 — MS, low angle looking up from a buoy mount bolted to a reef, slight dutch. First frame: dark water in the bottom fifth. The craft screams through the gap directly overhead, filling 120% of frame, nacelle undersides and heat-scorched ceramic crossing the sky, amber light raking the spray so every droplet goes gold, then it clears the frame top and the water it dragged up is still falling back in fat ropes.\n\nHard cut.\n\nSHOT 4 — 0:11–0:15 — EWS, high angle from 200 m, craft at 3% of frame in the lower right. First frame: the craft bursts out from between the pillars on a column of spray and climbs toward the underside of the broken ring, which now fills the entire top of frame as a ceiling of drifting slabs with a cold void between seams. The craft's amber light shrinks to a single point against it and settles at the end of its climb — one bright specular speck under a grey sky, and the spray column falls back to the sea behind it.\n\nCAMERA LAW: 32mm anamorphic, deep focus, 180° shutter with real motion blur on the fast passes; one continuous screen direction, west to east, no crossing; camera never centre-framed, subject held off-centre unless the composition is a pillar gap. Anti-default: the last shot is a ceiling shot, not a hero shot — the megastructure is the hero.\n\nGRADE: storm-desat — slate grey, oil black, cold steel, with one pale gold rift of sky and one amber practical. Contrast pushed high, blacks crushed. Halation blooms on the amber running light and the blinking marker lamp through the spray; wet metal reflects every practical.\n\nAUDIO: diegetic ambient only, no music, no score, no bgm. Deep subharmonic structural hum of the ring at around 30 Hz under everything; wind shearing across open water; spray hissing on the craft's belly; three-phase thruster whine doppler-shifting on each pass; long groaning metal from the ring's slabs; water sluicing off pillar faces.\n\nCount of visible craft: one. Count of shots: four. Count of on-screen words: zero. No subtitles, no captions, no text of any kind."
  ],
  [
    "hw-v118",
    "Midnight Snow Blue-Hour Embrace",
    1,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261129_025004_52570578-896c-4aea-acde-3551ec6015e6_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261129_025004_52570578-896c-4aea-acde-3551ec6015e6.mp4",
    1.7778,
    12.2,
    "A haunting, photorealistic cinematic sequence set in an isolated snow-covered landscape at midnight blue hour. The seated figure remains almost completely motionless, breathing subtly, surrounded by dense drifting cobalt-blue fog. The camera begins with a slow lateral tracking movement at ground level before gradually curving around the figure in a fluid cinematic orbit. Behind them, fine airborne snow particles naturally gather into a delicate, barely visible human silhouette. The apparition slowly leans forward and wraps its arms around the seated figure from behind in a deeply intimate, melancholic embrace. The figure gently closes their eyes. A sudden gust of wind dissolves the apparition into thousands of delicate snow particles that drift across the lens. The camera slowly pulls backward, leaving the figure completely alone in the immense blue landscape. Physically realistic atmospheric scattering, natural fabric movement, volumetric fog, deep shadows, subtle 35mm film grain, realistic particle physics, restrained emotional performance, cinematic exposure, no artificial glow, no CGI appearance, no music. One uninterrupted cinematic shot."
  ],
  [
    "hw-v053",
    "Dark Fantasy Ritual & White Serpents",
    0,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261010_122916_7e75769a-addb-49b4-bbcd-65fb4fd24906_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261010_122916_7e75769a-addb-49b4-bbcd-65fb4fd24906.mp4",
    1.7778,
    7.0,
    "The woman begins dancing immediately, performing a continuous, mesmerizing ritual dance. Her entire body moves visibly and rhythmically, her torso twisting gracefully from left to right, her hips swaying in wide, fluid motions, her shoulders rolling, and her arms slowly rising and extending outward before sweeping through the air. She shifts her weight from one foot to the other, taking small, deliberate dancing steps. Her head tilts and turns with the rhythm while her eyes remain intensely focused on the camera, creating a hypnotic, mysterious presence. Her enormous white serpents slither and undulate independently, following the rhythm of her movements. Her crystal headdress swings, hanging jewels shimmer, and her metallic gown flows dramatically across the floor.\nContinuous visible full-body dancing from beginning to end. Dark fantasy, enchanting, supernatural, fluid human choreography, realistic body mechanics.\nCamera: Completely stationary, wide-angle, full-body framing. Maintain the original distance throughout. No zoom, no camera movement, no cuts, no frozen poses, no static torso, no unnatural limb movements.\nImportant for Seedance: Use continuous dancing, visible torso rotation, shifting footsteps, and sweeping arm movements rather than just gentle swaying. This gives the model specific physical actions to animate."
  ],
  [
    "hw-v146",
    "NYC Street 35mm Portrait",
    1,
    "local:hw-v146",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__nyc.mp4",
    1.7778,
    8.0,
    "A medium shot opens on a seasoned, grey-bearded man in sunglasses and a paisley shirt, his gaze fixed off-camera with a contemplative expression. His gold chain glints subtly. Beside him, a younger man in a tank top, also looking forward, suggests a shared moment of observation or reflection. The camera slowly pushes in, subtly emphasizing their quiet focus. In the background, a vibrant mural splashes across a wall, hinting at an urban setting. Faint city murmurs and distant chatter drift in, accompanied by a mellow, soulful hip-hop beat that adds a contemplative yet grounded atmosphere. \"The city always got a story,\" the older man murmurs, a slight nod of his head. \"Just gotta listen."
  ],
  [
    "hw-v009",
    "Colossal Liquid Pigment Vortex",
    0,
    "c:user_3EqNkTF0eItgLcYFRQzfJM3GAot/hf_20261016_090401_0b256e8c-b296-4e0e-a3c6-9b8f20908596_thumbnail.webp",
    "d:user_3EqNkTF0eItgLcYFRQzfJM3GAot/hf_20261016_090401_0b256e8c-b296-4e0e-a3c6-9b8f20908596.mp4",
    1.7918,
    8.0,
    "One continuous shot, no cuts. The colossal waves of liquid pigment, indigo, vermilion, emerald, saffron and magenta, surge and crash into each other in majestic slow motion, folding over like heavy silk and billowing like smoke, constantly moving and twisting. The camera pushes steadily forward past the tiny figure on the rock and flies straight toward the blinding white core where all the colors collide, the colors rushing past on both sides, until the pure white light fills the entire frame. Overwhelming scale, powerful, awe-inspiring, cinematic. No particles, no bubbles, no flicker, no text."
  ],
  [
    "hw-v067",
    "Moonlit Forest Owl Flight",
    1,
    "local:hw-v067",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__owl.mp4",
    1.7778,
    22.7,
    "A follow shot of a wise old owl high in the air, peeking through the clouds in a moonlit sky above a forest. The wise old owl carefully circles a clearing looking around to the forest floor. After a few moments, it dives down to a moonlit path and sits next to a badger. Audio: wings flapping, birdsong, loud and pleasant wind rustling and the sound of intermittent pleasant sounds buzzing, twigs snapping underfoot, croaking. A light orchestral score with woodwinds throughout with a cheerful, optimistic rhythm, full of innocent curiosity. A wise old owl and a nervous badger sit on a moonlit forest path. \"They left behind a...a 'ball' today. It bounced higher than I can jump.” the badger stammered, trying to comprehend it. “What manner of magic is that?\" the owl hooted thoughtfully. Audio: Owl hooting, badger's nervous chitters, rustling leaves, crickets. A wise old owl flies away out of the frame and a nervous young badger runs in a different direction out of the frame. In the background, you can see a squirrel hurrying past making noise of rustling dried autumn leaves as it goes. Audio: birdsong, loud and leaves rustling, and the sound of intermittent pleasant sounds buzzing, twigs snapping underfoot, and the sounds of squirrels scurrying through the dried autumn leaves. The sound of an owl hooting in the distance, badger's nervous chitters, rustling leaves, crickets, sounds that are full of innocent curiosity."
  ],
  [
    "hw-v019",
    "Megacity Copper Rain Cargo Hauler",
    0,
    "c:user_3MhTKNUshkgGkGh7DOA0sZjqHDR/hf_20261202_004256_1751062c-abbe-427e-86f0-9e112f8421f7_thumbnail.webp",
    "d:user_3MhTKNUshkgGkGh7DOA0sZjqHDR/hf_20261202_004256_1751062c-abbe-427e-86f0-9e112f8421f7.mp4",
    2.3333,
    15.0,
    "A colossal cargo hauler the length of a city block glides through copper rain between arcology towers, and a lone rooftop courier watches its wake tear the neon air apart.\n\nThe place is a rain-slick service rooftop hundreds of storeys up in a stacked megacity: cracked concrete, studded steel, satellite dishes, tangled cable runs, one dead billboard with three black panels. Arcology walls rise past the top of frame on both sides; beyond them a canyon of traffic lanes burns pink and cyan, and holographic ad koi twenty storeys tall drift between towers. Rain falls straight, then bends. The one texture the eye lands on is a long puddle in the roof's crack line, holding the whole burning city upside down.\n\nThe courier is one figure at the roof edge: hooded black rain shell, hood up, sealed satchel strapped high on the back, silhouette cut hard against the glow. He does not move until the hauler is overhead, then only his head turns to follow it.\n\n0.0–5.0s — WS, low angle, locked-off, courier small at the left third on the roof edge. Thin strings of rain stream past the lens twenty centimetres from the glass. A kilometre out between two towers, the hauler's running lights break out of a fog bank and grow: five lights, then hull, then the mass of it. Its pressure wave reaches the roof before the hull does — the puddle shivers into concentric rings, then tilts, water sliding sideways off the concrete. The courier's hood edge lifts.\n\nHard cut.\n\n5.0–10.5s — low angle looking up, gimbal arc lateral from behind the courier's shoulder, 1.2 m/s, so the hull crosses the frame above. The hauler passes directly overhead, filling everything: rust-streaked plating, sweating coolant lines, turbine nacelles burning white-hot rings. Downwash flattens the puddle into a white sheet, then lifts it — water and loose cable whip off the roof and hang in the air. The dead billboard's panels rattle in their frames. Behind them the ad koi holograms warp, tear and flicker out as the hull's shadow crosses them. The satchel strap snaps taut across the courier's chest; the camera shakes once with the pressure wave, then settles.\n\nHard cut.\n\n10.5–15.0s — crane down and pull back past the courier, 24mm, falling away from the roof along the arcology face. The hauler shrinks into a bright streak threading the canyon, its wake still bending the rain behind it, hull lights strobing off a thousand wet windows. The crane keeps falling until the whole stacked city is laid out in burning grid, traffic lanes stacked layer on layer, and the courier is a tiny black silhouette still at the roof edge, five percent of frame.\n\n24mm anamorphic look, gimbal and crane work, 24 fps, 180-degree shutter, motion blur on the rain only. Anti-default: the low-angle shots never level — the horizon stays canted through the whole hail of the hauler's passage, and only settles in the final fall.\n\nNeon-noir: magenta, sodium, wet cyan; contrast pushed high with blacks crushed; key light is the hauler's underbelly flood, second key the ad towers; halation blooming through the rain where light burns; wet surfaces reflecting every practical. Audio diegetic only — heavy rain on steel plate, turbine roar landing in sub-bass, cable slap, water slapping off concrete, a distant maglev horn under everything, hologram electrical buzz as the panels die. No music, no score, no bgm.\n\nCount of human figures: one. Count of cuts: two. Count of visible weapons: zero."
  ],
  [
    "hw-v116",
    "Nordic Snow Plains & Swirling Ravens",
    1,
    "c:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260823_105555_251b9b69-2a5b-476f-a257-d0f9f7d47070_thumbnail.webp",
    "d:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260823_105555_251b9b69-2a5b-476f-a257-d0f9f7d47070.mp4",
    1.7778,
    5.0,
    "Aerial pull-back drone shot rising high above, lone young Viking warrior with short blonde hair walking alone across vast snowy Scandinavian plains, frozen sea glimmering on the horizon, dramatic purple orange and gold dawn sky with scattered clouds, large flock of black ravens rising and swirling from dark birch forest behind him, figure grows smaller and smaller as camera rises and retreats, epic cinematic scale, realistic anime film style, breathtaking Nordic landscape, 24fps, fade to black at end"
  ],
  [
    "hw-v001",
    "Giza Pyramids Masked Torch Ritual",
    0,
    "c:user_3DblnAOQbsu6zPwqIq4vEkTzZsg/hf_20261206_012826_8e209bc1-eeb4-43a4-9503-522fc8988730_thumbnail.webp",
    "d:user_3DblnAOQbsu6zPwqIq4vEkTzZsg/hf_20261206_012826_8e209bc1-eeb4-43a4-9503-522fc8988730.mp4",
    1.7778,
    15.0,
    "Grainy vintage 35mm film, 1990s arthouse thriller look, heavy film grain, soft halation, warm amber and deep blue tones, slight gate weave and dust specks. Night at the Pyramids of Giza. A secret masked ritual in the desert sand: a wide circle of tall flaming torches surrounds a silent gathering of figures in long hooded black cloaks and ornate white and gold Venetian masks. A lone red-cloaked figure stands at the center of the circle, slowly turning. The Great Pyramid looms behind them, lit only by flickering firelight against a starry black sky. Slow, hypnotic Steadicam push-in through the crowd of masked figures, who turn their heads in unison toward the camera. Torch flames sway in the night wind, smoke drifts across the frame. Eerie, dreamlike, voyeuristic atmosphere. Ambient sound: crackling torches, desert wind, a low droning ceremonial chant."
  ],
  [
    "hw-v086",
    "Tokyo Suburban Train Window Reflections",
    1,
    "local:hw-v086",
    "o:sora/videos/train-window.mp4",
    1.7778,
    8.5,
    "Reflections in the window of a train traveling through the Tokyo suburbs."
  ],
  [
    "hw-v060",
    "Deep-Ocean Diver & Abyssal Eye",
    0,
    "c:user_3KZVTH4KI5Ab98m7PrrAgroJnpC/hf_20261204_090835_b534bffc-8ef6-4b65-935b-fb7700a170e0_thumbnail.webp",
    "d:user_3KZVTH4KI5Ab98m7PrrAgroJnpC/hf_20261204_090835_b534bffc-8ef6-4b65-935b-fb7700a170e0.mp4",
    0.5625,
    8.1,
    "Ultra-photorealistic cinematic deep-ocean footage, vertical, filmed handheld by another diver with a very subtle natural camera shake and drift. Keep the exact scene, framing and look of the starting image. Overall pacing is slow, heavy and deliberate, no sudden movements. At the top of the frame, faint sunlight from the distant surface gently shimmers and ripples, like light filtered through waves overhead. Fine particles and marine snow at the bottom of the frame slowly rise and drift. The lone scuba diver hovers in place, slowly finning to hold position, streams of fine, realistic bubbles rising from the regulator. He slowly sweeps his torch beam from left to right across the colossal creature, his head following the light as he examines it. The massive abyssal creature glides past very slowly, barely moving relative to its immense size, its fins and body undulating gently. Its bioluminescent photophores flicker in quick contrast to the slow scene, rapidly pulsing on and off, brightening and dimming several times. Its huge glowing eye swivels independently like a chameleon's, slowly rolling downward to look at the diver. In the key moment, the torch beam lands directly on the eye just as the eye locks onto the diver, and the pupil visibly contracts in reaction to the light. Photorealistic textures, realistic water physics and light scattering, film grain, moody cinematic colour grade. Audio: muffled deep-water ambience, diver's slow breathing and bubbles, a low ominous rumble from the creature."
  ],
  [
    "hw-v149",
    "B&W Festival Lantern Portrait",
    1,
    "local:hw-v149",
    "a:$web/nf2/blog-final2/audio/20250924_2217_New%20Video_simple_compose_01k5zmvgtneqvspy56ark3tt7v%20%281%29.mp4",
    1.7778,
    10.1,
    "Title — Lanterns Above, Distance Between (10.0s, Live Action Black & White / Festival Night)..."
  ],
  [
    "hw-v099",
    "Derelict Ark Splitting Over Gas Giant",
    0,
    "c:user_2zMTQiBXOc8krkdPXmlcIBlgdfX/hf_20261127_135552_98932f4e-46c9-45c7-a64f-928a4d8666a8_thumbnail.webp",
    "d:user_2zMTQiBXOc8krkdPXmlcIBlgdfX/hf_20261127_135552_98932f4e-46c9-45c7-a64f-928a4d8666a8.mp4",
    2.3333,
    15.0,
    "A derelict ark splits open over a gas giant and floods the dark with light.\n\nHigh orbit above a banded gas giant, its storm belts ochre and slate, sliding underneath a frozen debris field of ice-crusted dust. The ark is a colossal dark composite hull, kilometres long, antenna masts, radiator fins crusted white with frost, pitted by centuries of micrometeorites, its old windows dead black. One texture the eye lands on: hoarfrost feathering across the fins as it cracks and flakes away. In the background a slow storm vortex turns, and far off a salvage tug's nav light blinks once.\n\nA lone suited engineer in a patched white pressure suit with oxidized brass fittings, magnetic boots, a radio pack, small enough in the frame to read as a speck against plating. She stands at the lip of the outer hull, and as the gas under her vents she braces on her heels and leans into it rather than stepping back.\n\n0.0–5.0s · EWS, drone-dive descent, engineer at 5% of frame. The ark fills two thirds of the frame, the gas giant's terminator burning a thin line behind it. The drone falls past frozen dust that hangs in the vacuum, drifting and tumbling with rotation. The hull's seams begin to glow dull orange, one by one, out of frame first, then in.\n\n5.0–10.0s · MS, handheld braced on plating, aperture frame through a gap between radiator fins. Ancient petals of hull ceramic crank outward along their hinges, frost shearing off in brittle sheets that spin away and catch the light. Pressurized gas blasts out of the opened gap and flattens against her suit, whipping the antenna wire on her pack. The fins cut the frame into vertical slices of dark and glare.\nHard cut.\n10.0–15.0s · WS, crane rising, silhouetted engineer edge-pushed right third. Membranes unfold out of the hull in the widening gap, kilometre-scale sails of translucent film, and amber light bleeds through them as they snap taut and ripple, each ripple running from the hull outward. The engineer is a black shape against that glare. The released dust lifts in a wide ring and slowly settles where physics puts it.\n\nCamera law: 24mm anamorphic wide, drone-dive then crane-rise, 180-degree motion blur on the falling dust and the peeling frost; never centred, the vertical mass of the ark always pushed off-axis.\n\nGrade and audio: cool daylight, palette slate-blue, bone white, burnt amber, contrast pushed high with blacks crushed, key light from the hull's opening core bleeding through the sails, halation blooming around that core, thick dust catching every beam. Diegetic only, no music, no score, no bgm: a deep vacuum hum, hull metal groaning under load, a sharp hiss of venting gas, ice crystals pinging off plating, membrane film snapping rigid, and one radio click.\n\nCount of visible figures: one. Count of shots: three. Count of visible weapons: zero."
  ],
  [
    "hw-v068",
    "Old Sailor Open Ocean Portrait",
    1,
    "local:hw-v068",
    "g:gdm-deepmind-com-prod-public/media/media/veo__veo-3__sailor.mp4",
    1.7778,
    8.0,
    "A medium shot frames an old sailor, his knitted blue sailor hat casting a shadow over his eyes, a thick grey beard obscuring his chin. He holds his pipe in one hand, gesturing with it towards the churning, grey sea beyond the ship's railing. \"This ocean, it's a force, a wild, untamed might. And she commands your awe, with every breaking light"
  ],
  [
    "hw-v022",
    "ARRI 65 Golden-Hour Horse Tracking",
    1,
    "c:user_3DKugxPVmyHV05Esqz6GhCFGvk6/hf_20260531_174500_3424d7c8-d176-42ac-9e52-f0e9d6b91dcb_thumbnail.webp",
    "d:user_3DKugxPVmyHV05Esqz6GhCFGvk6/hf_20260531_174500_3424d7c8-d176-42ac-9e52-f0e9d6b91dcb.mp4",
    1.7918,
    5.0,
    "camera tracking backward directly in front of a horse walking slowly forward — smooth steady movement matching the horse’s pace, detailed view of its head, mane, and powerful steps — natural rhythmic motion as the horse calmly advances, mane gently moving in the wind — cinematic low-angle medium shot emphasizing graceful movement and strength — background slowly drifting past, creating a sense of journey and depth — soft golden-hour lighting, atmospheric dust particles, realistic shadows and highlights — shallow depth of field with focus locked on the horse’s face and movement — hyperrealism, ARRI Alexa 65, 8k"
  ],
  [
    "hw-v073",
    "Upside-Down Sky Ocean & Whales",
    0,
    "c:user_3LbwBlgl4qMMhHpnE1O3hysDAMO/hf_20261122_034124_64e0a720-0744-4b59-ab26-d2591c98018c_thumbnail.webp",
    "d:user_3LbwBlgl4qMMhHpnE1O3hysDAMO/hf_20261122_034124_64e0a720-0744-4b59-ab26-d2591c98018c.mp4",
    0.5625,
    30.0,
    "Generate an ultra-realistic, cinematic Hollywood fantasy video in vertical 9:16 format, approximately 10–15 seconds long.\nSCENE 1 — THE REVEAL (0–3 seconds):\nA lone man stands on the edge of a gigantic mountain cliff overlooking a beautiful green valley covered in mist. The camera begins behind him with a slow cinematic push-in, then dramatically tilts upwards to reveal an enormous upside-down ocean floating across the sky.\nSCENE 2 — THE IMPOSSIBLE WORLD (3–7 seconds):\nThe camera smoothly travels upward, revealing gigantic blue whales swimming inside the suspended ocean. Ancient sailing ships float through the sky. Enormous waterfalls pour from the floating ocean, dissolving into clouds before touching the mountains. A colossal whale swims directly over the tiny human standing on the cliff, creating an unbelievable sense of scale.\nSCENE 3 — THE VIRAL MOMENT (7–12 seconds):\nSuddenly, the suspended ocean begins moving violently. An enormous wave rises from the floating sea, curls over the clouds and breaks forward towards the camera. Thousands of tons of water appear to rush through the sky. The camera captures the gigantic wave approaching in breathtaking slow motion before filling the entire frame with water.\nVISUAL QUALITY:\nPhotorealistic cinematic VFX, physically convincing water movement, realistic whale anatomy and motion, detailed cloud simulation, atmospheric lighting, volumetric sunlight, realistic reflections, immense environmental scale and premium Hollywood color grading.\nCAMERA:\nSeamless cinematic camera movement, dramatic upward tilt, slow aerial tracking shot, extreme wide-angle establishing shots and powerful forward movement during the final wave.\nAUDIO:\nDeep atmospheric orchestral soundtrack, distant whale calls, powerful ocean rumbling and an enormous cinematic wave impact.\nSTYLE:\nEpic fantasy meets sophisticated science-fiction cinematography. Immersive, mysterious, visually overwhelming and photorealistic.\nIMPORTANT:\nMaintain consistent mountain geography, lighting, ocean position and whale appearance throughout the sequence. Avoid cartoon visuals, artificial-looking water, distorted whales, flickering objects or sudden scene changes.\nThe final frame must be completely filled by the approaching ocean wave for a dramatic ending."
  ],
  [
    "hw-v117",
    "Horse & Buggy Racing Through Snow",
    1,
    "c:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260612_162515_f4d1e0ba-4eae-4669-94d7-dbde0682888c_thumbnail.webp",
    "d:user_3BgGa3OunuhABdtS0DVZ57hNl6O/hf_20260612_162515_f4d1e0ba-4eae-4669-94d7-dbde0682888c.mp4",
    1.7918,
    10.0,
    "Camera pulls up as the horse and buggy rush through the snow in a straight line. Do not have the horse or buggy turn."
  ],
  [
    "hw-v016",
    "Steampunk Copper Town Bounty Hunter",
    0,
    "c:user_3MTPCceHDEwUu0mwDTiR7KX3atk/hf_20261123_163524_1cc64268-3970-414b-874e-7b8aa52432fa_thumbnail.webp",
    "d:user_3MTPCceHDEwUu0mwDTiR7KX3atk/hf_20261123_163524_1cc64268-3970-414b-874e-7b8aa52432fa.mp4",
    2.3333,
    15.0,
    "A bounty hunter walks out of the dust and the whole copper town holds its breath while a war machine comes for him.\n\nLast light over a steampunk frontier town. Riveted copper water towers lean over brass clockwork gantries, a colossal wind-pump paddlewheel stands taller than every roof and turns against the sky, telegraph wires sag between glass insulators, iron rails swallow themselves in red dust. Palette is burnt umber, oxidized brass green, ember orange. A wall of red dust storm wallows at the edge of town, low sun cutting sideways through it. The eye lands on grit crusted on a brass rail, sand hissing across sheet iron. In the background a copper zeppelin drifts with slow rotating propellers and a broken pipe vents steam in steady pulses.\n\nOne character only: a bounty hunter cowboy. Wide-brim hat pinned with rivets, long oiled duster coat torn at the hem and whipping in the wind, left arm a brass prosthetic with exposed pistons and a pressure gauge at the wrist, bandolier of fat brass shells, twin steam revolvers with copper barrels, dust goggles with orange glass, steel-toed boots with wheel spurs. Acting detail: he thumbs the hammer of the revolver without looking at it, eyes fixed on the horizon.\n\nShot 1, 0.0 to 3.2 seconds, MWS, worm's-eye 40cm off the ground, 24mm anamorphic, subject pushed into the right third, a hanging chain swinging through the left foreground. He steps off a loading platform into the dust, coat tail snapping, spurs ringing. A steam vent bursts beside his boot and the blast punches the dust outward. The camera glides backward at 1.2 m/s as he keeps walking forward, silhouette growing, hat brim cutting the low sun.\n\nHard cut.\n\nShot 2, 3.2 to 6.0 seconds, ECU, 85mm, eye-level but tilted, subject crammed against the left edge of frame. Start on a rusted chain link in the foreground, rack focus back to his goggles: the orange lens carries the reflection of the turning paddlewheel and a line of approaching lights. He pushes the goggles up onto the hat brim; dust falls off the rim. The brass pistons of his forearm extend with a hard click and a pressure needle slams into the red. Half his face in shadow, one ember-orange eye lit by flare.\n\nHard cut.\n\nShot 3, 6.0 to 10.4 seconds, EWS, low angle, 24mm anamorphic, radical symmetry centered, he stands at eight percent of frame, tiny at the base of the colossal wind-pump. The paddlewheel turns behind him, brass teeth catching the sun. A hundred riders on steam-driven iron horses pour out of the dust wall on screen right, and the copper zeppelin slides overhead casting a shadow band across the whole town. Lens flares bloom through the dust as the sun clears the towers.\n\nHard cut.\n\nShot 4, 10.4 to 15.0 seconds, MCU into WS, gimbal tracking at 0.9 m/s then holding, subject edge-pushed right. He draws both steam revolvers and fires; jets of white pressure blast from the copper barrels, sparks and brass casings arc out and die in the dirt. The town clock tower's gear assembly shears loose and bursts apart in a shower of spinning brass teeth, the shockwave shoving the dust wall open. One speed ramp: the blast hits at a quarter speed for half a second, embers and gear fragments hanging in the air, then snaps back to real time. He walks toward the lens through the ember rain, smoke and dust closing over the frame behind him.\n\nCamera law: 24mm anamorphic wides, 85mm compression on the close-up, constant micro-shake handheld on shots 1 and 4, smooth gimbal glide on 3. Aspect ratio per request. Horizon never level. Foreground layer within 40cm on every shot: chain, dust grit, brass rail, gun smoke.\n\nGrade and audio: burnt umber, oxidized brass, ember orange; pushed high contrast with crushed blacks and heavy halation blooming through dust; one motivated key light, the low sun backlighting everything. Ambient bed of dry howling wind and sand. Named diegetic sound: hissing steam vents, low groaning clockwork bellows, spur jingle on wood, revolver hammer clack and pressure hiss, distant locomotive whistle, a deep metallic screech as the gear tower tears, a grinding rumble of dust. Score: low brass and taiko-style drums building under the whole clip, one enormous percussive hit on the blast.\n\nCount of visible characters on screen: one. Count of riders: a hundred silhouettes in dust, no detail. Count of shots: four. Count of gunfire events: one. No subtitles, no on-screen text, no logo, no watermark."
  ],
  [
    "hw-v021",
    "Backlit Saloon Steampunk Gunslinger",
    1,
    "c:user_3MTPCceHDEwUu0mwDTiR7KX3atk/hf_20261123_161110_21f1cba3-6df4-49db-ba3d-76863ede19de_thumbnail.webp",
    "d:user_3MTPCceHDEwUu0mwDTiR7KX3atk/hf_20261123_161110_21f1cba3-6df4-49db-ba3d-76863ede19de.mp4",
    2.3333,
    15.0,
    "create a 15 second cinematic video of an epic wild-west steampunk scene. Every short must have great composition with good framing. The main character must look badass, a bounty hunter cowboy in this steampunk wild west setting. this must be beautiful, like a movie directed by Zack Snyder. I want suspense and fun, pure spectacle"
  ],
  [
    "hw-v015",
    "Night Flash Blazing Vintage Wheel",
    0,
    "c:user_3H2mnzwNhnQtIjZf4KZHGPBXEc2/hf_20260820_220840_7eacbf24-8bd3-424f-8050-a9c2cdb5268e_thumbnail.webp",
    "d:user_3H2mnzwNhnQtIjZf4KZHGPBXEc2/hf_20260820_220840_7eacbf24-8bd3-424f-8050-a9c2cdb5268e.mp4",
    1.7778,
    9.0,
    "FORMAT: 9:16, 10s, single continuous handheld sequence with quick cuts\n\nSTYLE: Direct on-camera flash and headlight photography at night,\nharsh flashes of light against near-total darkness. Visible film\ngrain throughout, faint motion blur, camera whipping and reacting to\nmovement rather than smooth tracking. Colours warm and slightly\nuneven, like consumer film stock. Chaotic, alive, candid energy.\n\nVEHICLES: A vintage Mercedes and a vintage Aston Martin, both on\nfire, flames streaming off the bodywork, driving past at speed\nthrough a dark street.\n\nTIMELINE:\n\n0:00–0:01 — Low-angle insert: burning Mercedes wheel spinning close\nto the lens, flames licking off the rim, tarmac blurring underneath,\nsparks kicking up.\n\n0:01–0:02 — Wide shot: the burning vintage Mercedes drives past,\nflames whipping back off the hood and roof, headlights cutting\nthrough the dark, engine roar.\n\n0:02–0:03 — Extreme close insert: Mercedes front bumper and grille\nrushing past, flame reflections crawling across the chrome, heat\nhaze in frame.\n\n0:03–0:04 — Whip-pan following the Mercedes as it speeds away,\nflames trailing off the rear, tyres screeching on the dark street.\n\n0:04–0:05 — Low-angle insert: burning Aston Martin wheel spinning\nclose to the lens, flames trailing off the tyre wall, sparks\nscattering on wet asphalt.\n\n0:05–0:06 — Wide shot: the burning vintage Aston Martin drives past,\nflames streaming off the bodywork, headlights slicing through\ndarkness.\n\n0:06–0:07 — Extreme close insert: Aston Martin rear bumper and\ntaillight rushing past, flame glow pulsing across the paintwork.\n\n0:07–0:08 — Low-angle insert: both cars now side by side, wheels and\nflame trails visible close to the lens, sparks flying.\n\n0:08–0:10 — Final wide shot: both burning cars speeding away down\nthe dark street together, flames and headlight glow shrinking into\nthe distance, street falling back into darkness.\n\nAUDIO: Engine roars, fire crackling, tyre screech, sparks. No music,\nno voice.\n\nNo morphing. No deformation. Grainy 35mm flash aesthetic."
  ],
  [
    "hw-v033",
    "Ginger Cat Chasing Last Sunlight",
    1,
    "c:user_3JMwrn2tbC7W0wioDNakCsfg13Q/hf_20261119_070526_5fa892cc-49de-401e-8187-04116e321405_thumbnail.webp",
    "d:user_3JMwrn2tbC7W0wioDNakCsfg13Q/hf_20261119_070526_5fa892cc-49de-401e-8187-04116e321405.mp4",
    1.7778,
    20.0,
    "Create a 20-second cinematic animated short film about a ginger cat who chases the last patch of sunlight across a city’s rooftops, captures it, and brings its warmth home to three sleeping kittens.\n\nTell the story entirely through images, movement, expressions, music, and sound. Reveal the kittens only near the end.\n\nThe emotional arc is:\ncuriosity → determination → urgency → relief → tenderness.\n\nVISUAL STYLE\n\nPremium painterly 2.5D cartoon animation with expressive character design, softly sculpted forms, hand-painted textures, subtle paper grain, and cinematic depth.\n\nUse elegant silhouettes, fluid feline movement, appealing stylized anatomy, and detailed but carefully simplified environments.\n\nRender fur as soft painted shapes with a few expressive tufts. Keep the same animation style and material treatment throughout.\n\nEvery shot should feel like a carefully composed frame from a high-end animated short.\n\nCOLOR AND LIGHT\n\nMaintain one cohesive palette:\ndeep indigo and dusty blue for the city;\nmuted violet for distant buildings;\ndesaturated terracotta for roof tiles;\nwarm ginger for the cat;\ncream for small details;\nrich golden amber for sunlight.\n\nThe opening city is already mostly in cool twilight. A narrow remaining beam of sunlight creates the warm patch the cat is chasing.\n\nAs the sun disappears, gradually deepen the existing blue shadows.\n\nIn the attic, the captured sunlight becomes the motivated source of warm illumination. Preserve the same palette and rendering style.\n\nMAIN CHARACTER\n\nOne adult ginger tabby cat with:\na lean, agile body;\na cream muzzle and small cream chest patch;\nolive-green eyes;\nthree distinctive dark stripes on the forehead;\na long ringed tail with a cream tip;\nsmall expressive ear tufts.\n\nMaintain exactly the same markings, face, proportions, and tail design in every shot.\n\nThe cat moves on four paws with believable feline weight, balance, and anticipation. Express emotion through the eyes, ears, posture, and tail.\n\nNo clothing or accessories.\n\nTHE SUNLIGHT\n\nThe object being chased begins as a small, flat, intensely warm patch of sunlight moving across the roof tiles.\n\nIts movement feels playful and slightly magical, as though it is slipping away from the cat.\n\nKeep it clearly visible against the cool roofs. It becomes smaller as the sun approaches the horizon.\n\nOnly when the cat catches it does the flat patch condense into one small, walnut-sized sphere of soft golden light.\n\nThe cat gently carries this single sphere in its mouth. Keep the sphere visible and consistent until it is placed beside the kittens.\n\nENVIRONMENT\n\nOne coherent old city with curved terracotta rooftops, narrow gaps between buildings, rounded chimneys, small dormer windows, and layered architectural silhouettes.\n\nEstablish a clear route across neighboring roofs.\n\nMaintain consistent geography, scale, twilight lighting, and screen direction during the chase.\n\nThe final attic belongs to this same group of buildings. It contains wooden beams, a folded blanket, and a small basket holding three kittens.\n\nThe kittens are consistently:\none ginger kitten;\none cream kitten;\none blue-gray kitten.\n\nSHOT SEQUENCE — EXACTLY 20 SECONDS\n\nSHOT 1 | 0.0–1.2s\nClose-up of the ginger cat resting on a cool blue-shadowed rooftop.\n\nA narrow patch of golden sunlight slides across its front paws.\n\nIts ears lift. Its eyes follow the moving light. The tail tip gives one small, interested flick.\n\nSHOT 2 | 1.2–2.4s\nWide establishing shot of the rooftops.\n\nThe sun is almost hidden behind the distant skyline. Most of the city is already in twilight.\n\nThe last bright patch slips away across the curved tiles.\n\nThe cat rises and immediately follows it.\n\nSHOT 3 | 2.4–3.8s\nLow tracking shot moving beside the running cat.\n\nIts paws strike the roof in a quick, fluid rhythm. The golden patch races just ahead, briefly illuminating the tile edges.\n\nKeep the cat moving from left to right and maintain a readable silhouette.\n\nSHOT 4 | 3.8–5.0s\nClean side view.\n\nThe sunlight crosses onto the next roof. The cat compresses its body, pushes off, and jumps across the narrow gap.\n\nShow one complete jump with clear takeoff, airborne pose, and landing.\n\nThe tail balances the body naturally.\n\nSHOT 5 | 5.0–6.0s\nTop-down shot.\n\nThe golden patch curves around a rounded chimney. The cat follows the same route, leaning into the turn.\n\nUse the sweeping roof lines and the arc of its tail to create a strong graphic composition.\n\nSHOT 6 | 6.0–7.2s\nClose low-angle shot of the cat reaching for the light.\n\nOne paw almost catches it, but the patch slips farther up the sloping tiles.\n\nThe cat makes a short controlled skid, regains its footing, and looks toward the shrinking light.\n\nIts expression becomes determined.\n\nSHOT 7 | 7.2–8.8s\nSpectacular wide shot against the final sliver of sunset.\n\nThe cat makes one last leap onto the highest nearby roof.\n\nIts ginger silhouette stretches across the deep blue city, briefly outlined in amber.\n\nThe patch of sunlight is now very small, close to the roof ridge. The sun is about to disappear completely.\n\nSHOT 8 | 8.8–10.8s\nLow frontal three-quarter view.\n\nThe cat lands, lowers its shoulders, and pounces forward with both front paws.\n\nIts paws close around the final patch just before it vanishes.\n\nA thin golden glow escapes between them.\n\nThe flat light gathers inward and condenses into one small luminous sphere resting between the cat’s paws.\n\nKeep the transformation simple and clearly visible.\n\nSHOT 9 | 10.8–12.0s\nIntimate close-up.\n\nThe cat slowly separates its paws and looks at the captured sunlight.\n\nThe sphere illuminates its cream muzzle and reflects in its green eyes.\n\nIts ears soften with relief.\n\nIt lowers its head and gently picks up the sphere in its mouth.\n\nSHOT 10 | 12.0–14.0s\nSmooth side tracking shot.\n\nThe cat runs toward a small attic window, carrying the glowing sphere.\n\nIts pace is purposeful and controlled.\n\nWarm light from its mouth travels across nearby tiles and wooden window edges as it passes.\n\nThe surrounding city is now deep blue.\n\nSHOT 11 | 14.0–16.0s\nThe camera follows the cat through the attic window.\n\nBegin close behind its shoulders, then shift focus toward a basket beneath the wooden beams.\n\nReveal three small sleeping kittens for the first time.\n\nThe cat approaches and gently places the captured sunlight on the folded blanket beside them.\n\nMake the purpose of the entire chase immediately understandable.\n\nSHOT 12 | 16.0–20.0s\nHold a tender medium-wide composition.\n\nThe sphere releases a soft, steady warmth that spreads across the blanket, kittens, and nearby wooden beams.\n\nThe kittens wake, lift their heads, and move closer.\n\nThe ginger kitten touches its nose to the adult cat’s muzzle.\n\nThe adult settles beside them and curves its body protectively around the small group.\n\nThe camera eases backward slightly. Through the attic window, the city remains cool and dark. Inside, the family rests in a small pool of golden light.\n\nHold the final peaceful image long enough to feel the emotional resolution.\n\nCut to black at exactly 20 seconds.\n\nCAMERA AND EDITING\n\nUse precise rhythmic cuts during the chase:\nlow tracking shots;\na clear side-profile jump;\na brief top-down turn;\nan expansive silhouette shot;\nan intimate capture close-up.\n\nKeep the action geographically readable. Maintain the same general screen direction until the sunlight is caught.\n\nUse subtle speed changes to emphasize the last leap and the moment of capture.\n\nLet the final four seconds slow down naturally.\n\nKeep important actions visible: the jump, catching the light, picking up the sphere, and placing it beside the kittens.\n\nMUSIC AND SOUND\n\nUse an original instrumental score.\n\nBegin with a curious, delicate melodic phrase. Introduce light rhythmic percussion as the chase starts.\n\nBuild urgency as the sunlight shrinks. Briefly soften the music when the cat opens its paws and discovers the sphere.\n\nResolve into a warm, gentle melody when the kittens are revealed.\n\nAdd restrained rooftop footsteps, soft tile taps, wind, a delicate sound for the captured sunlight, and quiet purring at the end.\n\nNo dialogue, narration, or vocals.\n\nCONTINUITY AND QUALITY\n\nOne consistent adult cat throughout.\nExactly three kittens in the final scene.\nOne patch of sunlight that becomes one sphere.\nBelievable four-legged feline movement.\nConsistent paw, limb, ear, and tail anatomy.\nThe sphere remains in the cat’s mouth during the return journey.\nThe sphere is visibly placed on the blanket before the final cuddle.\nUnified cartoon style, palette, architecture, and lighting.\nClear expressions, strong silhouettes, and readable movement.\nNo text, subtitles, visible title, logos, or watermarks."
  ],
  [
    "hw-v074",
    "Prehistoric Valley & Inverted Sky Ocean",
    0,
    "c:user_3LkKxt6RYzJnk9f7tBOStySMYxx/hf_20261113_080456_132d1d31-04c6-4680-a45a-cf3a50ed2759_thumbnail.webp",
    "d:user_3LkKxt6RYzJnk9f7tBOStySMYxx/hf_20261113_080456_132d1d31-04c6-4680-a45a-cf3a50ed2759.mp4",
    0.5625,
    30.0,
    "Raw first-person cinematic found footage set in a surreal prehistoric world during the age of dinosaurs. The camera moves naturally at human eye level, with slight handheld motion, subtle lens distortion, mild analog noise, and a dreamlike documentary realism. The setting is a vast ancient landscape filled with giant ferns, cycads, prehistoric trees, shallow rivers, rocky cliffs, and enormous roaming dinosaurs. But instead of a normal sky, there is an impossible upside-down ocean suspended above the entire world, stretching endlessly overhead like a second sea. The whole video should feel awe-inspiring, surreal, and impossible, with a strong sense of discovery and wonder.\n\nThe video begins already in motion, moving forward through a lush prehistoric valley at sunrise. Tall ferns brush past the foreground while distant brachiosaurs and parasaurolophus-like dinosaurs move slowly across the landscape. The first thing that immediately grabs attention is the sky: far above, an enormous shimmering ocean hangs upside down over the world, with sunlight filtering through its turquoise depths. Giant marine creatures swim overhead inside the suspended sea — long-necked plesiosaurs, schools of glowing fish, and enormous shadowy ichthyosaurs drifting across the sky as though gravity has been reversed.\n\nThe camera continues forward through the valley, occasionally tilting upward to reveal rippling sunlight patterns moving across the suspended ocean ceiling. The surreal underwater light softly washes over the prehistoric landscape below. Pterosaurs glide through the open air beneath the ocean, circling between the dinosaur world and the impossible sea above. In the middle distance, a herd of massive long-necked dinosaurs crosses a shallow river, their reflections visible in the water below while even larger marine silhouettes pass overhead in the sky ocean above.\n\nThe camera reaches a wider clearing and slowly rises onto a rocky ledge, revealing the full scale of the world. Endless jungle stretches to the horizon, broken by volcanic peaks, winding rivers, and moving dinosaur herds. Above all of it, the inverted ocean continues endlessly, filled with drifting prehistoric sea life and huge beams of blue-green light. A gigantic plesiosaur glides directly overhead, close enough that its shadow darkens the land below for a moment, creating an unforgettable visual hook.\n\nThe camera keeps moving and follows a river deeper into the valley. The most surreal detail is revealed near the end: in the far distance, a gigantic waterfall is flowing upward from the earth into the sky ocean, as if the world itself is feeding the sea above. Mist rises around the impossible waterfall, and dinosaurs gather near the base while the overhead ocean glows with bright turquoise and golden sunlight.\n\nAs the camera approaches, the whole scene becomes even more breathtaking. A towering sauropod lifts its head near the riverbank while, far above, a school of shimmering fish and a huge marine reptile pass across the sky directly over it, creating an incredible layered silhouette of land, dinosaur, and ocean. The final moment lingers on the impossible upward waterfall connecting the prehistoric earth to the giant sea in the sky, with sunlight shining through the suspended ocean and enormous creatures drifting across it.\n\nAudio: immersive natural prehistoric ambience with distant dinosaur calls, soft footsteps through grass and wet earth, rushing river water, insects, wind through giant ferns, and deep atmospheric environmental sound. A subtle awe-filled ambient score slowly builds underneath with soft drones, ancient-sounding flutes, and low cinematic textures, supporting the wonder without overpowering the realism. No dialogue, no narration, no vocals.\n\nVisual style: surreal prehistoric Earth, dreamlike lost-world realism, lush dinosaur-era landscape, giant suspended sky ocean, turquoise and golden light, prehistoric marine life overhead, cinematic wonder, impossible natural phenomenon, handheld found-footage immersion, strong environmental depth, no modern objects, no text."
  ],
  [
    "hw-v031",
    "Kolkata Daylight Incense Ritual Dance",
    1,
    "c:user_3IGPvX1QdVv3l1eCBjgQylf7YWA/hf_20261015_144005_5ed041c2-d3c2-48b8-92bc-5c0e88680758_thumbnail.webp",
    "d:user_3IGPvX1QdVv3l1eCBjgQylf7YWA/hf_20261015_144005_5ed041c2-d3c2-48b8-92bc-5c0e88680758.mp4",
    1.7778,
    10.0,
    "Create an 8-second cinematic multi-shot video of multiple Bengali dhunuchi dancers performing during Durga Pujo in Kolkata, in daytime with soft cinematic natural light, festive haze, and thick organic dhunuchi smoke. Show several women in elegant traditional sarees, mostly white with red borders along with a few other festive colour variations, wearing gold jewellery, bindis, and festive styling. Their expressions should be graceful, expressive, joyful, devotional, and immersed in the dance. Focus on close-ups and medium close-ups, showing fluid hand movements, soft body sways, elegant turns, and occasional graceful spins. The dancers should feel real, not duplicated, and each one should have slightly different features, styling, and body language.\n\nShot 1 (0:00–0:01.5): Close-up of a dhunuchi dancer’s face and upper body as she performs, expressive eyes, slight smile, graceful wrist movement holding the dhunuchi, smoke drifting across the frame, shallow depth of field, handheld cinematic feel.\n\nShot 2 (0:01.5–0:03): Medium close-up of 2–3 dancers dancing together in rhythm, moving gracefully with soft synchronized steps, one of them doing a gentle spin, saree pleats and pallu flowing naturally, smoke swirling around them.\n\nShot 3 (0:03–0:04.5): Close-up of another dancer mid-performance, turning her face slightly, lifting the dhunuchi with elegance, expressive and devotional, with beautiful smoke layering in the foreground and background.\n\nShot 4 (0:04.5–0:06): Medium close-up side-angle shot of a dancer doing a graceful twirl/spin with the dhunuchi, her movement fluid and elegant, nearby dancers softly visible behind her, festive crowd blurred in the background.\n\nShot 5 (0:06–0:08): Medium close-up hero shot of multiple dancers together, smiling, expressive, immersed in the dance, some swaying and one or two completing soft spins, thick smoke creating a dramatic festive atmosphere, ending on a beautiful graceful celebratory moment.\n\nOverall style: handheld documentary-cinematic feel, close-ups and medium close-ups only, expressive faces, graceful dance moves, realistic smoke, soft festive daylight, shallow depth of field, natural crowd blur in background, premium cinematic look, authentic Durga Pujo atmosphere. Avoid stiff movement, duplicated faces, distorted hands, extra limbs, artificial symmetry, fake smoke, or overly staged commercial framing."
  ],
  [
    "hw-v079",
    "Quetzalcoatl Dragon in Storm Clouds",
    0,
    "c:user_372itTPGjaZbc5y3VXF14lhCYQB/hf_20260127_224517_cb88eff4-69f6-4756-9004-2376cf6081bf_thumbnail.webp",
    "d:user_372itTPGjaZbc5y3VXF14lhCYQB/hf_20260127_224517_cb88eff4-69f6-4756-9004-2376cf6081bf.mp4",
    1.7918,
    10.0,
    "a hyper realistic Quetzalcoatl the feathered serpent good flying through the sky and hiding inside a colosal group of clouds approaching in front of him, fast motion. Real, vfx. live action"
  ],
  [
    "hw-v071",
    "Stormy Ocean Tall Ship & God-Rays",
    1,
    "c:user_37cmn49iC7SAsX3JA164DEqwayi/hf_20260217_134825_466d7d15-ae71-4ef5-b02b-a0aa522ac87d_thumbnail.webp",
    "d:user_37cmn49iC7SAsX3JA164DEqwayi/hf_20260217_134825_466d7d15-ae71-4ef5-b02b-a0aa522ac87d.mp4",
    1.7877,
    5.0,
    "Massive waves rolling and crashing (realistic ocean dynamics), camera crane up movement revealing more sky (slow 20-degree upward tilt over 10 seconds), lightning strikes illuminating scene at 3-second and 7-second marks, rain streaks moving diagonally across frame, distant ship bobbing violently, spray and foam flying, dramatic stormy motion, realistic water physics, cinematic smooth movement"
  ],
  [
    "hw-v097",
    "Arctic Frozen Lake Black-Hole Eclipse",
    0,
    "c:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260827_114741_302d77ac-b3cc-46fb-8c29-bb19c57108d5_thumbnail.webp",
    "d:user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260827_114741_302d77ac-b3cc-46fb-8c29-bb19c57108d5.mp4",
    1.7778,
    15.0,
    "epic sci-fi — Nolan/Villeneuve hybrid\nSCENE SETUP: Frozen Arctic lake, golden hour dying into blue dusk. Practical location. Alien formations added in post — but all lighting on set designed to match the alien light source from above.\nSHOT 1 — DRONE EPIC RISE: Drone starts 1 meter above the ice, facing the scientist's back. Rises to 400m revealing the full frozen landscape — then the alien rings become visible in the sky, massive, silent, spinning.\nSHOT 2 — GROUND LEVEL TRACK: Camera on a sled rig sliding across the black ice toward the scientist. 35mm wide angle. Ice cracks and reflections fill the foreground. Her wool coat in sharp focus, alien light reflected in the ice beneath her feet.\nSHOT 3 — SLOW PUSH PROFILE: Camera on the scientist's left side, 50mm, slow push in. Her breath fogs the air in pulses. Wind moves single strands of frozen hair. Eyes fixed upward.\nSHOT 4 — REVERSE DRONE: Drone rises from behind the alien formation looking DOWN at the lake — the scientist a tiny figure, the ice below showing the alien rings reflected perfectly.\nLIGHTING: 6 x 40K SkyPanel arrays on cranes surrounding the lake, all aimed upward into fog machines to simulate alien light scatter from above. The ice naturally bounces this light. One 10K warm fresnel at 5° horizon angle creating a dying sunset rim on the scientist. All alien-source lights: 5600K pure white with violet gel.\nCAMERA: IMAX certified. 15-perf 70mm film look. Slow motion 120fps for snowflake sequences. LUT: deep navy sky, electric white, cold violet. Zero warmth except on the scientist's face."
  ],
  [
    "hw-v072",
    "Stormy Sea POV Electric Water Dragon",
    0,
    "c:user_34sF4nlQb9dXdktPcIiVWqh1fxC/hf_20260722_144855_0350ef30-c1b5-4c66-91e3-086a2a0a24d1_thumbnail.webp",
    "d:user_34sF4nlQb9dXdktPcIiVWqh1fxC/hf_20260722_144855_0350ef30-c1b5-4c66-91e3-086a2a0a24d1.mp4",
    1.7778,
    15.0,
    "a super real cinematic scene pov of a ship in a raging storm a evil giant water electric dragonemerges and swallowd the ship multiple cinematic cuts"
  ],
  [
    "hw-v096",
    "Volcanic Glass Generation Ship Awakening",
    0,
    "c:user_3A3lPpxroQRjq5Hx4urhdQoc4T4/hf_20261107_112239_7f046334-c361-400b-a5d3-5d1864eee97c_thumbnail.webp",
    "d:user_3A3lPpxroQRjq5Hx4urhdQoc4T4/hf_20261107_112239_7f046334-c361-400b-a5d3-5d1864eee97c.mp4",
    1.7778,
    15.0,
    "A derelict generation ship, buried centuries in a plain of black volcanic glass, wakes up as a lone scavenger crosses the plain toward it.\n\nThe plain is kilometres of shattered black glass, edges like broken bottles, dust skimming in long ropes across it. Low pre-dawn light sits behind a ceiling of storm cloud. On the horizon a generation ship lies embedded in the glass, half-buried, its hull ridge longer than a mountain range, oxidized amber and gunmetal, one antenna mast still standing. Dust moves constantly across the ground.\n\nThe only person on screen is a scavenger in a patched ochre pressure suit, hood up, boots wrapped in wire, a tether line clipped at the waist and dragging. They walk left to right at a steady pace, helmet down against the wind.\n\n0:00–0:05 — EWS, low angle 40 cm off the ground, dolly forward at 1.2 m/s alongside the walk, subject on the right third. The scavenger is 5% of frame, a small dark cutout crossing the glass; the ship holds the upper left of frame, enormous and still. Foreground shards pass 20 cm from the lens, thrown dust streaking across them. The tether line snaps and settles with each step, glass crunching under the boots.\n\nHard cut.\n\n0:05–0:10 — MS, handheld, over-shoulder from behind the scavenger, subject on the left third, ship in the negative space right. The visor glass reflects the hull. A seam of amber light opens along the ship's flank and widens; hull plates peel outward one after another, each tearing free with a burst of rust dust, tumbling with rotation and slamming into the plain hard enough to throw a ring of shards. The ground shudders, loose glass jumps and settles, dust rolls through the frame. The scavenger's shoulders lock and the helmet tips up as the reflection brightens.\n\nHard cut.\n\n0:10–0:15 — WS, worm's-eye, crane rise at 0.6 m/s, radical symmetry. The ship's spine splits along its whole length and a single column of blue-white light punches up through the cloud deck, lighting the dust storm from inside, cloud torn into a glowing ring. Debris arcs and falls through the beam, embers dying where physics puts them. The scavenger stands silhouetted in the bottom fifth of frame, tarp whipping, tiny against the column. The crane keeps rising to the last frame, dust blowing over the lens.\n\nCAMERA LAW: 24mm anamorphic, 2.39 framing, 24 fps, 180-degree motion blur; a drifting handheld in shot two into a physical crane rise in shot three, never level and never centred except the deliberate symmetry of the final shot; aspect ratio is the request's aspect_ratio.\n\nGRADE AND AUDIO: storm-desat palette — black glass, rust amber, electric cyan — silhouette-heavy, one motivated key per shot (pre-dawn glow, then the hull seam, then the column), halation blooming through dust. No music, no score, no bgm. Ambient bed of wind over glass; named diegetic SFX: glass crunch under boots, tether clip ticking, hull metal groaning under load, dust hiss, deep sub-bass thrum through the ground, shards chiming as they land, distant thunder.\n\nCONSTRAINTS: Count of ships visible: one. Count of people on screen: one. Count of light columns: one. Count of cuts: two. No subtitles."
  ],
  [
    "hw-v044",
    "Crimson Dress Running Into Tornado",
    0,
    "c:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261126_042350_69ba6c2e-6bc0-4e20-996b-93a490948f0b_thumbnail.webp",
    "d:user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261126_042350_69ba6c2e-6bc0-4e20-996b-93a490948f0b.mp4",
    1.7778,
    11.3,
    "One continuous 10-second cinematic shot, extreme photorealism, high-definition atmospheric detail. The woman runs barefoot directly toward the colossal tornado, gathering her crimson dress in both hands. The camera accelerates behind her at ground level, tracking her footsteps through violently bending grass before sweeping into a fluid lateral tracking shot. Her hair whips chaotically, individual strands responding naturally to turbulent wind. Heavy crimson fabric twists, ripples and snaps with realistic weight and inertia. The tornado rotates violently with irregular layers of condensation, airborne soil, dust and debris. Lightning briefly illuminates the enormous storm from within. The camera gradually arcs around her into a frontal three-quarter perspective while maintaining her forward movement. She releases her dress, opens her arms and looks upward with an expression of profound liberation. Her feet gradually lose contact with the ground as the wind lifts her. The camera spirals upward alongside her, pulling back to reveal her fragile silhouette against the overwhelming magnitude of the tornado. Physically believable environmental motion, realistic wind dynamics, atmospheric parallax, sharp fabric textures, natural anatomy, IMAX cinematic realism, dramatic exposure changes, no CGI appearance, no artificial particles, no slow-motion throughout, no cuts, no music. Immersive thunder, violent wind and rustling fabric."
  ],
];

export const HAPPYWAN_TEMPLATE_ENTRIES: readonly VideoHubTemplateEntry[] = ROWS.map(
  ([id, title, tagIndex, posterSpec, videoSpec, aspectRatio, durationSec, prompt]) => {
    const videoUrl = resolveMedia(videoSpec);
    return {
      id,
      title,
      tag: TAGS[tagIndex],
      poster: resolveMedia(posterSpec),
      video: videoUrl,
      videoHd: videoUrl,
      aspectRatio,
      durationSec,
      prompt,
    };
  },
);

export function buildHappywanShowcaseCases(destination: StudioDestination): HubShowcaseCase[] {
  return HAPPYWAN_TEMPLATE_ENTRIES.map(entry => ({
    ...entry,
    destination,
  }));
}
