/** Runtime-tunable settings: interaction scoring weights and prompt A/B variants. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export const DEFAULT_CONFIG = {
  scoring: {
    labels: ["positive", "negative", "unfinished"],
    weights: { positive: 1, negative: -1, unfinished: -0.1 },
    question:
      "Оцени качество этого диалога поддержки провайдера: помог ли ответ, решился ли вопрос, было ли завершено обращение",
    criteria: {
      positive: "Пользователь получил ответ и остался доволен",
      negative: "Пользователь недоволен, ответ не помог или был неверным",
      unfinished: "Разговор оборвался и вопрос остался открытым",
    },
  },
  ab: {
    enabled: true,
    variants: {
      A: { weight: 1, promptSuffix: "" },
      B: {
        weight: 1,
        promptSuffix:
          "Стиль этого хода: сначала коротко подтверди, что понял пользователя одной фразой, затем сразу переходи к делу.",
      },
    },
  },
};

let config = structuredClone(DEFAULT_CONFIG);

const merge = (base, patch) => {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = key in out ? merge(out[key], value) : value;
  }
  return out;
};

export function getConfig() {
  return config;
}

export function updateConfig(patch) {
  config = merge(config, patch ?? {});
  return config;
}

export async function loadConfig(file) {
  try {
    config = merge(structuredClone(DEFAULT_CONFIG), JSON.parse(await readFile(file, "utf8")));
  } catch {
    config = structuredClone(DEFAULT_CONFIG);
  }
  return config;
}

export async function saveConfig(file) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** Stable A/B bucket per user, weighted by the configured variant weights. */
export function pickVariant(uid) {
  const ab = config.ab;
  if (!ab?.enabled) return null;
  const entries = Object.entries(ab.variants ?? {}).filter(([, value]) => Number(value?.weight ?? 0) > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, [, value]) => sum + Number(value.weight), 0);
  let hash = 2166136261;
  for (const char of String(uid)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  let point = (hash >>> 0) % total;
  for (const [name, value] of entries) {
    point -= Number(value.weight);
    if (point < 0) return name;
  }
  return entries[0][0];
}

export function variantPrompt(variant) {
  return config.ab?.variants?.[variant]?.promptSuffix ?? "";
}

/** Desirability of an interaction: weights applied to the classifier's probabilities. */
export function scoreOf(probabilities) {
  const weights = config.scoring?.weights ?? {};
  return Object.entries(probabilities ?? {}).reduce(
    (sum, [label, probability]) => sum + Number(weights[label] ?? 0) * Number(probability ?? 0),
    0,
  );
}
