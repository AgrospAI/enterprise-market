import type { LlmTool } from './_llm'

/** Tools that prepare an action: their result is an intent, not an action. */
export const INTENT_TOOLS: readonly string[] = [
  'prepare_compute_job',
  'prepare_download'
]

/**
 * Gives the position the user shared from their browser, or asks the chat to
 * show the button to share it (see src/@utils/chat/location.ts).
 */
export const LOCATION_TOOL = 'get_user_location'

/** From a point to the SIGPAC codes of the parcel there, with FEGA's public service. */
export const SIGPAC_TOOL = 'get_sigpac_parcel_at_point'

/**
 * The only MCP tools the chat may use. The model is offered these and nothing
 * else, and a call to any other name is refused, whatever the server lists: a
 * server in shared mode also exposes tools that act with its service wallet.
 */
export const ALLOWED_TOOLS: readonly string[] = [
  'search_assets',
  'list_my_assets',
  'get_asset',
  'get_compatible_algorithms',
  'get_compatible_datasets',
  'list_compute_environments',
  LOCATION_TOOL,
  SIGPAC_TOOL,
  ...INTENT_TOOLS
]

/** Arguments the model may not set: a raw DDO would flood its context. */
const BLOCKED_ARGUMENTS = ['includeRawDdo']

/**
 * Answered by the chat itself, not the MCP server: the browser then shows the
 * visitor the button to sign in, only when they asked for more than searching.
 */
export const SIGN_IN_TOOL = 'request_sign_in'

export const SIGN_IN_TOOL_DEFINITION: LlmTool = {
  type: 'function',
  function: {
    name: SIGN_IN_TOOL,
    description:
      'Shows the user the button to connect a wallet and sign in. Call it, without asking first, when the user asks for anything that needs their wallet: to download, buy, run a Compute-to-Data job, check which algorithms run on a dataset, read job results, see their own assets, jobs or purchases, or use the place where they are now (their location, the parcel they are in).',
    parameters: { type: 'object', properties: {} }
  }
}

/**
 * Answered by the chat itself. The first round of a message must call a tool,
 * so the model cannot answer from memory: it answered "how many datasets are
 * there?" with "10" (there were 397) without searching. This tool is its way
 * out when the catalogue really has nothing to add. Choosing it is a decision
 * the model has to make, not a default it slips into, and the answer that
 * follows has no tool results to name or count assets from.
 */
export const NO_LOOKUP_TOOL = 'answer_without_catalogue'

export const NO_LOOKUP_TOOL_DEFINITION: LlmTool = {
  type: 'function',
  function: {
    name: NO_LOOKUP_TOOL,
    description:
      'Call this instead of a catalogue tool only when the answer needs nothing from the catalogue: a greeting or thanks, what a word of the market means, how the market works in general, job results the user sent, or a question you must ask the user before anything can be looked up (for example which parcel they mean). Anything about which assets exist, how many there are, their prices, contents, dates or publishers, or the user’s own things, needs a catalogue tool instead.',
    parameters: { type: 'object', properties: {} }
  }
}

/**
 * Answered by the chat itself: the request has nothing to do with the market.
 * Asked "give a solution for the leetcode problem twosum" after another
 * message, the model had to search, found nothing, and then wrote the code
 * anyway. When the model picks this tool the server writes the answer, a fixed
 * sentence, so nothing of the request is answered.
 */
export const OUT_OF_SCOPE_TOOL = 'out_of_scope'

export const OUT_OF_SCOPE_LANGUAGES = [
  'es',
  'ca',
  'en',
  'de',
  'zh',
  'other'
] as const
export type OutOfScopeLanguage = (typeof OUT_OF_SCOPE_LANGUAGES)[number]

export const OUT_OF_SCOPE_TOOL_DEFINITION: LlmTool = {
  type: 'function',
  function: {
    name: OUT_OF_SCOPE_TOOL,
    description:
      'Call this, and no other tool, when the message asks for something that has nothing to do with the AgrospAI market: programming or code, homework, exercises or quizzes, language or vocabulary practice, translations, recipes, finance, investments or the stock market, health, law, general knowledge, other products or companies, or writing texts. The chat then tells the user what it can help with, and you write nothing. Do not call it for greetings or thanks, for anything about the market, its catalogue, its assets, wallets, signing in, prices or Compute-to-Data, or for an agri-food topic a dataset could cover (for example NDVI, SIGPAC, irrigation or livestock): search the catalogue for those.',
    parameters: {
      type: 'object',
      properties: {
        language: {
          type: 'string',
          enum: [...OUT_OF_SCOPE_LANGUAGES],
          description: "The language of the user's message"
        }
      },
      required: ['language']
    }
  }
}

