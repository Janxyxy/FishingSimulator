// Renders the block scenes in public/images with a small voxel ray tracer.
// Needs only Node, plus ImageMagick's convert for writing the files.
//
//   node tools/render-scenes.js              all images
//   node tools/render-scenes.js lake-day     one image
//   SCALE=0.25 OUT=/tmp node tools/...       quick preview
//
// It prints where the rod tip and bobber end up, for .bobber in style.css.

const path = require("path");
const { execFileSync } = require("child_process");

const OUT = process.env.OUT || path.join(__dirname, "..", "public", "images");
const SCALE = Number(process.env.SCALE || 1);
const SAMPLES = SCALE < 1 ? 1 : 2; // per pixel, in each direction

// Helpers

const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hex = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
const normalize = (v) => {
  const length = Math.hypot(...v);
  return v.map((n) => n / length);
};
function hash(x, y, z = 0) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 - 61);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smoothNoise(x, z, seed) {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const s = (t) => t * t * (3 - 2 * t);
  const u = s(x - x0), v = s(z - z0);
  const top = hash(x0, z0, seed) * (1 - u) + hash(x0 + 1, z0, seed) * u;
  const bottom = hash(x0, z0 + 1, seed) * (1 - u) + hash(x0 + 1, z0 + 1, seed) * u;
  return top * (1 - v) + bottom * v;
}

// Textures: 16x16 texels, drawn by code. null is a hole, `glow` needs no light.

function texture(paint) {
  const texels = [];
  for (let v = 0; v < 16; v++) for (let u = 0; u < 16; u++) texels.push(paint(u, v));
  return texels;
}
const speckle = (colors, seed) => {
  const palette = colors.map(hex);
  return (u, v) => palette[Math.floor(hash(u, v, seed) * palette.length)];
};
const dirt = speckle(["#866043", "#79553a", "#966c4a", "#6b4a32", "#866043"], 1);
const grass = speckle(["#6fa544", "#659a3c", "#7ab04c", "#5c8f36", "#6fa544"], 2);
const planksBase = (light, dark, line, seed) => {
  const colors = [hex(light), hex(dark), hex(line)];
  return (u, v) => {
    const board = v >> 2;
    if (v % 4 === 3) return colors[2];
    if (u === (board % 2 ? 4 : 12)) return colors[2];
    return mix(colors[0], colors[1], hash(u >> 2, v, seed) * 0.8);
  };
};
const leaves = (colors, seed, holes) => {
  const paint = speckle(colors, seed);
  return (u, v) => (hash(u, v, seed + 9) < holes ? null : paint(u, v));
};
const bark = (colors, seed) => {
  const palette = colors.map(hex);
  return (u, v) => palette[Math.floor(hash(u, v >> 2, seed) * palette.length)];
};
const rings = (light, dark, edge) => (u, v) => {
  const d = Math.max(Math.abs(u - 7.5), Math.abs(v - 7.5));
  return hex(d > 7 ? edge : Math.floor(d) % 2 ? light : dark);
};
const stone = (u, v) => mix(hex("#8a8d8f"), hex("#6f7274"), hash(u >> 1, v, 5));
const glow = (color) => Object.assign([...color], { glow: true });

const T = {
  dirt: texture(dirt),
  grassTop: texture(grass),
  grassSide: texture((u, v) => (v < 3 + Math.floor(hash(u, 0, 4) * 3) ? grass(u, v) : dirt(u, v))),
  sand: texture(speckle(["#dbcfa0", "#d3c594", "#e3d8ad", "#d8cb9b"], 6)),
  stone: texture(stone),
  cobble: texture((u, v) => {
    const edge = (u + (v >> 2) * 3) % 6 === 0 || v % 4 === 0;
    return edge ? hex("#5b5e60") : mix(hex("#8d9092"), hex("#74777a"), hash(u >> 1, v >> 1, 8));
  }),
  snow: texture(speckle(["#f4f8fa", "#eaf1f5", "#fbfdfe"], 7)),
  snowSide: texture((u, v) => (v < 6 + Math.floor(hash(u, 0, 12) * 4) ? hex("#f0f5f8") : stone(u, v))),
  oakLog: texture(bark(["#6b5231", "#594326", "#7a5f3a", "#4d3a20"], 10)),
  spruceLog: texture(bark(["#3f2a14", "#34220f", "#4a331a", "#2b1c0c"], 11)),
  logTop: texture(rings("#b8945f", "#a07f4e", "#594326")),
  oakLeaves: texture(leaves(["#4d8a2c", "#427a25", "#5a9a35", "#376a1e"], 20, 0.16)),
  spruceLeaves: texture(leaves(["#3a6240", "#305437", "#446e4a", "#28482e"], 21, 0.14)),
  oakPlanks: texture(planksBase("#b8945f", "#a07f4e", "#7d6239", 30)),
  sprucePlanks: texture(planksBase("#7d5d38", "#6a4e2e", "#4c371f", 31)),
  window: texture((u, v) =>
    u < 2 || u > 13 || v < 2 || v > 13 || u === 7 || u === 8 ? hex("#5b4326") : glow(hex("#ffd98a"))),
  pumpkin: texture((u, v) => (u % 4 === 0 ? hex("#b5640f") : mix(hex("#e08a1e"), hex("#cc7614"), hash(u, v, 32)))),
};

