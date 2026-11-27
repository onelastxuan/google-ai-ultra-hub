import fs from "node:fs/promises";
import path from "node:path";

import { resolveStatePath, withStateLock } from "./store.mjs";

export const VALID_PROMPT_MODES = new Set(["video", "image"]);

export const BUILTIN_PROMPTS = [
  // ========================
  // Google Flow Video (Veo 3 / Omni)
  // ========================
  {
    id: "video_travel_vlog_golden",
    mode: "video",
    category: "travel_vlog",
    title: "Golden Hour Travel Vlog Tracking Shot",
    titleZh: "黄金时刻旅游跟拍（人物行走 + 服装动态）",
    tags: ["travel", "vlog", "walking", "golden hour", "tourism", "旅游", "出游", "纪念", "漫步", "跟拍", "穿搭", "裤子"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Ingredients",
      aspectRatio: "16:9",
      resolution: "720p",
    },
    defaultSlots: {
      subject: "the exact young East Asian woman from the reference photos, preserving her real facial features, glasses, and hairstyle",
      clothing: "her exact outfit with realistic fabric dynamics so wide-leg trousers sway, drape, and form natural shifting folds with every step",
      action: "walks naturally at a relaxed pace and turns gently toward the camera with a warm, authentic smile",
      location: "a sunlit autumn lakeside path lined with tall golden metasequoia trees mirrored in calm water",
      lighting: "warm golden hour sunlight, soft volumetric rays, natural film grain",
      camera: "smooth medium-full gimbal tracking shot, shallow depth of field, 35mm lens",
      audio: "gentle autumn breeze, soft footsteps, peaceful ambient nature sounds",
    },
    template:
      "Photorealistic cinematic travel memory video with strict facial likeness and realistic clothing physics. {{camera}} of {{subject}}, wearing {{clothing}}. {{action}} along {{location}}. {{lighting}}. Audio: {{audio}}.",
  },
  {
    id: "video_frames_portrait_live",
    mode: "video",
    category: "portrait_frames",
    title: "Frames 0-Drift Live Portrait",
    titleZh: "Frames 原图直出人像（零变脸微动态）",
    tags: ["portrait", "frames", "live photo", "face", "likeness", "人像", "正脸", "比心", "微动", "原图直出", "不换脸", "朋友圈"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Frames",
      aspectRatio: "9:16",
      resolution: "720p",
    },
    defaultSlots: {
      subject: "the exact woman in the starting frame, strictly preserving her real facial features, glasses, and outfit without altering her face",
      action: "holds a warm natural smile, blinking softly while a gentle breeze stirs her hair and clothes",
      background: "sunlit foliage and water reflections gently swaying in the background",
      camera: "subtle slow pull-back or gentle push-in, steady handheld feel, crisp focus",
      audio: "gentle breeze and quiet ambient outdoor atmosphere",
    },
    template:
      "Warm, lifelike shot starting directly from this exact frame. Preserve {{subject}}. She {{action}} as {{background}}. {{camera}}. Audio: {{audio}}.",
  },
  {
    id: "video_scenic_broll_reflection",
    mode: "video",
    category: "scenic_broll",
    title: "Scenic Landscape & Water Reflection B-Roll",
    titleZh: "风景空镜 / 水面倒影转场",
    tags: ["scenic", "landscape", "b-roll", "water", "reflection", "transition", "空镜", "风景", "桥底", "倒影", "水杉", "转场"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Frames",
      aspectRatio: "16:9",
      resolution: "720p",
    },
    defaultSlots: {
      camera: "smooth, slow forward gimbal glide",
      foreground: "from beneath a shaded bridge arch",
      scene: "out toward sunlit golden-amber autumn trees mirrored in a tranquil lake",
      motion: "gentle breeze sends soft ripples across the mirror-like water while golden leaves drift slowly",
      lighting: "warm golden-hour sunlight, crisp natural colors, 24fps film look",
      audio: "peaceful ambient nature sounds and gentle water lapping",
    },
    template:
      "Serene cinematic transition b-roll starting directly from this exact frame. {{camera}} emerging {{foreground}} {{scene}}. {{motion}}. {{lighting}}. Audio: {{audio}}.",
  },
  {
    id: "video_dramatic_dolly_in",
    mode: "video",
    category: "dramatic_dolly",
    title: "Dramatic Slow Dolly-In Close-Up",
    titleZh: "电影感缓推特写（情绪张力）",
    tags: ["dolly", "cinematic", "drama", "closeup", "emotion", "电影感", "特写", "推进", "情绪"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Text",
      aspectRatio: "16:9",
      resolution: "720p",
    },
    defaultSlots: {
      subject: "a contemplative protagonist",
      action: "looks up slowly with a quiet realization and subtle smile",
      location: "a sunlit modern glass studio at dusk",
      lighting: "soft warm rim light catching hair and shoulders, shallow depth of field",
      lens: "35mm anamorphic lens, natural 24fps film grain",
      audio: "soft ambient room tone, no background music",
    },
    template:
      "Medium close-up, slow steady dolly-in toward {{subject}}. They {{action}} in {{location}}. {{lighting}}, {{lens}}. Audio: {{audio}}.",
  },
  {
    id: "video_product_studio_orbit",
    mode: "video",
    category: "product_commercial",
    title: "Commercial Product Hero Orbit",
    titleZh: "电商产品棚拍展示",
    tags: ["product", "commercial", "ecommerce", "studio", "商品", "产品", "电商", "带货", "展示"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Frames",
      aspectRatio: "16:9",
      resolution: "720p",
    },
    defaultSlots: {
      product: "the minimalist product on display",
      surface: "a clean brushed stone and warm oak pedestal",
      lighting: "soft studio key light from the left with crisp specular highlights and gentle contact shadows",
      camera: "ultra-smooth slow 30-degree arc orbit shot, macro detail, shallow depth of field",
      audio: "clean subtle studio room tone, no music",
    },
    template:
      "High-end commercial product video of {{product}} resting on {{surface}}. {{camera}}. {{lighting}}, commercial color grading. Audio: {{audio}}.",
  },
  {
    id: "video_cyberpunk_neon_noir",
    mode: "video",
    category: "cyberpunk_noir",
    title: "Neo-Noir Rainy Night Tracking",
    titleZh: "赛博朋克 / 霓虹雨夜氛围",
    tags: ["cyberpunk", "noir", "neon", "night", "rain", "赛博朋克", "夜景", "霓虹", "雨夜", "大片"],
    recommendedSettings: {
      flowMode: "Video",
      submode: "Text",
      aspectRatio: "16:9",
      resolution: "720p",
    },
    defaultSlots: {
      subject: "a lone traveler in a dark trench coat",
      location: "a rain-slicked neon alley reflecting cyan and amber signage",
      lighting: "high-contrast chiaroscuro lighting, deep shadows, vibrant cyan and magenta rim lights",
      camera: "low-angle Steadicam tracking shot, 50mm lens, 24fps film look",
      audio: "steady night rain, distant muffled city traffic",
    },
    template:
      "{{camera}} following {{subject}} through {{location}}. {{lighting}}, wet pavement reflections, moody atmospheric haze. Audio: {{audio}}.",
  },

  // ========================
  // Google Flow Image (Nano Banana 2 / 2.1 / Pro)
  // ========================
  {
    id: "image_portrait_editorial",
    mode: "image",
    category: "portrait_editorial",
    title: "Nano Banana Cinematic Character Portrait",
    titleZh: "电影感人物写真（Nano Banana 生图）",
    tags: ["portrait", "character", "photo", "editorial", "生图", "写真", "人像", "胶片", "85mm"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "3:4",
      quality: "High",
    },
    defaultSlots: {
      subject: "a young East Asian woman with delicate rimless glasses, long dark hair, wearing a black wool coat over a rust-red knit top",
      setting: "an autumn forest trail bathed in golden late-afternoon sunlight",
      lighting: "warm dappled sunlight filtering through maple leaves with soft rim light on her hair",
      lens: "shot on an 85mm f/1.8 lens, natural skin texture, shallow depth of field, Kodak Portra film tones",
      aspectRatio: "3:4",
    },
    template:
      "Medium close-up editorial portrait of {{subject}} in {{setting}}. {{lighting}}. {{lens}}. Aspect ratio {{aspectRatio}}. Natural realism, no artificial smoothing.",
  },
  {
    id: "image_identity_swap_scene",
    mode: "image",
    category: "identity_swap_scene",
    title: "Keep Identity / Swap Scene Edit",
    titleZh: "保持本人五官穿搭 · 替换新背景",
    tags: ["edit", "swap", "background", "keep identity", "consistency", "换背景", "改图", "保持人脸", "旅拍修图"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "3:4",
      quality: "High",
    },
    defaultSlots: {
      subject: "person",
      newScene: "a tranquil golden autumn lakeside boardwalk lined with metasequoia trees under warm sunset light",
      lighting: "warm golden-hour sunlight matching direction and soft ambient contact shadows",
    },
    template:
      "Keep the {{subject}} from the uploaded reference image 100% intact (preserving exact facial structure, glasses, proportions, hairstyle, and clothing). Change only the background: replace it with {{newScene}}. Match {{lighting}} to integrate the subject seamlessly.",
  },
  {
    id: "image_multi_image_fusion",
    mode: "image",
    category: "multi_image_fusion",
    title: "Multi-Reference Character + Scene Fusion",
    titleZh: "多图融合（人物 + 场景 + 道具合成）",
    tags: ["fusion", "combine", "ingredients", "reference", "多图融合", "合成", "合照", "跨场景"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "16:9",
      quality: "High",
    },
    defaultSlots: {
      subject: "the woman from the first reference image, maintaining 100% consistency of her real facial features, glasses, and outfit",
      setting: "the sunlit scenic location shown in the second reference image",
      pose: "standing naturally near the foreground looking toward the camera with a gentle smile",
      style: "photorealistic candid travel photography, natural shadows and coherent color temperature",
    },
    template:
      "Combine elements from the provided reference images: place {{subject}} into {{setting}}, {{pose}}. {{style}}. Seamless perspective and natural lighting match.",
  },
  {
    id: "image_product_hero",
    mode: "image",
    category: "product_hero",
    title: "Commercial Product Hero Shot",
    titleZh: "高级电商商品主图（文字精准渲染）",
    tags: ["product", "ecommerce", "hero", "packaging", "商品图", "主图", "电商", "静物"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "1:1",
      quality: "High",
    },
    defaultSlots: {
      product: "a matte ceramic skincare bottle with minimalist gold lettering",
      surface: "a warm travertine stone surface beside a dried autumn leaf",
      lighting: "soft morning window light from the left casting gentle natural contact shadows",
      aspectRatio: "1:1",
    },
    template:
      "Photorealistic product hero shot of {{product}} resting on {{surface}}. {{lighting}}. Commercial studio photography style, clean uncluttered background, shallow depth of field. Aspect ratio {{aspectRatio}}. Constraints: no watermark, crisp label typography, no extra random objects.",
  },
  {
    id: "image_travel_poster",
    mode: "image",
    category: "travel_poster",
    title: "Editorial Travel Poster / Postcard",
    titleZh: "复古旅游海报 / 明信片插画",
    tags: ["poster", "illustration", "travel", "postcard", "typography", "海报", "插画", "明信片", "封面"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "9:16",
      quality: "High",
    },
    defaultSlots: {
      destination: "a serene lakeside metasequoia forest in autumn with a small blue bridge and golden reflections",
      palette: "warm amber, terracotta red, forest pine, and crisp sky blue",
      headlineText: "AUTUMN MEMORIES",
      aspectRatio: "9:16",
    },
    template:
      "A vibrant editorial vintage travel poster featuring {{destination}}. Refined mid-century print illustration style with clean shapes and a rich palette of {{palette}}. Leave generous negative space at the top featuring bold classic serif lettering reading \"{{headlineText}}\". Aspect ratio {{aspectRatio}}.",
  },
  {
    id: "image_social_cover",
    mode: "image",
    category: "social_cover",
    title: "Social Vlog Thumbnail / Cover",
    titleZh: "小红书 / B站 / Vlog 吸睛封面",
    tags: ["cover", "thumbnail", "xiaohongshu", "youtube", "vlog", "封面", "小红书", "Vlog封面", "标题"],
    recommendedSettings: {
      flowMode: "Image",
      modelFamily: "Nano Banana 2.1",
      aspectRatio: "3:4",
      quality: "High",
    },
    defaultSlots: {
      subject: "the person from the reference photo smiling warmly outdoors in autumn sunlight",
      background: "glowing golden trees and blurred lake sparkles",
      headlineText: "Autumn Walk",
      aspectRatio: "3:4",
    },
    template:
      "Bright, high-clarity lifestyle vlog cover featuring {{subject}} against {{background}}. Clean editorial layout with subtle warm film color grading and crisp hand-lettered magazine-style title \"{{headlineText}}\" placed in upper clean space without covering the face. Aspect ratio {{aspectRatio}}.",
  },
];

