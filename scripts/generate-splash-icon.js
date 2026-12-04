const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const DEFAULT_SRC = "C:/Users/Taller SK/.gemini/antigravity/brain/ced21334-e460-4160-9f8e-01d01d4a2565/sekunet_app_icon_1796415272055.jpg";

async function generateSplashAssets() {
  const srcPath = process.argv[2] || DEFAULT_SRC;
  if (!fs.existsSync(srcPath)) {
    throw new Error("Source 3D render not found: " + srcPath);
  }

  const { data } = await sharp(srcPath).resize(1024, 1024).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  // Sample average outer-corner RGB so transitions are mathematically invisible
  const cornerBg = {
    r: Math.round((data[0] + data[40] + data[1023 * 4]) / 3),
    g: Math.round((data[1] + data[41] + data[1023 * 4 + 1]) / 3),
    b: Math.round((data[2] + data[42] + data[1023 * 4 + 2]) / 3),
    alpha: 1,
  };

  const feathered = Buffer.from(data);
  const cx = 512;
  const cy = 512;

  for (let y = 0; y < 1024; y++) {
    for (let x = 0; x < 1024; x++) {
      const idx = (y * 1024 + x) * 4;
      const dx = (x - cx) / 512;
      const dy = (y - cy) / 512;
      const dist = Math.sqrt(dx * dx + dy * dy);

      let edgeAlpha = 1;
      if (dist > 0.56) {
        edgeAlpha = Math.max(0, Math.min(1, 1 - (dist - 0.56) / 0.36));
        edgeAlpha = edgeAlpha * edgeAlpha * (3 - 2 * edgeAlpha);
      }
      feathered[idx + 3] = Math.round(255 * edgeAlpha);
    }
  }

  const featheredPng = await sharp(feathered, { raw: { width: 1024, height: 1024, channels: 4 } }).png().toBuffer();

  // Soft-feathered 512x512 centerpiece for HTML/CSS 3D overlays
  await sharp(featheredPng).resize(512, 512).png().toFile(path.join(PUBLIC_DIR, "icon-splash.png"));

  const unused3d = path.join(PUBLIC_DIR, "icon-splash-3d.png");
  if (fs.existsSync(unused3d)) fs.unlinkSync(unused3d);

  const buildDarkIcon = async (size, outName) => {
    const innerSize = Math.round(size * 0.84);
    const pad = Math.round((size - innerSize) / 2);
    const inner = await sharp(featheredPng).resize(innerSize, innerSize).png().toBuffer();
    await sharp({
      create: { width: size, height: size, channels: 4, background: cornerBg }
    })
      .composite([{ input: inner, left: pad, top: pad }])
      .png()
      .toFile(path.join(PUBLIC_DIR, outName));
  };

  await buildDarkIcon(512, "icon-app-512.png");
  await buildDarkIcon(192, "icon-app-192.png");
  for (const s of [48, 72, 96, 120, 180, 192, 512]) {
    await buildDarkIcon(s, `icon-premium-${s}.png`);
  }

  // Also replace logoTienda3D.png white box version? Leave iSoTienda3D.png/logoTienda3D.png untouched unless needed,
  // or check public/logo.ico: build a multi-size PNG? Electron uses APP_ICON.

  const mobileEmblem = await sharp(featheredPng).resize(620, 620).png().toBuffer();
  await sharp({
    create: { width: 1170, height: 2532, channels: 4, background: cornerBg }
  })
    .composite([{ input: mobileEmblem, left: Math.round((1170 - 620) / 2), top: Math.round((2532 - 620) / 2 - 80) }])
    .png()
    .toFile(path.join(PUBLIC_DIR, "splash-mobile.png"));

  const deskEmblem = await sharp(featheredPng).resize(480, 480).png().toBuffer();
  await sharp({
    create: { width: 1920, height: 1080, channels: 4, background: cornerBg }
  })
    .composite([{ input: deskEmblem, left: Math.round((1920 - 480) / 2), top: Math.round((1080 - 480) / 2) }])
    .png()
    .toFile(path.join(PUBLIC_DIR, "splash-desktop.png"));

  // Android mipmaps & native splash asset
  const ANDROID_RES = path.join(__dirname, "..", "android", "app", "src", "main", "res");
  const ANDROID_ASSETS = path.join(__dirname, "..", "android", "app", "src", "main", "assets");
  const icon512 = path.join(PUBLIC_DIR, "icon-app-512.png");
  const densities = [
    ["mipmap-mdpi", 48],
    ["mipmap-hdpi", 72],
    ["mipmap-xhdpi", 96],
    ["mipmap-xxhdpi", 144],
    ["mipmap-xxxhdpi", 192],
  ];
  for (const [folder, size] of densities) {
    const dir = path.join(ANDROID_RES, folder);
    fs.mkdirSync(dir, { recursive: true });
    await sharp(icon512).resize(size, size).png().toFile(path.join(dir, "ic_launcher.png"));
    const r = Math.floor(size / 2);
    const circleSvg = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${r}" cy="${r}" r="${r}" fill="white"/></svg>`);
    await sharp(icon512)
      .resize(size, size)
      .composite([{ input: circleSvg, blend: "dest-in" }])
      .png()
      .toFile(path.join(dir, "ic_launcher_round.png"));
  }
  fs.mkdirSync(ANDROID_ASSETS, { recursive: true });
  fs.copyFileSync(icon512, path.join(ANDROID_ASSETS, "icon-app-512.png"));

  console.log("OK cornerBg:", cornerBg);
}

generateSplashAssets().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