// Block types: [top, side, bottom]
const BLOCKS = [
  null,
  [T.grassTop, T.grassSide, T.dirt],
  [T.dirt, T.dirt, T.dirt],
  [T.sand, T.sand, T.sand],
  [T.stone, T.stone, T.stone],
  [T.snow, T.snowSide, T.stone],
  [T.logTop, T.oakLog, T.logTop],
  [T.logTop, T.spruceLog, T.logTop],
  [T.oakLeaves, T.oakLeaves, T.oakLeaves],
  [T.spruceLeaves, T.spruceLeaves, T.spruceLeaves],
  [T.oakPlanks, T.oakPlanks, T.oakPlanks],
  [T.sprucePlanks, T.sprucePlanks, T.sprucePlanks],
  [T.cobble, T.cobble, T.cobble],
  [T.window, T.window, T.window],
];
const [AIR, GRASS, DIRT, SAND, STONE, SNOW, OAK_LOG, SPRUCE_LOG, OAK_LEAVES, SPRUCE_LEAVES, OAK, SPRUCE, COBBLE, WINDOW] =
  BLOCKS.keys();

// World. x goes right, y up, z away from the camera.

const X = 112, Y = 52, Z = 104, OFFSET = 26; // OFFSET shifts x so the camera is mid-world
const WATER = 9.88;
const world = new Uint8Array(X * Y * Z);
const index = (x, y, z) => x + OFFSET + X * (y + Y * z);
const inside = (x, y, z) => x >= -OFFSET && x < X - OFFSET && y >= 0 && y < Y && z >= 0 && z < Z;
const get = (x, y, z) => (inside(x, y, z) ? world[index(x, y, z)] : AIR);
const set = (x, y, z, block) => {
  if (inside(x, y, z)) world[index(x, y, z)] = block;
};

function groundHeight(x, z) {
  const wobble = smoothNoise(x / 7, z / 7, 40) * 5 - 2.5;
  // Distance past the shore: far bank, left bank and the near right corner
  const far = z - 45 + wobble;
  const left = 13 - x + wobble - (z < 16 ? 4 : 0);
  const right = x - 47 + wobble;
  const corner = z > 8 && z < 19 ? (x - 34.4 - Math.abs(z - 12) * 0.5) * 1.5 : -9;
  const bank = Math.max(far, left, right, corner);
  if (bank < 0) return Math.max(4, Math.floor(9 + bank * 0.8));
  let height = 10 + Math.min(bank * 0.22, 4) + smoothNoise(x / 9, z / 9, 41) * 2 * clamp(bank / 6);
  // Mountains, with a valley in the middle for the sun to set in
  const ridge = clamp((z - 62) / 22) * clamp((Math.abs(x - 43) - 4) / 20);
  height += ridge * (2 + smoothNoise(x / 9, z / 9, 42) * 19 + smoothNoise(x / 4, z / 4, 43) * 7);
  return Math.floor(corner === bank ? 10 : height);
}

function spruceTree(x, y, z, height) {
  for (let i = 0; i < height; i++) set(x, y + i, z, SPRUCE_LOG);
  let radius = 0;
  for (let layer = height; layer >= 2; layer--) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (radius && Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
        if (!get(x + dx, y + layer, z + dz)) set(x + dx, y + layer, z + dz, SPRUCE_LEAVES);
      }
    }
    radius = radius >= (layer < height / 2 ? 3 : 2) ? 1 : radius + 1;
  }
}

function oakTree(x, y, z, height) {
  for (let layer = height - 3; layer <= height; layer++) {
    const radius = layer > height - 2 ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const isCorner = Math.abs(dx) === radius && Math.abs(dz) === radius;
        if (isCorner && (layer === height || hash(x + dx, z + dz, layer) < 0.5)) continue;
        set(x + dx, y + layer, z + dz, OAK_LEAVES);
      }
    }
  }
  for (let i = 0; i < height; i++) set(x, y + i, z, OAK_LOG);
}

function cabin(x, y, z) {
  for (let dx = 0; dx < 7; dx++) {
    for (let dz = 0; dz < 6; dz++) {
      for (let dy = -4; dy < 0; dy++) set(x + dx, y + dy, z + dz, COBBLE);
      for (let dy = 0; dy < 9; dy++) set(x + dx, y + dy, z + dz, AIR);
      const wall = dx === 0 || dx === 6 || dz === 0 || dz === 5;
      const post = (dx === 0 || dx === 6) && (dz === 0 || dz === 5);
      for (let dy = 0; dy < 4; dy++) if (wall) set(x + dx, y + dy, z + dz, post ? OAK_LOG : dy ? OAK : COBBLE);
    }
  }
  for (const dx of [1, 2, 4, 5]) set(x + dx, y + 2, z, WINDOW);
  set(x + 3, y, z, SPRUCE);
  set(x + 3, y + 1, z, SPRUCE);
  for (let step = 0; step < 4; step++) {
    for (let dx = -1; dx < 8; dx++) {
      for (let dz = -1 + step; dz <= 6 - step; dz++) set(x + dx, y + 4 + step, z + dz, SPRUCE);
    }
  }
}