function resolvePromptStorePath(options = {}) {
  const { dataDir } = resolveStatePath(options);
  return {
    dataDir,
    promptsFile: path.join(dataDir, "prompts.json"),
  };
}

async function readCustomPromptsUnsafe(promptsFile) {
  try {
    const raw = await fs.readFile(promptsFile, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.prompts) ? parsed.prompts : [];
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

export async function listPrompts(filters = {}, options = {}) {
  const { promptsFile } = resolvePromptStorePath(options);
  const custom = await readCustomPromptsUnsafe(promptsFile);
  const byId = new Map();
  for (const item of BUILTIN_PROMPTS) {
    byId.set(item.id, { ...item, source: "builtin" });
  }
  for (const item of custom) {
    if (item && item.id) {
      byId.set(item.id, { ...item, source: "custom" });
    }
  }

  let all = Array.from(byId.values());
  if (filters.mode) {
    const m = String(filters.mode).toLowerCase();
    all = all.filter((p) => p.mode === m);
  }
  if (filters.category) {
    const c = String(filters.category).toLowerCase();
    all = all.filter((p) => p.category.toLowerCase() === c);
  }
  return all;
}

function scoreTemplate(item, query) {
  if (!query) {
    return item.source === "custom" ? 2 : 1;
  }
  const q = String(query).toLowerCase().trim();
  const tokens = q.split(/[\s,，、/+]+/).filter(Boolean);
  let score = item.source === "custom" ? 1 : 0;

  if (item.category.toLowerCase() === q || item.id.toLowerCase() === q) {
    score += 100;
  }
  const hay = [
    item.id,
    item.category,
    item.title,
    item.titleZh || "",
    ...(Array.isArray(item.tags) ? item.tags : []),
  ]
    .join(" ")
    .toLowerCase();

  if (hay.includes(q)) {
    score += 30;
  }
  for (const tok of tokens) {
    if (hay.includes(tok)) {
      score += 10;
    }
  }
  return score;
}

export function fillPromptTemplate(item, userSlots = {}, aspectRatioOverride = null) {
  const merged = {
    ...(item.defaultSlots || {}),
    ...(userSlots && typeof userSlots === "object" ? userSlots : {}),
  };
  if (aspectRatioOverride) {
    merged.aspectRatio = aspectRatioOverride;
  }

  const filledPrompt = String(item.template).replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_, key) => {
      if (merged[key] !== undefined && merged[key] !== null && String(merged[key]).trim() !== "") {
        return String(merged[key]).trim();
      }
      return `[${key}]`;
    }
  );

  const recommendedSettings = {
    ...(item.recommendedSettings || {}),
    ...(aspectRatioOverride ? { aspectRatio: aspectRatioOverride } : {}),
  };

  return {
    filledPrompt,
    usedSlots: merged,
    recommendedSettings,
  };
}

