import { NextRequest, NextResponse } from 'next/server'
import parseLLMJson from '@/lib/jsonParser'
import { wrapLlmCall } from 'arbis-llmwrap-js'

const LYZR_TASK_URL = 'https://agent-prod.studio.lyzr.ai/v3/inference/chat/task'
const LYZR_API_KEY = process.env.LYZR_API_KEY || ''

// arbis-llmwrap-js configuration from environment variables
const ARBIS_COMPANY_NAME = process.env.ARBIS_COMPANY_NAME || ''
const ARBIS_PROJECT_NAME = process.env.ARBIS_PROJECT_NAME || ''
const ARBIS_SECRET_KEY = process.env.ARBIS_SECRET_KEY || ''

// Types
interface ArtifactFile {
  file_url: string
  name: string
  format_type: string
}

interface ModuleOutputs {
  artifact_files?: ArtifactFile[]
  [key: string]: any
}

interface NormalizedAgentResponse {
  status: 'success' | 'error'
  result: Record<string, any>
  message?: string
  metadata?: {
    agent_name?: string
    timestamp?: string
    [key: string]: any
  }
}

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function normalizeResponse(parsed: any): NormalizedAgentResponse {
  if (!parsed) {
    return {
      status: 'error',
      result: {},
      message: 'Empty response from agent',
    }
  }

  if (typeof parsed === 'string') {
    return {
      status: 'success',
      result: { text: parsed },
      message: parsed,
    }
  }

  if (typeof parsed !== 'object') {
    return {
      status: 'success',
      result: { value: parsed },
      message: String(parsed),
    }
  }

  if ('status' in parsed && 'result' in parsed) {
    return {
      status: parsed.status === 'error' ? 'error' : 'success',
      result: parsed.result || {},
      message: parsed.message,
      metadata: parsed.metadata,
    }
  }

  if ('status' in parsed) {
    const { status, message, metadata, ...rest } = parsed
    return {
      status: status === 'error' ? 'error' : 'success',
      result: Object.keys(rest).length > 0 ? rest : {},
      message,
      metadata,
    }
  }

  if ('result' in parsed) {
    const r = parsed.result
    const msg = parsed.message
      ?? (typeof r === 'string' ? r : null)
      ?? (r && typeof r === 'object'
          ? (r.text ?? r.message ?? r.response ?? r.answer ?? r.summary ?? r.content)
          : null)
    return {
      status: 'success',
      result: typeof r === 'string' ? { text: r } : (r || {}),
      message: typeof msg === 'string' ? msg : undefined,
      metadata: parsed.metadata,
    }
  }

  if ('message' in parsed && typeof parsed.message === 'string') {
    return {
      status: 'success',
      result: { text: parsed.message },
      message: parsed.message,
    }
  }

  if ('response' in parsed) {
    return normalizeResponse(parsed.response)
  }

  return {
    status: 'success',
    result: parsed,
    message: undefined,
    metadata: undefined,
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Core Lyzr agent execution (submit task + poll for result)
//
// This shared utility handles the full lifecycle of a Lyzr agent call:
// submit the task, poll until completion, parse and normalize the response.
// ────────────────────────────────────────────────────────────────────────────────

const POLL_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes

async function executeLyzrAgentCall(
  prompt: string,
  agentId: string,
  userId: string,
  sessionId: string,
  assets?: string[]
): Promise<{
  success: boolean
  response: NormalizedAgentResponse
  module_outputs?: ModuleOutputs
  raw_response?: string
  error?: string
}> {
  // 1. Submit task
  const payload: Record<string, any> = {
    message: prompt,
    agent_id: agentId,
    user_id: userId,
    session_id: sessionId,
  }

  if (assets && assets.length > 0) {
    payload.assets = assets
  }

  const submitRes = await fetch(LYZR_TASK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': LYZR_API_KEY,
    },
    body: JSON.stringify(payload),
  })

  if (!submitRes.ok) {
    const submitText = await submitRes.text()
    let errorMsg = `Task submit failed with status ${submitRes.status}`
    try {
      const errorData = JSON.parse(submitText)
      errorMsg = errorData?.detail || errorData?.error || errorData?.message || errorMsg
    } catch {
      try {
        const errorData = parseLLMJson(submitText)
        errorMsg = errorData?.error || errorData?.message || errorMsg
      } catch {}
    }
    return {
      success: false,
      response: { status: 'error', result: {}, message: errorMsg },
      raw_response: submitText,
      error: errorMsg,
    }
  }

  const { task_id } = await submitRes.json()

  // 2. Poll for completion with adaptive backoff
  const startTime = Date.now()
  let attempt = 0

  while (Date.now() - startTime < POLL_TIMEOUT_MS) {
    const delay = Math.min(500 * Math.pow(1.5, attempt), 4000)
    await new Promise((r) => setTimeout(r, delay))
    attempt++

    const pollRes = await fetch(`${LYZR_TASK_URL}/${task_id}`, {
      headers: {
        accept: 'application/json',
        'x-api-key': LYZR_API_KEY,
      },
    })

    if (!pollRes.ok) {
      if (pollRes.status === 404) {
        return {
          success: false,
          response: { status: 'error', result: {}, message: 'Task expired or not found' },
          error: 'Task expired or not found',
        }
      }
      continue
    }

    const task = await pollRes.json()

    if (task.status === 'processing') {
      continue
    }

    if (task.status === 'failed') {
      return {
        success: false,
        response: { status: 'error', result: {}, message: task.error || 'Agent task failed' },
        error: task.error || 'Agent task failed',
      }
    }

    // Task completed — envelope extraction + parseLLMJson + normalizeResponse
    const rawText = JSON.stringify(task.response)
    let moduleOutputs: ModuleOutputs | undefined
    let agentResponseRaw: any = rawText

    try {
      const envelope = JSON.parse(rawText)
      if (envelope && typeof envelope === 'object' && 'response' in envelope) {
        moduleOutputs = envelope.module_outputs
        agentResponseRaw = envelope.response
      }
    } catch {
      // Not standard JSON envelope — parseLLMJson will handle it
    }

    const parsed = parseLLMJson(agentResponseRaw)

    const toNormalize =
      parsed && typeof parsed === 'object' && parsed.success === false && parsed.data === null
        ? agentResponseRaw
        : parsed

    const normalized = normalizeResponse(toNormalize)

    return {
      success: true,
      response: normalized,
      module_outputs: moduleOutputs,
      raw_response: rawText,
    }
  }

  // Timed out
  return {
    success: false,
    response: { status: 'error', result: {}, message: 'Agent task timed out after 5 minutes' },
    error: 'Agent task timed out after 5 minutes',
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Agent-specific LLM call functions
//
// IMPORTANT: Each agent has its own dedicated async function that performs the
// LLM call. Each function is individually wrapped with arbis-llmwrap-js using
// a unique agentName. This ensures proper per-agent instrumentation.
//
// To add a new agent:
//   1. Define its agent ID constant
//   2. Create a context holder for per-request metadata
//   3. Create a dedicated async function: callXxxAgentLLM(prompt: string) => string
//   4. Wrap it with wrapLlmCall({ agentName: "Unique Agent Name", ... })
//   5. Register it in the agentRegistry map
// ────────────────────────────────────────────────────────────────────────────────

// ── Weather Chat Agent ──────────────────────────────────────────────────────────

const WEATHER_CHAT_AGENT_ID = '69a09db820f2d8662ce27bbf'

// Per-request context for the Weather Chat Agent (userId, sessionId, assets)
// These are set before each wrapped call since wrapLlmCall only passes a prompt string.
let _weatherAgentCtx: { userId: string; sessionId: string; assets?: string[] } = {
  userId: '',
  sessionId: '',
}

/**
 * Weather Chat Agent — dedicated LLM call function.
 *
 * This function submits the user's weather query to the Lyzr Weather Chat Agent
 * (Perplexity sonar-pro), polls for the response, and returns the final text.
 * It is wrapped with arbis-llmwrap-js for instrumentation.
 */
async function callWeatherChatAgentLLM(prompt: string): Promise<string> {
  const result = await executeLyzrAgentCall(
    prompt,
    WEATHER_CHAT_AGENT_ID,
    _weatherAgentCtx.userId,
    _weatherAgentCtx.sessionId,
    _weatherAgentCtx.assets
  )

  if (!result.success) {
    throw new Error(result.error || 'Weather Chat Agent call failed')
  }

  // Extract text from the normalized response
  const resp = result.response
  const text =
    resp.message ||
    resp.result?.text ||
    resp.result?.response ||
    resp.result?.message ||
    resp.result?.answer ||
    resp.result?.content ||
    (Object.keys(resp.result).length > 0 ? JSON.stringify(resp.result) : 'No response')

  return typeof text === 'string' ? text : JSON.stringify(text)
}

/**
 * Wrapped Weather Chat Agent function — instrumented with arbis-llmwrap-js.
 * The wrapper tracks each call with the unique agent name "Weather Chat Agent".
 */
const wrappedWeatherChatAgentLLM = wrapLlmCall({
  companyName: ARBIS_COMPANY_NAME,
  projectName: ARBIS_PROJECT_NAME,
  agentName: 'Weather Chat Agent',
  secretKey: ARBIS_SECRET_KEY,
  promptArg: 'prompt',
  maxTries: 3,
})(callWeatherChatAgentLLM)

// ────────────────────────────────────────────────────────────────────────────────
// Agent Registry
//
// Maps agent_id → { setContext, wrappedFn, executeFull }
// Each registered agent uses its wrapped LLM function for instrumented calls.
// Unregistered agents fall back to the legacy submit+poll flow.
// ────────────────────────────────────────────────────────────────────────────────

interface RegisteredAgent {
  setContext: (ctx: { userId: string; sessionId: string; assets?: string[] }) => void
  wrappedFn: (prompt: string) => Promise<string>
}

const agentRegistry: Record<string, RegisteredAgent> = {
  [WEATHER_CHAT_AGENT_ID]: {
    setContext: (ctx) => {
      _weatherAgentCtx = ctx
    },
    wrappedFn: wrappedWeatherChatAgentLLM,
  },
  // ── Add more agents here ──
  // [ANOTHER_AGENT_ID]: {
  //   setContext: (ctx) => { _anotherAgentCtx = ctx },
  //   wrappedFn: wrappedAnotherAgentLLM,
  // },
}

// ────────────────────────────────────────────────────────────────────────────────
// POST /api/agent — Main API Route Handler
//
// For registered agents: uses the wrapped LLM function (server-side submit+poll+return)
// For unregistered agents: falls back to legacy submit (returns task_id for client polling)
// For poll requests: proxies the poll to Lyzr API
// ────────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    if (!LYZR_API_KEY) {
      return NextResponse.json(
        {
          success: false,
          response: { status: 'error', result: {}, message: 'LYZR_API_KEY not configured' },
          error: 'LYZR_API_KEY not configured on server',
        },
        { status: 500 }
      )
    }

    // ── Poll mode: body has task_id (for legacy/unregistered agents) ──
    if (body.task_id) {
      return pollTask(body.task_id)
    }

    // ── Submit mode: body has message + agent_id ──
    const { message, agent_id, user_id, session_id, assets } = body

    if (!message || !agent_id) {
      return NextResponse.json(
        {
          success: false,
          response: { status: 'error', result: {}, message: 'message and agent_id are required' },
          error: 'message and agent_id are required',
        },
        { status: 400 }
      )
    }

    const finalUserId =
      user_id || process.env.LYZR_USER_ID || process.env.NEXT_LYZR_USER_ID || `user-${generateUUID()}`
    const finalSessionId = session_id || `${agent_id}-${generateUUID().substring(0, 12)}`

    // Check if this agent is registered with a wrapped LLM function
    const registeredAgent = agentRegistry[agent_id]

    if (registeredAgent) {
      // ── Registered agent: use wrapped LLM call (instrumented by arbis-llmwrap-js) ──
      try {
        // Set per-request context before calling the wrapped function
        registeredAgent.setContext({
          userId: finalUserId,
          sessionId: finalSessionId,
          assets: assets,
        })

        // Call the wrapped function — arbis-llmwrap-js instruments this call
        const responseText = await registeredAgent.wrappedFn(message)

        // Normalize the text response into the standard response envelope
        const normalized = normalizeResponse(responseText)

        return NextResponse.json({
          success: true,
          status: 'completed',
          response: normalized,
          agent_id,
          user_id: finalUserId,
          session_id: finalSessionId,
          timestamp: new Date().toISOString(),
        })
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Agent call failed'
        return NextResponse.json(
          {
            success: false,
            response: { status: 'error', result: {}, message: errorMsg },
            error: errorMsg,
          },
          { status: 500 }
        )
      }
    }

    // ── Unregistered agent: fall back to legacy submit (returns task_id) ──
    return submitTask(body)
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Server error'
    return NextResponse.json(
      {
        success: false,
        response: { status: 'error', result: {}, message: errorMsg },
        error: errorMsg,
      },
      { status: 500 }
    )
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Legacy functions (for unregistered agents)
// ────────────────────────────────────────────────────────────────────────────────

/**
 * Submit a new async task to Lyzr (for agents not in the registry).
 * Returns task_id for client-side polling.
 */
async function submitTask(body: any) {
  const { message, agent_id, user_id, session_id, assets } = body

  if (!message || !agent_id) {
    return NextResponse.json(
      {
        success: false,
        response: { status: 'error', result: {}, message: 'message and agent_id are required' },
        error: 'message and agent_id are required',
      },
      { status: 400 }
    )
  }

  const finalUserId =
    user_id || process.env.LYZR_USER_ID || process.env.NEXT_LYZR_USER_ID || `user-${generateUUID()}`
  const finalSessionId = session_id || `${agent_id}-${generateUUID().substring(0, 12)}`

  const payload: Record<string, any> = {
    message,
    agent_id,
    user_id: finalUserId,
    session_id: finalSessionId,
  }

  if (assets && assets.length > 0) {
    payload.assets = assets
  }

  const submitRes = await fetch(LYZR_TASK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': LYZR_API_KEY,
    },
    body: JSON.stringify(payload),
  })

  if (!submitRes.ok) {
    const submitText = await submitRes.text()
    let errorMsg = `Task submit failed with status ${submitRes.status}`
    try {
      const errorData = JSON.parse(submitText)
      errorMsg = errorData?.detail || errorData?.error || errorData?.message || errorMsg
    } catch {
      try {
        const errorData = parseLLMJson(submitText)
        errorMsg = errorData?.error || errorData?.message || errorMsg
      } catch {}
    }
    return NextResponse.json(
      {
        success: false,
        response: { status: 'error', result: {}, message: errorMsg },
        error: errorMsg,
        raw_response: submitText,
      },
      { status: submitRes.status }
    )
  }

  const { task_id } = await submitRes.json()

  return NextResponse.json({
    task_id,
    agent_id,
    user_id: finalUserId,
    session_id: finalSessionId,
  })
}

