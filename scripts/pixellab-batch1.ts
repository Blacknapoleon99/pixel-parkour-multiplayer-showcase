import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

type Base64Image = {
  type?: 'base64';
  base64: string;
};

type PixellabImageResponse = {
  image: Base64Image;
};

type PixellabAnimationResponse = {
  images: Base64Image[];
};

type AssetDefinition = {
  id: string;
  description: string;
  outputFileName: string;
  direction: 'east' | 'west';
  outline: 'single color outline' | 'selective outline' | 'lineless';
  shading: 'flat shading' | 'basic shading' | 'medium shading' | 'detailed shading';
  detail: 'low detail' | 'medium detail' | 'highly detailed';
  stillSeed: number;
  animationSeed: number;
  segments: string[];
};

const rootDir = process.cwd();
const generatedDir = path.join(rootDir, 'generated', 'pixellab');
const batchDir = path.join(generatedDir, 'batch1');
const pythonStitchScript = path.join(rootDir, 'scripts', 'stitch_spritesheet.py');

const apiKey = process.env.PIXELLAB_API_KEY?.trim();
if (!apiKey) {
  throw new Error('PIXELLAB_API_KEY is required to generate batch 1 assets.');
}

const assetDefinitions: AssetDefinition[] = [
  {
    id: 'trump-starshot',
    outputFileName: 'trump-starshot-sheet.png',
    description: 'Pixel art character sprite, fictional American commander inspired by a bold presidential action hero, older man, swept blond hair, stern expression, navy business suit, white shirt, bright red tie, strong side-view silhouette, compact retro action-game proportions, clean 2D pixel sprite, highly readable shapes, strong contrast, detailed but not noisy, transparent background',
    direction: 'west',
    outline: 'single color outline',
    shading: 'medium shading',
    detail: 'highly detailed',
    stillSeed: 13711,
    animationSeed: 13711,
    segments: [
      'Create a connected 4-frame pixel animation segment with idle breathing and ready stance, subtle body motion, strong silhouette readability, retro action-game style.',
      'Create a connected 4-frame pixel walking cycle segment, readable footwork, slight jacket and tie motion, compact retro action-game style.',
      'Create a connected 4-frame pixel attack segment where he shoots a star projectile from the hand or weapon line, with a clear release frame and recoil recovery, snappy and readable retro action-game style.',
      'Create a connected 4-frame pixel combat recovery segment with hurt reaction, ready stance return, and controlled reset pose, readable retro action-game style.',
    ],
  },
  {
    id: 'venezuela-warning-barricade',
    outputFileName: 'venezuela-warning-barricade-sheet.png',
    description: 'Pixel art environment obstacle sprite for a 2D side-scrolling military platformer, checkpoint warning barricade with dark steel panels, red warning light, hazard stripe trim, strong readable side-view silhouette, clean retro military style, detailed but not noisy, transparent background',
    direction: 'east',
    outline: 'single color outline',
    shading: 'medium shading',
    detail: 'medium detail',
    stillSeed: 20417,
    animationSeed: 20417,
    segments: [
      'Create a connected 4-frame pixel environment segment showing a subtle idle vibration loop, compact and readable for a military obstacle.',
      'Create a connected 4-frame pixel environment segment showing a warning light blink cycle, clear red signal timing, retro military platformer style.',
      'Create a connected 4-frame pixel environment segment showing a hazard-ready pulse and energized alert state, compact and readable.',
      'Create a connected 4-frame pixel environment segment showing a reset and return-to-idle loop, non-character-like and game-ready.',
    ],
  },
  {
    id: 'greenland-ice-trap',
    outputFileName: 'greenland-ice-trap-sheet.png',
    description: 'Pixel art environment hazard sprite for a 2D side-scrolling arctic platformer, floor-mounted ice shard trap with blue-white frozen metal housing, jagged ice crystals, strong readable side-view silhouette, clean retro pixel style, detailed but not noisy, transparent background',
    direction: 'east',
    outline: 'single color outline',
    shading: 'medium shading',
    detail: 'highly detailed',
    stillSeed: 31603,
    animationSeed: 31603,
    segments: [
      'Create a connected 4-frame pixel environment segment with an idle frozen trap state, cold shimmer, and compact readable silhouettes.',
      'Create a connected 4-frame pixel environment segment with a blue warning glow telegraph, building tension before the burst.',
      'Create a connected 4-frame pixel environment segment with a sharp upward ice burst and icy shard spray, punchy and readable for a trap telegraph.',
      'Create a connected 4-frame pixel environment segment with retract motion and reset back into the floor housing, compact retro action-game style.',
    ],
  },
];