function buildWorld() {
  for (let z = 0; z < Z; z++) {
    for (let x = -OFFSET; x < X - OFFSET; x++) {
      const height = Math.min(groundHeight(x, z), Y - 2);
      for (let y = 0; y <= height; y++) {
        let block = y < height - 3 ? STONE : DIRT;
        if (y === height) block = height < 10 ? SAND : GRASS;
        if (height > 21 && y > height - 4) block = STONE;
        if (y === height && height > 25 + hash(x, z, 44) * 3) block = SNOW;
        set(x, y, z, block);
      }
    }
  }
  for (let z = 14; z < 80; z += 1) {
    for (let x = -OFFSET + 3; x < X - OFFSET - 3; x += 1) {
      if (hash(x, z, 50) > 0.03) continue;
      const height = groundHeight(x, z);
      if (height < 10 || height > 21 || (x > 32 && z < 24)) continue;
      if (x > 38 && x < 53 && z > 38 && z < 56) continue; // room for the cabin
      if (hash(x, z, 51) < 0.6) spruceTree(x, height + 1, z, 6 + Math.floor(hash(x, z, 52) * 4));
      else oakTree(x, height + 1, z, 5 + Math.floor(hash(x, z, 52) * 2));
    }
  }
  cabin(43, 12, 47);

  // Dock posts, the deck is a box because it is half a block thick
  for (const x of [12, 16, 20, 24, 28]) {
    for (const z of [11, 13]) {
      for (let y = 3; y < 10; y++) set(x, y, z, OAK_LOG);
      box([x, 10, z], [x + 1, 10.5, z + 1], wood(OAK_LOG));
    }
  }
}

// Boxes: everything smaller than a block. paint(face, u, v) gets 0..1 across the
// face, v going down, and returns a colour. Faces: 0 x, 1 y, 2 z.

const boxes = [];
function box(from, to, paint) {
  if (typeof paint === "string") {
    const color = hex(paint);
    paint = (face, u, v, texel) => mix(color, [0, 0, 0], texel * 0.12);
  }
  boxes.push({ from, to, paint });
}
const wood = (block) => (face, u, v) => BLOCKS[block][1][(Math.floor(v * 15.99) << 4) + Math.floor(u * 15.99)];

const PLAYER = [27.6, 11, 12.3];
const ROD_START = [28.02, 11.9, 11.96];
const ROD_TIP = [31.3, 13.95, 11.9];

function addPlayer() {
  const [px, py, pz] = PLAYER;
  const P = 1.8 / 32; // one skin pixel
  // Boxes in skin pixels, facing +x
  const part = (x0, y0, z0, x1, y1, z1, paint) =>
    box([px + x0 * P, py + y0 * P, pz + z0 * P], [px + x1 * P, py + y1 * P, pz + z1 * P], paint);

  const noise = (color, seed) => {
    const base = hex(color);
    return (u, v) => mix(base, [0, 0, 0], hash(u, v, seed) * 0.14);
  };
  const skin = noise("#c99470", 60), hair = noise("#3b2618", 61), jacket = noise("#26292e", 62);
  const jeans = noise("#3a5488", 63), cap = noise("#b5322a", 64), shirt = noise("#e4e6e8", 65);
  const texel = (n, size) => Math.min(size - 1, Math.floor(n * size));
  const plain = (paint) => (face, u, v) => paint(texel(u, 8), texel(v, 8));

  // Chair
  const chair = (face, u, v) => T.sprucePlanks[(texel(v, 16) << 4) + texel(u, 16)];
  part(-5, 6.4, -6.5, 7, 8, 6.5, chair); // seat
  part(-6.5, 0, -6.5, -5, 21, 6.5, (face, u, v) => (face === 0 && v < 0.6 && texel(u, 13) % 4 === 3 ? null : chair(face, u, v)));
  for (const z of [-6.5, 5]) {
    part(5.5, 0, z, 7, 13, z + 1.5, chair);
    part(-5, 12.6, z - 0.5, 8, 14, z + 2, chair); // armrest
  }

  // Legs, bent at the knee
  for (const z of [-4.2, 0.2]) {
    part(-2, 8, z, 12, 12, z + 4, plain(jeans));
    part(8, 2.5, z, 12, 8, z + 4, plain(jeans));
    part(8, 0.6, z, 14, 3.4, z + 4, plain(shirt)); // white sneakers
    part(8, 0, z, 14.2, 0.6, z + 4, "#2b2b2b");
  }
  // Open black jacket over a white shirt
  part(-2.5, 8, -4, 2, 20, 4, (face, u, v) => {
    const column = texel(u, 8), row = texel(v, 12);
    return (face === 0 && column > 2 && column < 5 ? shirt : jacket)(column, row);
  });
  // Head with a beard
  part(-4, 20, -4, 4, 28, 4, (face, u, v) => {
    const column = texel(u, 8), row = texel(v, 8);
    if (face === 2) {
      if (row < 2 || (column < 2 && row < 6) || (column === 2 && row < 4)) return hair(column, row);
      if (row === 7 ? column > 1 : row === 6 && column > 1 && column !== 6) return hair(column, row);
      return skin(column, row);
    }
    if (face === 0) return (row < 2 || row === 7 || (row === 6 && (column < 3 || column > 4)) ? hair : skin)(column, row);
    return hair(column, row);
  });
  // Sunglasses
  part(1.4, 23, -4.3, 4.5, 25, 4.3, (face, u, v) =>
    v < 0.4 && ((face === 2 && u > 0.5 && u < 0.75) || (face === 0 && u > 0.15 && u < 0.3)) ? hex("#7f97ad") : hex("#0d0f12"));
  part(-2.5, 24.3, -4.2, 1.4, 25, 4.2, "#0d0f12");
  // Backwards cap
  part(-4.5, 26, -4.5, 4.5, 29, 4.5, plain(cap));
  part(-8.5, 26, -3.6, -4.5, 26.8, 3.6, plain(cap));

  // Arms: one holds the rod, the other rests on the chair
  const sleeve = (face, u, v) => {
    if (face === 0 || u > 0.76) return skin(texel(u, 12), texel(v, 4));
    return (texel(v, 8) === 3 ? shirt : jacket)(texel(u, 12), texel(v, 4));
  };
  part(-1, 15.5, -8, 11, 19.5, -4, sleeve);
  part(-1, 14, 4, 11, 18, 8, sleeve);
}

