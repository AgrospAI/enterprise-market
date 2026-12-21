import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { getAddress } from 'viem'
import type { ChatConfig } from './_config'
import { isAllowedTool, toolsFor } from './_tools'
import type { LlmTool } from './_llm'
import type { UserLocation } from 'src/@utils/chat/location'

const CLIENT_INFO = { name: 'agrospai-market-chat', version: '1.0.0' }
const TOOL_TIMEOUT_MS = 30_000
export const USER_ADDRESS_HEADER = 'X-AgrospAI-User-Address'
/** The position the user chose to share, read by the get_user_location tool. */
export const USER_LOCATION_HEADER = 'X-AgrospAI-User-Location'

export interface McpSession {
  tools: LlmTool[]
  /** Runs an allowed tool and returns its text; `isError` marks a tool failure. */
  callTool: (
    name: string,
    args: Record<string, unknown>
  ) => Promise<{ text: string; isError: boolean; structured?: unknown }>
  close: () => Promise<void>
}

/**
 * The headers of every MCP request: the bearer token, the verified address,
 * and the position the user shared, as JSON with the fields the server reads.
 */
export function mcpHeaders(
  token: string,
  address: string | undefined,
  location?: UserLocation
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...(address ? { [USER_ADDRESS_HEADER]: getAddress(address) } : {}),
    ...(address && location
      ? {
          [USER_LOCATION_HEADER]: JSON.stringify({
            latitude: location.latitude,
            longitude: location.longitude,
            accuracy: location.accuracy,
            timestamp: location.timestamp
          })
        }
      : {})
  }
}

/**
 * Opens a session with the MCP server for one chat request. The bearer token and
 * the verified address are set here, on the server, and neither reaches the
 * browser or the model. Without an address (a visitor who has not signed in)
 * no address is sent, and only the given tools are offered. The position is
 * only sent with an address: a visitor has no tool that reads it.
 */
export async function connectMcp(
  config: Pick<ChatConfig, 'mcpUrl' | 'mcpAuthToken'>,
  address: string | undefined,
  signal: AbortSignal,
  allowed: readonly string[] = toolsFor(!address),
  location?: UserLocation
): Promise<McpSession> {
  const transport = new StreamableHTTPClientTransport(new URL(config.mcpUrl), {
    requestInit: {
      headers: mcpHeaders(config.mcpAuthToken, address, location)
    }
  })
  const client = new Client(CLIENT_INFO)
  const requestOptions = { signal, timeout: TOOL_TIMEOUT_MS }

  try {
    await client.connect(transport, requestOptions)
    const { tools } = await client.listTools(undefined, requestOptions)

    return {
      tools: tools
        .filter((tool) => isAllowedTool(tool.name, allowed))
        .map((tool) => ({
          type: 'function' as const,
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema
          }
        })),
      callTool: async (name, args) => {
        const result = await client.callTool(
          { name, arguments: args },
          undefined,
          requestOptions
        )
        const content = Array.isArray(result.content) ? result.content : []
        return {
          text: content
            .map((item) => (item.type === 'text' ? item.text : ''))
            .join('\n'),
          isError: result.isError === true,
          structured: result.structuredContent
        }
      },
      close: () => client.close()
    }
  } catch (error) {
    await client.close().catch(() => undefined)
    throw error
  }
}