export async function recommendAndFillPrompt(params = {}, options = {}) {
  const mode = params.mode ? String(params.mode).toLowerCase() : null;
  if (mode && !VALID_PROMPT_MODES.has(mode)) {
    throw new Error(`Invalid mode "${params.mode}". Expected "video" or "image".`);
  }

  const all = await listPrompts({ mode }, options);
  if (all.length === 0) {
    throw new Error("No prompt templates available for the specified filter.");
  }

  const query = [params.category, params.query].filter(Boolean).join(" ").trim();
  const scored = all
    .map((item) => ({ item, score: scoreTemplate(item, query) }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0].item;
  const filled = fillPromptTemplate(best, params.slots, params.aspectRatio);

  return {
    matched: {
      id: best.id,
      mode: best.mode,
      category: best.category,
      title: best.title,
      titleZh: best.titleZh || best.title,
      source: best.source,
      tags: best.tags || [],
    },
    filledPrompt: filled.filledPrompt,
    recommendedSettings: filled.recommendedSettings,
    usedSlots: filled.usedSlots,
    alternatives: scored.slice(1, 4).map(({ item }) => ({
      id: item.id,
      mode: item.mode,
      category: item.category,
      title: item.title,
      titleZh: item.titleZh || item.title,
    })),
    availableCategories: {
      video: [...new Set(all.filter((p) => p.mode === "video").map((p) => p.category))],
      image: [...new Set(all.filter((p) => p.mode === "image").map((p) => p.category))],
    },
  };
}

export async function saveCustomPrompt(entry, options = {}) {
  if (!entry || typeof entry !== "object") {
    throw new Error("Prompt entry object is required.");
  }
  const mode = String(entry.mode || "").toLowerCase();
  if (!VALID_PROMPT_MODES.has(mode)) {
    throw new Error(`Invalid mode "${entry.mode}". Expected "video" or "image".`);
  }
  const id = String(entry.id || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_");
  if (!id) {
    throw new Error("Prompt template requires a non-empty id.");
  }
  const category = String(entry.category || "").trim();
  if (!category) {
    throw new Error("Prompt template requires a non-empty category.");
  }
  const template = String(entry.template || "").trim();
  if (!template) {
    throw new Error("Prompt template requires a non-empty template string.");
  }

  return withStateLock(async () => {
    const { dataDir, promptsFile } = resolvePromptStorePath(options);
    await fs.mkdir(dataDir, { recursive: true });
    const existing = await readCustomPromptsUnsafe(promptsFile);
    const now = new Date().toISOString();

    const normalized = {
      id,
      mode,
      category,
      title: String(entry.title || id).trim(),
      titleZh: String(entry.titleZh || entry.title || id).trim(),
      tags: Array.isArray(entry.tags)
        ? entry.tags.map((t) => String(t).trim()).filter(Boolean)
        : [],
      recommendedSettings:
        entry.recommendedSettings && typeof entry.recommendedSettings === "object"
          ? entry.recommendedSettings
          : { flowMode: mode === "image" ? "Image" : "Video" },
      defaultSlots:
        entry.defaultSlots && typeof entry.defaultSlots === "object"
          ? entry.defaultSlots
          : {},
      template,
      updatedAt: now,
    };

    const idx = existing.findIndex((p) => p.id === id);
    if (idx >= 0) {
      existing[idx] = normalized;
    } else {
      existing.push(normalized);
    }

    const tmpFile = `${promptsFile}.tmp.${process.pid}.${Date.now()}`;
    await fs.writeFile(tmpFile, `${JSON.stringify({ prompts: existing }, null, 2)}\n`, "utf8");
    await fs.rename(tmpFile, promptsFile);

    return {
      saved: true,
      prompt: { ...normalized, source: "custom" },
      promptsFile,
    };
  }, options);
}