function addRod() {
  const steps = 70;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const at = ROD_START.map((n, axis) => n + (ROD_TIP[axis] - n) * t);
    const size = t < 0.25 ? 0.055 : 0.036;
    box(at.map((n) => n - size), at.map((n) => n + size), t < 0.25 ? "#4a3018" : "#8a5f34");
  }
}

function addDetails() {
  box([4, 10.5, 11], [29, 11, 14], (face, u, v) => {
    const across = face === 0 ? u * 3 : u * 25, down = face === 1 ? v * 3 : v * 0.5;
    return T.oakPlanks[(Math.floor((down % 1) * 15.99) << 4) + Math.floor((across % 1) * 15.99)];
  });
  // Lantern on the dock
  const frame = "#3c4248";
  box([25.7, 11, 12.3], [26.1, 11.06, 12.7], frame);
  box([25.75, 11.06, 12.35], [26.05, 11.4, 12.65], (face, u, v) =>
    u < 0.14 || u > 0.86 || face === 1 ? hex(frame) : glow(hex("#ffcf70")));
  box([25.7, 11.4, 12.3], [26.1, 11.48, 12.7], frame);
  box([25.83, 11.48, 12.43], [25.97, 11.58, 12.57], frame);
  // Barrel
  box([23.6, 11, 12.2], [24.4, 11.9, 13], (face, u, v) =>
    face === 1 ? T.logTop[(Math.floor(v * 15.99) << 4) + Math.floor(u * 15.99)]
      : (v > 0.12 && v < 0.24) || (v > 0.76 && v < 0.88) ? hex("#55595c") : wood(SPRUCE)(face, v, u));

  // Lily pads
  for (const [x, z] of [[33.1, 15.2], [34.6, 17.4], [25.2, 17.6], [33.9, 20.5], [22.4, 20.1], [28.6, 24.3], [36.5, 22.8]]) {
    box([x, WATER, z], [x + 0.9, WATER + 0.03, z + 0.9], (face, u, v) => {
      const texelU = Math.floor(u * 14), texelV = Math.floor(v * 14);
      if (texelU > 6 && Math.abs(texelV - 7) < (texelU - 6) * 0.5) return null;
      return mix(hex("#3f8a35"), hex("#2f6e29"), hash(texelU, texelV, 70));
    });
  }
  // Reeds along the near bank and grass and flowers on it
  for (let i = 0; i < 9; i++) {
    const x = 33.5 + hash(i, 1, 71) * 1.2, z = 13 + i * 0.7, height = 10.9 + hash(i, 2, 71) * 1.2;
    box([x, 8, z], [x + 0.07, height, z + 0.07], "#6a9a44");
    if (i % 2) box([x - 0.04, height - 0.1, z - 0.04], [x + 0.11, height + 0.32, z + 0.11], "#7a4f2e");
  }
  const flowers = ["#d8433a", "#f0c93a", "#e8eef0", "#5a86d8"];
  for (let i = 0; i < 46; i++) {
    const x = 35 + hash(i, 3, 72) * 5, z = 10 + hash(i, 4, 72) * 7;
    const ground = groundHeight(Math.floor(x), Math.floor(z)) + 1;
    if (ground < 11) continue;
    const height = 0.25 + hash(i, 5, 72) * 0.35;
    box([x, ground, z], [x + 0.06, ground + height, z + 0.06], "#5c9a3c");
    if (i % 3 === 0) {
      box([x - 0.07, ground + height, z - 0.07], [x + 0.13, ground + height + 0.15, z + 0.13], flowers[(i / 3) % 4]);
    }
  }
}