mkdirSync(batchDir, { recursive: true });

async function postJson<TResponse>(pathname: string, body: Record<string, unknown>): Promise<TResponse> {
  const response = await fetch(`https://api.pixellab.ai/v1${pathname}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`PixelLab ${pathname} failed (${response.status}): ${text.slice(0, 1200)}`);
  }

  return JSON.parse(text) as TResponse;
}

function writeBase64Png(filePath: string, base64: string) {
  writeFileSync(filePath, Buffer.from(base64, 'base64'));
}

function stitchFrames(frameDir: string, outputPath: string) {
  const result = spawnSync(
    'python',
    [
      pythonStitchScript,
      '--input-dir',
      frameDir,
      '--output',
      outputPath,
      '--columns',
      '4',
      '--rows',
      '4',
      '--frame-width',
      '64',
      '--frame-height',
      '64',
      '--count',
      '16',
    ],
    { stdio: 'inherit' },
  );

  if (result.status !== 0) {
    throw new Error(`Failed to stitch sprite sheet: ${outputPath}`);
  }
}

async function generateAsset(definition: AssetDefinition) {
  const assetDir = path.join(batchDir, definition.id);
  const framesDir = path.join(assetDir, 'frames');
  mkdirSync(framesDir, { recursive: true });

  const referencePath = path.join(assetDir, `${definition.id}-reference.png`);
  const outputPath = path.join(batchDir, definition.outputFileName);
  const metadataPath = path.join(assetDir, 'metadata.json');

  const still = await postJson<PixellabImageResponse>('/generate-image-pixflux', {
    description: definition.description,
    image_size: { width: 64, height: 64 },
    no_background: true,
    outline: definition.outline,
    shading: definition.shading,
    detail: definition.detail,
    view: 'side',
    direction: definition.direction,
    seed: definition.stillSeed,
  });

  writeBase64Png(referencePath, still.image.base64);

  for (let segmentIndex = 0; segmentIndex < definition.segments.length; segmentIndex += 1) {
    const action = definition.segments[segmentIndex];
    const animation = await postJson<PixellabAnimationResponse>('/animate-with-text', {
      image_size: { width: 64, height: 64 },
      description: definition.description,
      action,
      reference_image: {
        type: 'base64',
        base64: still.image.base64,
      },
      n_frames: 16,
      start_frame_index: segmentIndex * 4,
      view: 'side',
      direction: definition.direction,
      text_guidance_scale: 8,
      image_guidance_scale: 1.55,
      seed: definition.animationSeed + segmentIndex,
    });

    if (!Array.isArray(animation.images) || animation.images.length !== 4) {
      throw new Error(`Expected 4 frames for ${definition.id} segment ${segmentIndex}, got ${animation.images?.length ?? 0}.`);
    }

    animation.images.forEach((image, frameOffset) => {
      const frameIndex = segmentIndex * 4 + frameOffset;
      writeBase64Png(path.join(framesDir, `frame-${frameIndex.toString().padStart(2, '0')}.png`), image.base64);
    });
  }

  stitchFrames(framesDir, outputPath);

  writeFileSync(
    metadataPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        asset: definition.id,
        outputFileName: definition.outputFileName,
        description: definition.description,
        segments: definition.segments,
        direction: definition.direction,
        outline: definition.outline,
        shading: definition.shading,
        detail: definition.detail,
      },
      null,
      2,
    )}\n`,
  );

  return outputPath;
}

async function main() {
  for (const definition of assetDefinitions) {
    console.log(`Generating ${definition.id}...`);
    const outputPath = await generateAsset(definition);
    console.log(`Saved ${outputPath}`);
  }
}

await main();
