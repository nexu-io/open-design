export type ShowcaseImage = Readonly<{
  url: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  alt: string;
}>;

function webp(sha256: string, bytes: number, width: number, height: number, alt: string): ShowcaseImage {
  return { url: `https://releases.open-design.ai/open-game/media/sha256/${sha256}.webp`, sha256, bytes, width, height, alt };
}

export const showcaseImages = {
  models: [
    webp('a7fa59b4d7f5e96b26cc569bb5752fe377791b377a0aa443ef7d2f136cdd09a9', 34864, 960, 1200, 'models poster'),
  ],
  games: [
    webp('b4a790a2c37559432927a4084a62e747918b6c865e2bcc1c330afabc384ab7d8', 110236, 480, 640, 'Game artwork 1'),
    webp('def3480d586b250c99a99f94fae96fd0c710f1dd78549ba44414741185bcb594', 112310, 480, 640, 'Game artwork 2'),
    webp('f76c569dfd7513d97c54429ec7e270553563ec4ccfbfed393da7e5d2095f28d7', 82980, 480, 640, 'Game artwork 3'),
    webp('e125c857bd14a4eea318df2699a262664137724bf5c3a1dabde176f1e69aff67', 63736, 480, 640, 'Game artwork 4'),
    webp('4e8765b57f460b56aff20de229e2981822427f1b1dab0321740c9a956848dffd', 72838, 480, 640, 'Game artwork 5'),
    webp('11a4c28e1df08c541d91a033bfae755b71dbace9b43800e3e9e378cf891e905b', 73908, 480, 640, 'Game artwork 6'),
    webp('29585074be1b4c94ed4f10b5a68e12b7ea0ccf53b7e43cf1eebf342b6b93b95d', 57112, 480, 640, 'Game artwork 7'),
    webp('667cfc413c7d4c6a8c6aa120155c4352dfeb150e35c7695860240e28c2e8232c', 72498, 480, 640, 'Game artwork 8'),
    webp('1eaa1d9ce55094e20d2b0a75adbfad25190b8944b0cd1cd4d612e02da19402c0', 77796, 480, 640, 'Game artwork 9'),
    webp('4aaa228b113c63a715644c9c7f79751ef31905e41b7214b313b021b9eb26aa8a', 77610, 480, 640, 'Game artwork 10'),
    webp('810c37259beeb7f7226aba2cb57f192aa1b238dffad629be6809995aa5248a80', 62460, 480, 640, 'Game artwork 11'),
    webp('61d2fdd6f00b85e0ee1a147816677c6cfb1651e631c77421b2a0a08835e751ca', 67132, 480, 640, 'Game artwork 12'),
    webp('22ec07426f970612ccc23f8d841812d5677d2e7617f4abf5af2cac3bceb17ea6', 60562, 480, 640, 'Game artwork 13'),
    webp('48311d06b7d818c28f8c8b05a381faeab695a39a5d763b049fabaa1da7a1e9a4', 56422, 480, 640, 'Game artwork 14'),
    webp('aebaaca9d59809a87d01b591decac5ef520fad4e88059618381c3bb147fd4e9c', 55224, 480, 640, 'Game artwork 15'),
    webp('5a50d51677898019320e595c91d4fcf505e80b1bc7c17a46ada90a40d86b73d1', 23416, 480, 640, 'Game artwork 16'),
  ],
  creative: [
    webp('199d8a1ff3c867e482a028468d2a3e2a511619ed6b567839aa483881d9eec539', 61138, 540, 540, 'viral video poster'),
    webp('b9f923b4572851a55dbc369c02192a35fb458d841450ba483d434b7cdb531af0', 10870, 480, 508, 'brand ad poster'),
    webp('f1dc9969f615b502d41b6c5fee87221f592831977c8975149566bba09039f0c9', 15900, 420, 420, 'promo material'),
    webp('c02a8ec5ce718a34983601992310609602746e8d1001416932d9f00e1375f047', 34356, 680, 374, 'social video'),
    webp('9c20a058482b60a4ce9583c8451804cb18122729c737a1bf35087c9f9a924ad9', 20108, 720, 464, 'prototype poster'),
    webp('5b1c8d0472174ed9000b47918ab8b13693e502094e8ce8df60390443dad88b8f', 59900, 760, 428, 'image gen'),
    webp('3d6770f160d5dec93f14e750a18fad947e9fac82b0997edadf82a074516a6f8b', 4822, 240, 240, 'brand tile'),
  ],
} as const;

function mp4(sha256: string, bytes: number, width: number, height: number, alt: string): ShowcaseImage {
  return { url: `https://releases.open-design.ai/open-game/media/sha256/${sha256}.mp4`, sha256, bytes, width, height, alt };
}

export const showcaseVideos = {
  'brand-ad': mp4('0257dabf1e0d6d605e9fe886127606ca796f3ab9e0708da55fd4126cb731e79c', 561216, 480, 508, 'brand ad'),
  'models': mp4('7dd42194d63fac2755014e9fc07dcb2eafe4362565d79ecd5a99724b2db6387f', 930414, 1440, 1800, 'models'),
  'prototype': mp4('0102aa7d03ba30b0ad9eb493c87ec3cf5064c2e39b6cdc3aa9dd6715a5c6f20f', 690585, 720, 464, 'prototype'),
  'viral-video': mp4('5e85502d0ffbfb81228327d360352c455494d0740d0ea32b2082430cf993b3b5', 590010, 540, 540, 'viral video'),
} as const;
