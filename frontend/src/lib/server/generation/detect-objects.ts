// Objects of an image, for Commenter's hover selection (2026-12-11, owner,
// after Flow's Nano Banana 3 editor: « quand tu survoles une image, tu peux
// sélectionner des éléments … on va appliquer cette fonction-là dans
// RenderPro »).
//
// The image goes to Kie's file store, then to Gemini Flash through Kie's
// OpenAI-style chat route (the only AI key production has is KIE_API_KEY).
// Gemini answers each object's name and its box as [ymin, xmin, ymax, xmax]
// on a 0–1000 grid — its native box format — which this file turns into
// percentages of the image. No credit is charged to the user: one detection
// costs Kie about a hundredth of a credit.
import 'server-only';
import { z } from 'zod';
import { uploadToKie } from './engines/kie';

/** Tried in order: Kie pauses a channel now and then (2026-12-11: 3.8
 *  Flash answered 503 channel_paused), so the next model takes over. */
export const DETECT_MODEL_URLS = [
  ...(process.env.KIE_VISION_URL ? [process.env.KIE_VISION_URL] : []),
  'https://api.kie.ai/gemini-3-8-flash-openai/v1/chat/completions',
  'https://api.kie.ai/gemini-3-7-flash-openai/v1/chat/completions',
  'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions',
  'https://api.kie.ai/gemini-3.1-pro/v1/chat/completions',
];
export const MAX_OBJECTS = 24;
const TIMEOUT_MS = 80_000;
/** One model gets this long before the next one is tried. */
const MODEL_TIMEOUT_MS = 25_000;

export interface DetectedObject {
  label: string;
  /** Box in % of the image, from the top-left. */
  x: number;
  y: number;
  width: number;
  height: number;
}

const RawObject = z.object({
  label: z.string().trim().min(1).max(60),
  box_2d: z.tuple([z.number(), z.number(), z.number(), z.number()]),
});

export function detectPrompt(locale: 'fr' | 'en'): string {
  const lang = locale === 'fr' ? 'French' : 'English';
  return [
    'You are an object detector for architectural renders and interior photographs.',
    `List the distinct visible objects and building elements a designer may want to edit (at most ${MAX_OBJECTS}):`,
    'for example the building, roof, facade cladding, windows, door, terrace, trees, plants, lawn, path, wall, car, people, sofa, table, chairs, rug, lamp, staircase, sky.',
    'Skip tiny or unreadable items. Do not list the same object twice.',
    `Answer ONLY with a JSON array, no prose: [{"label": "<1 to 3 words in ${lang}, lowercase>", "box_2d": [ymin, xmin, ymax, xmax]}]`,
    'with box_2d normalized to 0-1000 on the image height and width.',
  ].join('\n');
}

/** Reads the model's answer: the first JSON array in it, each box checked. */
export function parseObjects(content: string): DetectedObject[] {
  const start = content.indexOf('[');
  const end = content.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(content.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: DetectedObject[] = [];
  for (const item of raw) {
    const parsed = RawObject.safeParse(item);
    if (!parsed.success) continue;
    const clamp = (v: number) => Math.max(0, Math.min(1000, v));
    const [y0, x0, y1, x1] = parsed.data.box_2d.map(clamp) as [number, number, number, number];
    const top = Math.min(y0, y1) / 10;
    const left = Math.min(x0, x1) / 10;
    const height = Math.abs(y1 - y0) / 10;
    const width = Math.abs(x1 - x0) / 10;
    // A box under 1 % of a side cannot be pointed at; one covering the whole
    // frame would swallow every hover.
    if (width < 1 || height < 1 || width * height > 9_500) continue;
    out.push({
      label: parsed.data.label.toLowerCase(),
      x: round(left),
      y: round(top),
      width: round(width),
      height: round(height),
    });
    if (out.length >= MAX_OBJECTS) break;
  }
  return out;
}

const round = (n: number) => Math.round(n * 10) / 10;

interface ChatBody {
  code?: number;
  msg?: string;
  choices?: { message?: { content?: string | null } }[];
}

export class DetectError extends Error {
  constructor(
    message: string,
    public readonly code: number | null,
  ) {
    super(message);
    this.name = 'DetectError';
  }
}

export async function detectObjects(
  image: { buffer: Buffer; mimeType: string },
  locale: 'fr' | 'en',
): Promise<DetectedObject[]> {
  const key = process.env.KIE_API_KEY;
  if (!key) throw new DetectError('KIE_API_KEY missing', null);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const url = await uploadToKie(key, image.buffer, image.mimeType, signal);
  const payload = JSON.stringify({
    stream: false,
    reasoning_effort: 'low',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: detectPrompt(locale) },
          { type: 'image_url', image_url: { url } },
        ],
      },
    ],
  });
  let last = new DetectError('detect: no model answered', null);
  for (const endpoint of DETECT_MODEL_URLS) {
    if (signal.aborted) break;
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: payload,
        signal: AbortSignal.any([signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]),
      });
    } catch (err) {
      last = new DetectError(`detect: ${String(err)}`, null);
      continue;
    }
    const data = (await res.json().catch(() => null)) as ChatBody | null;
    // Kie answers its errors with HTTP 200 and its own code.
    if (!res.ok || (typeof data?.code === 'number' && data.code !== 200)) {
      last = new DetectError(`detect: ${data?.msg ?? res.statusText}`, data?.code ?? res.status);
      continue;
    }
    return parseObjects(data?.choices?.[0]?.message?.content ?? '');
  }
  throw last;
}
