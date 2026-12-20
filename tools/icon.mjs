// 书童的程序图标, 几种画法 (1024 见方, 圆角方块照苹果的格子放在 100..924, 跟知新一样)。
// 用户 2026-12-19 选了 4 号竹简。
// 用法: node tools/icon.mjs <几号> > build/icon.svg ; 不写几号就印出所有画法的名字
// build/icon.png 是用无头 Chrome 把 icon.svg 截成 1024 见方 (透明底) 的图
const CARD = '<rect x="100" y="100" width="824" height="824" rx="185"';
const bg = (id, a, b) => `<linearGradient id="bg${id}" x1="0" y1="0" x2="0.25" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const clip = id => `<clipPath id="card${id}">${CARD}/></clipPath>`;

// 1. 印章「书」: 跟温故的「温」一样, 方块里一圈细边、中间一个大字
function seal(id) {
  return `<defs>${bg(id, '#3f8a86', '#1a4c4f')}</defs>
  ${CARD} fill="url(#bg${id})"/>
  <rect x="168" y="168" width="688" height="688" rx="120" fill="none" stroke="#fff" stroke-width="30" opacity="0.85"/>
  <text x="512" y="700" font-size="470" text-anchor="middle" fill="#fff" font-family="'Songti SC','STSong',serif" font-weight="900">书</text>`;
}

// 2. 翻开的书, 有一行标黄 (点出处时原文就是这样标黄的), 夹一条绿书签
function openBook(id) {
  const lines = (x1, x2, ys) => ys.map(y => `<path d="M${x1} ${y} H${x2}"/>`).join('');
  return `<defs>${bg(id, '#fdfaf2', '#ece3cf')}</defs>
  ${CARD} fill="url(#bg${id})"/>
  ${CARD} fill="none" stroke="#d9cfb8" stroke-width="4"/>
  <g stroke="#3d8c5c" stroke-width="22" stroke-linejoin="round" fill="#fffdf8">
    <path d="M512 372 C440 330 310 330 236 356 L236 708 C310 684 440 684 512 726 Z"/>
    <path d="M512 372 C584 330 714 330 788 356 L788 708 C714 684 584 684 512 726 Z"/>
  </g>
  <rect x="552" y="512" width="196" height="46" rx="10" fill="#ffcd3c" opacity="0.85"/>
  <g stroke="#b5a98f" stroke-width="15" stroke-linecap="round">
    ${lines(286, 466, [440, 500, 560, 620])}
    ${lines(566, 736, [440])}${lines(566, 736, [535])}${lines(566, 700, [620])}
  </g>
  <path d="M650 300 H716 V452 L683 424 L650 452 Z" fill="#3d8c5c"/>`;
}

// 3. 书童: 梳两个发髻的小书童, 捧着一本书
function boy(id) {
  return `<defs>${bg(id, '#5fb0cf', '#236184')}${clip(id)}</defs>
  ${CARD} fill="url(#bg${id})"/>
  <g clip-path="url(#card${id})">
    <path d="M286 940 C286 772 380 690 512 690 C644 690 738 772 738 940 Z" fill="#fffaf0"/>
    <path d="M444 702 L512 792 L580 702" fill="none" stroke="#3d8c5c" stroke-width="24" stroke-linejoin="round" stroke-linecap="round"/>
  </g>
  <circle cx="392" cy="318" r="66" fill="#2b2a27"/>
  <circle cx="632" cy="318" r="66" fill="#2b2a27"/>
  <rect x="356" y="364" width="72" height="22" rx="11" fill="#3d8c5c" transform="rotate(-28 392 375)"/>
  <rect x="596" y="364" width="72" height="22" rx="11" fill="#3d8c5c" transform="rotate(28 632 375)"/>
  <circle cx="512" cy="508" r="168" fill="#ffe1c4"/>
  <path d="M344 500 C344 392 418 338 512 338 C606 338 680 392 680 500 C652 452 600 420 512 420 C424 420 372 452 344 500 Z" fill="#2b2a27"/>
  <ellipse cx="452" cy="530" rx="17" ry="23" fill="#2b2a27"/>
  <ellipse cx="572" cy="530" rx="17" ry="23" fill="#2b2a27"/>
  <ellipse cx="416" cy="590" rx="32" ry="19" fill="#ff9a86" opacity="0.55"/>
  <ellipse cx="608" cy="590" rx="32" ry="19" fill="#ff9a86" opacity="0.55"/>
  <path d="M488 600 Q512 624 536 600" fill="none" stroke="#2b2a27" stroke-width="11" stroke-linecap="round"/>
  <g stroke="#3d8c5c" stroke-width="16" stroke-linejoin="round" fill="#fff">
    <path d="M512 790 C468 768 398 768 352 782 L352 892 C398 878 468 878 512 900 Z"/>
    <path d="M512 790 C556 768 626 768 672 782 L672 892 C626 878 556 878 512 900 Z"/>
  </g>
  <circle cx="352" cy="852" r="30" fill="#ffe1c4"/>
  <circle cx="672" cy="852" r="30" fill="#ffe1c4"/>`;
}

// 4. 竹简: 一排竹片, 两道红绳串起来
function bamboo(id) {
  const slips = [];
  const n = 7;
  const w = 62;
  const gap = 10;
  const x0 = 512 - (n * w + (n - 1) * gap) / 2;
  for (let i = 0; i < n; i++) {
    const x = x0 + i * (w + gap);
    slips.push(`<rect x="${x}" y="236" width="${w}" height="552" rx="12" fill="url(#slip${id})"/>`);
    // 每片上几笔字
    const marks = [300, 372, 444, 520, 596, 668].filter((_, k) => (i * 3 + k) % 4 !== 3);
    for (const y of marks) slips.push(`<path d="M${x + w / 2} ${y} v34" stroke="#6b4a1e" stroke-width="13" stroke-linecap="round" opacity="0.75"/>`);
  }
  return `<defs>${bg(id, '#4a6a9c', '#1f3558')}<linearGradient id="slip${id}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#e0bd78"/><stop offset="0.5" stop-color="#f1d79f"/><stop offset="1" stop-color="#d4ad62"/></linearGradient></defs>
  ${CARD} fill="url(#bg${id})"/>
  ${slips.join('')}
  <g stroke="#c9463b" stroke-width="16" stroke-linecap="round" fill="none">
    <path d="M${x0 - 26} 330 C 400 346 624 346 ${1024 - x0 + 26} 330"/>
    <path d="M${x0 - 26} 694 C 400 710 624 710 ${1024 - x0 + 26} 694"/>
  </g>`;
}

export const DESIGNS = {
  1: ['印章「书」', seal],
  2: ['翻开的书，一行标黄', openBook],
  3: ['小书童捧着书', boy],
  4: ['竹简', bamboo],
};

export function iconSvg(n, id = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${DESIGNS[n][1](id)}</svg>\n`;
}

if (process.argv[1]?.endsWith('icon.mjs')) {
  const n = process.argv[2];
  if (!DESIGNS[n]) {
    for (const [k, [name]] of Object.entries(DESIGNS)) console.error(k, name);
    process.exit(1);
  }
  process.stdout.write(iconSvg(n));
}