/** The whole answer to a request outside the market, in the user's language. */
export const OUT_OF_SCOPE_ANSWERS: Record<OutOfScopeLanguage, string> = {
  es: 'Solo puedo ayudarte con el market de AgrospAI: buscar datasets, algoritmos y servicios del catálogo, ver sus precios y cómo se usan, descargarlos o lanzar trabajos Compute-to-Data. ¿Busco algo en el catálogo?',
  ca: "Només et puc ajudar amb el market d'AgrospAI: cercar datasets, algoritmes i serveis del catàleg, veure'n els preus i com s'utilitzen, descarregar-los o llançar treballs Compute-to-Data. Vols que cerqui alguna cosa al catàleg?",
  en: 'I can only help with the AgrospAI market: finding datasets, algorithms and services in the catalogue, their prices and how they are used, downloading them or running Compute-to-Data jobs. Shall I search the catalogue for something?',
  de: 'Ich kann nur beim AgrospAI-Markt helfen: Datensätze, Algorithmen und Dienste im Katalog finden, ihre Preise und Nutzung sehen, sie herunterladen oder Compute-to-Data-Jobs starten. Soll ich etwas im Katalog suchen?',
  zh: '我只能协助 AgrospAI 市场相关事宜：在目录中查找数据集、算法和服务，查看价格与用法，下载它们或运行 Compute-to-Data 任务。需要我在目录中搜索吗？',
  other:
    'I can only help with the AgrospAI market: finding datasets, algorithms and services in the catalogue, their prices and how they are used, downloading them or running Compute-to-Data jobs. Shall I search the catalogue for something?'
}

/** The answer for a call to out_of_scope, from its arguments. */
export function outOfScopeAnswer(args: string): string {
  let language: unknown
  try {
    ;({ language } = JSON.parse(args || '{}') as { language?: unknown })
  } catch {
    language = undefined
  }
  return OUT_OF_SCOPE_ANSWERS[
    OUT_OF_SCOPE_LANGUAGES.includes(language as OutOfScopeLanguage)
      ? (language as OutOfScopeLanguage)
      : 'other'
  ]
}

/** What the model reads when it asked for out_of_scope beside other tools. */
export const OUT_OF_SCOPE_RESULT = `This part of the request is outside the AgrospAI market: do not answer it, not even partly. Answer only the part about the market.`

/** What the model reads after choosing to answer without the catalogue. */
export const NO_LOOKUP_RESULT = `Nothing was looked up for this message. Answer without naming, counting, pricing or describing any asset. If the answer needs any of that, call a catalogue tool now.`

/**
 * Answered by the chat, not the MCP server: search_assets for the assets the
 * signed-in wallet published. The address comes from the session, never from
 * the model, so a user only lists their own.
 */
export const MY_ASSETS_TOOL = 'list_my_assets'

export const MY_ASSETS_TOOL_DEFINITION: LlmTool = {
  type: 'function',
  function: {
    name: MY_ASSETS_TOOL,
    description:
      "Lists the assets the user's wallet published in the market (datasets, algorithms and SaaS offerings), newest first, with the same summaries as search_assets. Its total counts the listed ones: unlisted assets are left out, while the user's profile page counts them. Call it when the user asks for their own assets or publications.",
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Optional words to narrow the list'
        },
        type: {
          type: 'string',
          enum: ['dataset', 'algorithm', 'saas'],
          description: 'Only one type of asset'
        },
        page: { type: 'integer', minimum: 1, description: 'Page, 10 per page' }
      }
    }
  }
}

/** search_assets arguments for list_my_assets: only those listed, and the session's wallet. */
export function myAssetsArguments(
  args: Record<string, unknown>,
  address: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    publisher: address,
    pageSize: 10,
    // The owner also sees the ones they disabled for now, as on their profile.
    states: ['active', 'temporarily_disabled']
  }
  if (typeof args.text === 'string' && args.text.trim())
    out.text = args.text.trim().slice(0, 200)
  if (
    args.type === 'dataset' ||
    args.type === 'algorithm' ||
    args.type === 'saas'
  )
    out.type = args.type
  if (Number.isInteger(args.page) && (args.page as number) >= 1)
    out.page = Math.min(args.page as number, 1000)
  if (!out.text) out.sort = 'published'
  return out
}

/**
 * What a visitor without a wallet session may use: searching the catalogue,
 * and asking them to sign in. Anything more needs signing in with a wallet.
 */
export const ANONYMOUS_TOOLS: readonly string[] = [
  'search_assets',
  SIGN_IN_TOOL
]

/** The tools of a request: all of them, or only searching without a session. */
export function toolsFor(isAnonymous: boolean): readonly string[] {
  return isAnonymous ? ANONYMOUS_TOOLS : ALLOWED_TOOLS
}

export function isAllowedTool(
  name: string,
  allowed: readonly string[] = ALLOWED_TOOLS
): boolean {
  return allowed.includes(name)
}

export function isIntentTool(name: string): boolean {
  return INTENT_TOOLS.includes(name)
}

/** Parses the arguments the model wrote; throws if they are not a JSON object. */
export function parseToolArguments(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw.trim() || '{}')
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Tool arguments must be a JSON object')
  }
  const args = { ...(parsed as Record<string, unknown>) }
  BLOCKED_ARGUMENTS.forEach((name) => delete args[name])
  return args
}
