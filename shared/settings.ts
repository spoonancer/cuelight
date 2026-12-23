import { z } from 'zod'

/** Choices about the app itself. Anything unknown or invalid falls back to its default, so an old file never stops Cuelight opening. */
export const THEMES = { graphite: 'Graphite', midnight: 'Midnight', forest: 'Forest', plum: 'Plum', light: 'Light', system: 'System' } as const
export const ACCENTS = ['#ffbe55', '#ff8f6b', '#ff86b4', '#b79cff', '#6fb3ff', '#5fd6c0', '#9bd66a']
export const SIZES = { '1920x1080': 'Landscape 16:9', '1080x1920': 'Vertical 9:16', '1080x1080': 'Square 1:1' } as const
export const QUALITIES = { 1080: '1080p', 1440: '2K (1440p)', 2160: '4K (2160p)' } as const
const pick = <T extends string>(o: Record<T, string>, d: NoInfer<T>) => z.enum(Object.keys(o) as [T, ...T[]]).catch(d)
export const appSettingsSchema = z.object({
  theme: pick(THEMES, 'system'), accent: z.string().regex(/^#[0-9a-f]{6}$/i).catch(ACCENTS[0]),
  snap: z.boolean().catch(true), follow: z.boolean().catch(true),
  /** Where every panel is, as the docking library saves it. Empty is the standard layout. */
  layout: z.string().max(200000).catch(''),
  workspaces: z.array(z.object({ name: z.string().min(1).max(40), layout: z.string().max(200000) })).max(12).catch([]),
  /** Where each panel's own window was last. */
  popped: z.record(z.string().max(100), z.object({ left: z.number(), top: z.number(), width: z.number().min(100), height: z.number().min(100) })).catch({}),
  /** Whether floating panels can be seen through. */
  glass: z.boolean().catch(false),
  size: pick(SIZES, '1920x1080'), quality: z.union([z.literal(1080), z.literal(1440), z.literal(2160)]).catch(1080), fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).catch(60), length: z.number().min(1).max(7200).catch(30), style: z.enum(['mac', 'windows']).catch('mac'),
  exportFormat: z.enum(['mp4', 'prores']).catch('mp4'), exportHeight: z.union([z.literal(0), z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).catch(0), reveal: z.boolean().catch(false),
  /** Whether the assistant may use image generation. The Create button always can. */
  aiImages: z.boolean().catch(true),
  /** The heading and ready-made requests in an empty chat. */
  tips: z.boolean().catch(true),
  updates: z.boolean().catch(true),
  /** Whether to get beta versions. null: only if this is one. */
  betas: z.boolean().nullable().catch(null),
  /** The person's own choice of model for each local job. Empty picks the best one for this computer. */
  localWriter: z.string().max(40).catch(''), localListener: z.string().max(40).catch(''),
  /** Whether the assistants may hand small text jobs to the local model. */
  localHelp: z.boolean().catch(true),
  /** Whether the local model may be the whole assistant. Turned on only after a warning. */
  localAssistant: z.boolean().catch(false),
  /** Whether the assistants may fetch videos from links the person gives them, to study. */
  references: z.boolean().catch(true),
  /** Whether Claude may go on with paid usage credits once the plan's included usage is gone. Costs money, so only when chosen. */
  claudeCredits: z.boolean().catch(false),
  provider: z.enum(['claude', 'chatgpt', 'local', 'other']).catch('claude'),
  model: z.string().regex(/^[\w.\[\]-]{1,80}$/).catch('default'), gptModel: z.string().regex(/^[\w.-]{0,80}$/).catch(''),
  /** The thinking level picked for each model, as "claude:opus". A model that isn't here uses its own default. */
  levels: z.record(z.string().max(100), z.string().regex(/^[a-z]{1,12}$/)).catch({}),
})
export type AppSettings = z.infer<typeof appSettingsSchema>
