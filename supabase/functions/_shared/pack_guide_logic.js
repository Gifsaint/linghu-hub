// Per-pack guides: tool tags and 3-step usage are public; core prompts are members-only except for free packs.
import { isUnsafePublicText, containsParent } from "./public_catalog_logic.js";

export const GUIDE_PUBLIC_FIELDS = ["slug", "tool_tags", "usage_steps"];
export const GUIDE_MEMBER_FIELDS = [...GUIDE_PUBLIC_FIELDS, "core_prompt", "prompt_hint"];

const clean = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v, n, max) => (Array.isArray(v) ? v.map((x) => clean(x, max)).filter(Boolean).slice(0, n) : []);

function promptFields(guide) {
  const prompt = typeof guide.core_prompt === "string" ? guide.core_prompt.trim() : "";
  if (!prompt) return {};
  return { core_prompt: prompt, prompt_hint: clean(guide.prompt_hint, 200) };
}

// Public view. A prompt is attached only when the pack row itself is marked free.
export async function publicGuideView(pack, guide, freePrompt, secrets = []) {
  if (!guide) return {};
  const safe = async (items) => {
    const out = [];
    for (const item of items) if (!(await isUnsafePublicText(item, secrets))) out.push(item);
    return out;
  };
  const steps = list(guide.usage_steps, 3, 160);
  const safeSteps = await safe(steps);
  const out = { tool_tags: await safe(list(guide.tool_tags, 8, 32)), usage_steps: safeSteps.length === 3 ? safeSteps : [] };
  if (pack.is_free === true && freePrompt && freePrompt.slug === pack.slug) {
    const fields = promptFields(freePrompt);
    if (fields.core_prompt) {
      const text = (fields.core_prompt + "\n" + fields.prompt_hint).normalize("NFKC");
      const lower = text.toLowerCase();
      const unsafe = /drive\s*\.\s*google|docs\s*\.\s*google|drive\.usercontent/i.test(text) ||
        secrets.some((s) => lower.includes(s.toLowerCase())) || await containsParent(text);
      if (!unsafe) Object.assign(out, fields);
    }
  }
  return out;
}

// Members-only view. Call only after membership has been verified.
export async function memberGuideView(guide) {
  if (!guide) return {};
  const steps = list(guide.usage_steps, 3, 160);
  const fields = promptFields(guide);
  const out = { tool_tags: list(guide.tool_tags, 8, 32), usage_steps: steps.length === 3 ? steps : [] };
  if (fields.core_prompt && !(await containsParent(fields.core_prompt + "\n" + fields.prompt_hint))) Object.assign(out, fields);
  return out;
}

export function guideIndex(rows) {
  return new Map((Array.isArray(rows) ? rows : []).filter((r) => r && typeof r.slug === "string").map((r) => [r.slug, r]));
}