function addSign() {
  const digits = {
    4: ["#..#", "#..#", "####", "...#", "...#"],
    0: ["####", "#..#", "#..#", "#..#", "####"],
    1: [".##.", "..#.", "..#.", "..#.", ".###"],
  };
  const [x0, x1, y0, y1, z] = [30.6, 35, 11.7, 14.1, 14.6];
  for (const x of [x0 + 0.5, x1 - 0.75]) box([x, 5, z + 0.1], [x + 0.25, y0 + 0.2, z + 0.35], wood(OAK_LOG));
  box([x0, y0, z], [x1, y1, z + 0.25], (face, u, v) => {
    if (face === 2) {
      const column = Math.floor(u * 18) - 2, row = Math.floor(v * 9) - 2;
      const digit = digits["401"[Math.floor(column / 5)]];
      if (column >= 0 && row >= 0 && row < 5 && digit && digit[row][column % 5] === "#") return hex("#3a2413");
      if (u < 0.02 || u > 0.98 || v < 0.035 || v > 0.965) return hex("#7d6239");
    }
    const texelU = Math.floor(u * 70) & 15, texelV = Math.floor(v * 38) & 15;
    return T.oakPlanks[(texelV << 4) + texelU];
  });
}

// Light

const TIMES = {
  day: {
    sun: [-0.45, 0.62, -0.5], sunColor: [1.0, 0.96, 0.86], ambient: [0.5, 0.56, 0.64],
    zenith: "#4f8fdd", horizon: "#b7d6f2", water: "#1f5f9e", cloud: "#ffffff", disc: [0.3, 0.29], discColor: "#fffbe0",
    fog: 0.0055, lamp: 0,
  },
  evening: {
    sun: [-0.62, 0.3, -0.2], sunColor: [1.05, 0.62, 0.36], ambient: [0.42, 0.36, 0.44],
    zenith: "#4a5590", horizon: "#f5a86a", water: "#2f4470", cloud: "#f2b8a0", disc: [0.12, 0.2], discColor: "#ffe9a8",
    fog: 0.008, lamp: 0.75,
  },
  night: {
    sun: [-0.4, 0.7, -0.45], sunColor: [0.34, 0.42, 0.6], ambient: [0.2, 0.25, 0.38],
    zenith: "#070d1f", horizon: "#1b2b4c", water: "#0c1d3c", cloud: "#2c3a5c", disc: [0.3, 0.29], discColor: "#e6edf5",
    fog: 0.007, lamp: 1,
  },
};
const LAMPS = [[25.9, 11.3, 12.5, 5], [46.5, 14.3, 45.8, 8]];

// Tracing

function boxBounds() {
  const from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
  for (const item of boxes) {
    for (let axis = 0; axis < 3; axis++) {
      from[axis] = Math.min(from[axis], item.from[axis]);
      to[axis] = Math.max(to[axis], item.to[axis]);
    }
  }
  return { from, to };
}

function hitBox(item, o, d) {
  let near = 1e-4, far = Infinity, face = -1;
  for (let axis = 0; axis < 3; axis++) {
    let t0 = (item.from[axis] - o[axis]) / d[axis], t1 = (item.to[axis] - o[axis]) / d[axis];
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > near) {
      near = t0;
      face = axis;
    }
    if (t1 < far) far = t1;
    if (near > far) return null;
  }
  return face < 0 ? null : { t: near, face };
}

// Texture coordinates on a face, v pointing down
function faceUV(face, x, y, z) {
  if (face === 1) return [x, z];
  return face === 0 ? [z, 1 - y] : [x, 1 - y];
}

function traceBoxes(o, d, limit, bounds) {
  const start = o.every((n, axis) => n >= bounds.from[axis] && n <= bounds.to[axis]);
  if (!start && !hitBox(bounds, o, d)) return null;
  let best = null;
  for (const item of boxes) {
    const hit = hitBox(item, o, d);
    if (!hit || hit.t >= limit) continue;
    const point = o.map((n, axis) => n + d[axis] * hit.t);
    const local = point.map((n, axis) => clamp((n - item.from[axis]) / (item.to[axis] - item.from[axis])));
    const [u, v] = faceUV(hit.face, ...local);
    const color = item.paint(hit.face, u, v, hash(Math.floor(point[0] * 16), Math.floor(point[1] * 16), Math.floor(point[2] * 16)));
    if (!color) continue;
    limit = hit.t;
    best = { t: hit.t, face: hit.face, sign: d[hit.face] > 0 ? -1 : 1, color, point, detail: true };
  }
  return best;
}