/**
 * Poll a task by ID — single request proxy with API key
 */
async function pollTask(task_id: string) {
  const pollRes = await fetch(`${LYZR_TASK_URL}/${task_id}`, {
    headers: {
      accept: 'application/json',
      'x-api-key': LYZR_API_KEY,
    },
  })

  if (!pollRes.ok) {
    const pollText = await pollRes.text()
    const msg =
      pollRes.status === 404 ? 'Task expired or not found' : `Poll failed with status ${pollRes.status}`
    return NextResponse.json(
      {
        success: false,
        status: 'failed',
        error: msg,
        raw_response: pollText,
      },
      { status: pollRes.status }
    )
  }

  const task = await pollRes.json()

  // Still processing
  if (task.status === 'processing') {
    return NextResponse.json({ status: 'processing' })
  }

  // Task failed
  if (task.status === 'failed') {
    return NextResponse.json(
      {
        success: false,
        status: 'failed',
        response: { status: 'error', result: {}, message: task.error || 'Agent task failed' },
        error: task.error || 'Agent task failed',
      },
      { status: 500 }
    )
  }

  // Task completed — envelope extraction + parseLLMJson + normalizeResponse
  const rawText = JSON.stringify(task.response)
  let moduleOutputs: ModuleOutputs | undefined
  let agentResponseRaw: any = rawText

  try {
    const envelope = JSON.parse(rawText)
    if (envelope && typeof envelope === 'object' && 'response' in envelope) {
      moduleOutputs = envelope.module_outputs
      agentResponseRaw = envelope.response
    }
  } catch {
    // Not standard JSON envelope — parseLLMJson will handle it
  }

  const parsed = parseLLMJson(agentResponseRaw)

  const toNormalize =
    parsed && typeof parsed === 'object' && parsed.success === false && parsed.data === null
      ? agentResponseRaw
      : parsed

  const normalized = normalizeResponse(toNormalize)

  return NextResponse.json({
    success: true,
    status: 'completed',
    response: normalized,
    module_outputs: moduleOutputs,
    timestamp: new Date().toISOString(),
    raw_response: rawText,
  })
}