function traceBlocks(o, d, limit) {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
  const step = d.map((n) => (n > 0 ? 1 : -1));
  const delta = d.map((n) => Math.abs(1 / n));
  const next = [x, y, z].map((n, axis) => ((step[axis] > 0 ? n + 1 - o[axis] : o[axis] - n) * delta[axis]));
  for (let i = 0; i < 400; i++) {
    const face = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
    const t = next[face];
    if (t > limit) return null;
    next[face] += delta[face];
    if (face === 0) x += step[0];
    else if (face === 1) y += step[1];
    else z += step[2];
    if (!inside(x, y, z)) {
      if ((y < 0 && step[1] < 0) || (y >= Y && step[1] > 0) || (z >= Z && step[2] > 0) || (z < 0 && step[2] < 0)) return null;
      if ((x < -OFFSET && step[0] < 0) || (x >= X - OFFSET && step[0] > 0)) return null;
      continue;
    }
    const block = world[index(x, y, z)];
    if (!block) continue;
    const point = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const [u, v] = faceUV(face, clamp(point[0] - x), clamp(point[1] - y), clamp(point[2] - z));
    const texels = BLOCKS[block][face === 1 ? (step[1] < 0 ? 0 : 2) : 1];
    const color = texels[(Math.min(15, Math.floor(v * 16)) << 4) + Math.min(15, Math.floor(u * 16))];
    if (!color) continue;
    return { t, face, sign: -step[face], color, point, block, cell: [x, y, z], uv: [u, v] };
  }
  return null;
}

function trace(o, d, limit, bounds) {
  const block = traceBlocks(o, d, limit);
  return traceBoxes(o, d, block ? block.t : limit, bounds) || block;
}

// Darkens corners the way Minecraft's smooth lighting does
function occlusion(hit) {
  if (!hit.cell) return 1;
  const side = [...hit.cell];
  side[hit.face] += hit.sign;
  const [a, b] = [0, 1, 2].filter((axis) => axis !== hit.face);
  const local = hit.point.map((n, axis) => n - hit.cell[axis]);
  const solid = (da, db) => {
    const cell = [...side];
    cell[a] += da;
    cell[b] += db;
    return get(...cell) ? 1 : 0;
  };
  const corner = (da, db) => {
    const s1 = solid(da, 0), s2 = solid(0, db);
    return 1 - (s1 && s2 ? 3 : s1 + s2 + solid(da, db)) * 0.17;
  };
  const u = clamp(local[a]), v = clamp(local[b]);
  return (corner(-1, -1) * (1 - u) + corner(1, -1) * u) * (1 - v) + (corner(-1, 1) * (1 - u) + corner(1, 1) * u) * v;
}

function sky(d, time, reflected) {
  let color = mix(time.horizonColor, time.zenithColor, clamp(d[1] * 1.7) ** 0.7);
  if (time.stars && d[1] > 0.03 && !reflected) {
    const cx = Math.floor((d[0] / d[2]) * 210), cy = Math.floor((d[1] / d[2]) * 210);
    if (hash(cx, cy, 80) < 0.006) color = mix(color, [1, 1, 1], 0.35 + hash(cx, cy, 81) * 0.6);
  }
  // Square sun or moon
  if (d[2] > 0 && !reflected) {
    const u = (d[0] / d[2] - time.disc[0]) / 0.052, v = (d[1] / d[2] - time.disc[1]) / 0.052;
    if (Math.abs(u) < 1 && Math.abs(v) < 1) {
      const crater = time.stars && hash(Math.floor((u + 1) * 4), Math.floor((v + 1) * 4), 83) < 0.25;
      color = crater ? mix(time.discRgb, [0.55, 0.6, 0.68], 0.45) : time.discRgb;
    }
  }
  // Flat block clouds
  if (d[1] > 0.02) {
    const t = 62 / d[1];
    const x = Math.floor((d[0] * t + 400) / 11), z = Math.floor((d[2] * t) / 11);
    if (smoothNoise(x / 2.6, z / 1.8, 90) > 0.62) color = mix(color, time.cloudColor, 0.82 * clamp(1.25 - t / 520));
  }
  return color;
}

function shade(hit, time, bounds) {
  if (hit.color.glow && time.lamp) return hit.color.map((n) => n * 1.05);
  const normal = [0, 0, 0];
  normal[hit.face] = hit.sign;
  const start = hit.point.map((n, axis) => n + normal[axis] * 0.002);
  const facing = normal[0] * time.sun[0] + normal[1] * time.sun[1] + normal[2] * time.sun[2];
  const lit = facing > 0 && !trace(start, time.sun, 90, bounds) ? facing : 0;
  const ambient = occlusion(hit) * [0.8, normal[1] > 0 ? 1.05 : 0.6, 0.9][hit.face];
  const light = [0, 1, 2].map((i) => time.ambient[i] * ambient + time.sunColor[i] * lit * 0.95);
  if (time.lamp) {
    for (const [x, y, z, reach] of LAMPS) {
      const to = [x - start[0], y - start[1], z - start[2]];
      const distance = Math.hypot(...to);
      if (distance > reach) continue;
      const strength = time.lamp * (1 - distance / reach) ** 1.5 * (0.55 + 0.45 * clamp((normal[0] * to[0] + normal[1] * to[1] + normal[2] * to[2]) / distance));
      light[0] += 1.1 * strength;
      light[1] += 0.72 * strength;
      light[2] += 0.36 * strength;
    }
  }
  return hit.color.map((n, i) => n * light[i]);
}

function fogged(color, distance, d, time) {
  const amount = 1 - Math.exp(-((Math.max(0, distance - 12) * time.fog) ** 1.4));
  return mix(color, mix(time.horizonColor, time.zenithColor, 0.12), amount);
}

function radiance(o, d, time, bounds) {
  const hit = trace(o, d, 400, bounds);
  const waterAt = d[1] < 0 ? (WATER - o[1]) / d[1] : Infinity;
  if (waterAt > (hit ? hit.t : 400)) {
    return hit ? fogged(shade(hit, time, bounds), hit.t, d, time) : sky(d, time);
  }
  const point = o.map((n, axis) => n + d[axis] * waterAt);
  // Blocky ripples: each quarter block of water tilts a little differently
  const cx = Math.floor(point[0] * 4), cz = Math.floor(point[2] * 4);
  const calm = 0.05 / (1 + waterAt * 0.03);
  const normal = normalize([(smoothNoise(cx / 3, cz / 1.5, 95) - 0.5) * calm, 1, (smoothNoise(cx / 3, cz / 1.5, 96) - 0.5) * calm * 1.6]);
  const dot = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2];
  const bounce = normalize([d[0] - 2 * dot * normal[0], Math.abs(d[1] - 2 * dot * normal[1]) + 1e-4, d[2] - 2 * dot * normal[2]]);
  const above = [point[0], WATER + 0.001, point[2]];
  const mirrored = trace(above, bounce, 400, bounds);
  const reflection = mirrored ? fogged(shade(mirrored, time, bounds), mirrored.t + waterAt, bounce, time) : sky(bounce, time, true);

  const depth = hit ? hit.t - waterAt : 20;
  const tint = time.waterColor.map((n) => n * (0.92 + 0.16 * hash(cx, cz, 97)));
  const below = hit ? mix(shade(hit, time, bounds), tint, clamp(0.45 + depth * 0.11)) : tint;
  const fresnel = clamp(0.1 + 0.9 * (1 - Math.abs(dot)) ** 3.2, 0, 0.85);
  return fogged(mix(below, reflection, fresnel), waterAt, d, time);
}

// Camera

const CAMERA = { at: [30.0, 12.9, 6.4], pitch: -0.1, zoom: 1 / Math.tan(0.45) };
function project([x, y, z]) {
  const [dx, dy, dz] = [x - CAMERA.at[0], y - CAMERA.at[1], z - CAMERA.at[2]];
  const c = Math.cos(CAMERA.pitch), s = Math.sin(CAMERA.pitch);
  const depth = dz * c + dy * s, up = dy * c - dz * s;
  return [0.5 + ((dx / depth) * CAMERA.zoom * 9) / 16 / 2, 0.5 - ((up / depth) * CAMERA.zoom) / 2];
}

// The bobber floats a bit further out, straight below the rod tip on screen
const BOBBER_DEPTH = 13.4;
function bobberPosition() {
  const [tipX] = project(ROD_TIP);
  let low = 25, high = 40;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (project([middle, WATER, BOBBER_DEPTH])[0] < tipX) low = middle;
    else high = middle;
  }
  return [low, WATER, BOBBER_DEPTH];
}

function writeImage(file, width, height, channels, pixels) {
  execFileSync("convert", ["-size", `${width}x${height}`, "-depth", "8", `${channels === 4 ? "rgba" : "rgb"}:-`, "-quality", "88", path.join(OUT, file)], { input: pixels });
}

function render(file, timeName, width = 1280, height = 720) {
  const time = { ...TIMES[timeName] };
  time.sun = normalize(time.sun);
  for (const [key, source] of [["zenithColor", "zenith"], ["horizonColor", "horizon"], ["waterColor", "water"], ["cloudColor", "cloud"], ["discRgb", "discColor"]]) {
    time[key] = hex(time[source]);
  }
  time.stars = timeName === "night";

  width = Math.round(width * SCALE);
  height = Math.round(height * SCALE);
  const bounds = boxBounds();
  const c = Math.cos(CAMERA.pitch), s = Math.sin(CAMERA.pitch);
  const pixels = Buffer.alloc(width * height * 3);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const sum = [0, 0, 0];
      for (let i = 0; i < SAMPLES * SAMPLES; i++) {
        const sx = px + ((i % SAMPLES) + 0.5) / SAMPLES, sy = py + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES;
        const right = ((sx / width) * 2 - 1) * (16 / 9), up = 1 - (sy / height) * 2;
        const d = normalize([right + 1e-7, up * c + CAMERA.zoom * s + 1e-7, CAMERA.zoom * c - up * s]);
        const color = radiance(CAMERA.at, d, time, bounds);
        for (let k = 0; k < 3; k++) sum[k] += clamp(color[k]);
      }
      for (let k = 0; k < 3; k++) pixels[(py * width + px) * 3 + k] = Math.round((sum[k] / SAMPLES ** 2) * 255);
    }
  }
  writeImage(file, width, height, 3, pixels);
}

// Isometric cubes on a transparent background, for the bobber and the icon.
// Each cube is [x, y, z, width, height, depth, paint].
function renderCubes(file, cubes, size, view) {
  const pixels = Buffer.alloc(size * size * 4);
  const forward = normalize([-1, -0.82, 1]);
  const right = normalize([1, 0, 1]);
  const up = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  const n = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < n * n; i++) {
        const a = (((px + ((i % n) + 0.5) / n) / size) * 2 - 1) * view, b = (1 - ((py + (Math.floor(i / n) + 0.5) / n) / size) * 2) * view;
        const o = [0, 1, 2].map((axis) => right[axis] * a + up[axis] * b - forward[axis] * 20);
        let best = null;
        for (const [x, y, z, w, h, l, paint] of cubes) {
          const item = { from: [x, y, z], to: [x + w, y + h, z + l] };
          const hit = hitBox(item, o, forward);
          if (!hit || (best && hit.t >= best.t)) continue;
          const local = [0, 1, 2].map((axis) => clamp((o[axis] + forward[axis] * hit.t - item.from[axis]) / (item.to[axis] - item.from[axis])));
          best = { t: hit.t, color: paint(hit.face, ...faceUV(hit.face, ...local)), shade: [0.62, 1, 0.82][hit.face] };
        }
        if (!best) continue;
        for (let k = 0; k < 3; k++) sum[k] += best.color[k] * best.shade;
        sum[3] += 1;
      }
      const at = (py * size + px) * 4;
      if (sum[3]) for (let k = 0; k < 3; k++) pixels[at + k] = Math.round((sum[k] / sum[3]) * 255);
      pixels[at + 3] = Math.round((sum[3] / (n * n)) * 255);
    }
  }
  writeImage(file, size, size, 4, pixels);
}

const solid = (color) => () => hex(color);
const bobberCubes = (x, y, z, size) => [
  [x, y, z, size, size * 0.5, size, solid("#f4f4f4")],
  [x, y + size * 0.5, z, size, size * 0.5, size, solid("#d8392b")],
  [x + size * 0.36, y + size, z + size * 0.36, size * 0.28, size * 0.3, size * 0.28, solid("#3a3f44")],
];

const IMAGES = {
  "lake-day": () => render("lake-day.webp", "day"),
  "lake-evening": () => render("lake-evening.webp", "evening"),
  "lake-night": () => render("lake-night.webp", "night"),
  banner: () => {
    // Line and bobber are part of the picture here
    const [x, y, z] = bobberPosition();
    box([x - 0.12, y - 0.1, z - 0.12], [x + 0.12, y + 0.04, z + 0.12], "#f4f4f4");
    box([x - 0.12, y + 0.04, z - 0.12], [x + 0.12, y + 0.18, z + 0.12], "#d8392b");
    for (let i = 0; i < 60; i++) {
      const at = [0, 1, 2].map((axis) => ROD_TIP[axis] + ([x, y + 0.18, z][axis] - ROD_TIP[axis]) * (i / 60));
      box([at[0] - 0.008, at[1] - 0.04, at[2] - 0.02], [at[0] + 0.008, at[1] + 0.04, at[2] + 0.02], "#ffffff");
    }
    render("banner.jpg", "day");
  },
  401: () => {
    addSign();
    render("401.webp", "evening", 960, 540);
  },
  bobber: () => renderCubes("bobber.png", bobberCubes(-0.5, -0.65, -0.5, 1), 64, 1),
  icon: () => {
    const water = (face, u, v) => mix(hex("#3f86d6"), hex("#2f6fbd"), hash(Math.floor(u * 8), Math.floor(v * 8), 99));
    const grassBlock = (face, u, v) => BLOCKS[GRASS][face === 1 ? 0 : 1][(Math.floor(v * 7.99) << 5) + Math.floor(u * 7.99) * 2];
    renderCubes("icon.png", [
      [-1, -1.2, -1, 2, 1.2, 2, (face, u, v) => (face === 1 && u > 0.14 && u < 0.86 && v > 0.14 && v < 0.86 ? water(face, u, v) : grassBlock(face, u, v))],
      ...bobberCubes(-0.45, -0.05, -0.45, 0.9),
    ], 128, 1.75);
  },
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(IMAGES);
if (names.length > 1) {
  // Each picture gets its own process, two at a time
  for (let i = 0; i < names.length; i += 2) {
    const pair = names.slice(i, i + 2).map((name) => `"${process.execPath}" "${__filename}" ${name}`);
    execFileSync("sh", ["-c", `${pair.join(" & ")} & wait`], { stdio: "inherit" });
  }
} else {
  buildWorld();
  addPlayer();
  addRod();
  addDetails();
  if (names[0] === "lake-day") {
    const percent = (point) => project(point).map((n) => `${(n * 100).toFixed(1)}%`).join(", ");
    console.log(`rod tip at ${percent(ROD_TIP)}, bobber at ${percent(bobberPosition())}`);
  }
  IMAGES[names[0]]();
}
