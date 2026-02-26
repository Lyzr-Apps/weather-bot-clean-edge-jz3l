'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { callAIAgent, extractText } from '@/lib/aiAgent'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { WiDaySunny } from 'react-icons/wi'
import {
  BsSend,
  BsPlus,
  BsChatDots,
  BsList,
  BsX,
  BsCloudSunFill,
  BsExclamationTriangle,
  BsArrowRepeat,
  BsTrash,
} from 'react-icons/bs'
import { FiMapPin } from 'react-icons/fi'

// ---- Constants ----
const AGENT_ID = '69a09db820f2d8662ce27bbf'

// ---- Types ----
interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error'
  content: string
  timestamp: number
}

interface Conversation {
  id: string
  sessionId: string
  title: string
  messages: ChatMessage[]
  createdAt: number
}

// ---- Sample Data ----
const SAMPLE_CONVERSATIONS: Conversation[] = [
  {
    id: 'sample-1',
    sessionId: 'sample-session-1',
    title: 'Weather in Tokyo',
    createdAt: Date.now() - 3600000,
    messages: [
      {
        id: 'sm-1',
        role: 'user',
        content: "What's the weather in Tokyo?",
        timestamp: Date.now() - 3600000,
      },
      {
        id: 'sm-2',
        role: 'assistant',
        content:
          "**Tokyo, Japan - Current Weather**\n\nThe current temperature in Tokyo is **12\u00b0C (54\u00b0F)** with partly cloudy skies.\n\n- **Humidity:** 65%\n- **Wind:** 15 km/h from the northwest\n- **Visibility:** 10 km\n- **UV Index:** 3 (Moderate)\n\nExpect clear skies this afternoon with temperatures rising to around **15\u00b0C (59\u00b0F)**. A light jacket is recommended for the evening.",
        timestamp: Date.now() - 3590000,
      },
    ],
  },
  {
    id: 'sample-2',
    sessionId: 'sample-session-2',
    title: 'London forecast',
    createdAt: Date.now() - 7200000,
    messages: [
      {
        id: 'sm-3',
        role: 'user',
        content: 'Will it rain in London tomorrow?',
        timestamp: Date.now() - 7200000,
      },
      {
        id: 'sm-4',
        role: 'assistant',
        content:
          "**London, UK - Tomorrow's Forecast**\n\nYes, there is a **70% chance of rain** tomorrow in London.\n\n- **Morning:** Overcast, light drizzle expected around 8 AM\n- **Afternoon:** Moderate rainfall, **8\u00b0C (46\u00b0F)**\n- **Evening:** Rain tapering off by 7 PM\n- **Wind:** 20 km/h gusts from the southwest\n\nDon't forget your umbrella!",
        timestamp: Date.now() - 7190000,
      },
    ],
  },
  {
    id: 'sample-3',
    sessionId: 'sample-session-3',
    title: '5-day forecast NYC',
    createdAt: Date.now() - 86400000,
    messages: [
      {
        id: 'sm-5',
        role: 'user',
        content: '5-day forecast for New York',
        timestamp: Date.now() - 86400000,
      },
      {
        id: 'sm-6',
        role: 'assistant',
        content:
          "**New York City - 5-Day Forecast**\n\n**Monday:** Sunny, High 18\u00b0C / Low 10\u00b0C\n**Tuesday:** Partly cloudy, High 16\u00b0C / Low 9\u00b0C\n**Wednesday:** Rain likely, High 13\u00b0C / Low 8\u00b0C\n**Thursday:** Thunderstorms, High 14\u00b0C / Low 7\u00b0C\n**Friday:** Clearing, High 17\u00b0C / Low 11\u00b0C\n\n- **Overall trend:** A mid-week cold front brings rain and storms, clearing by Friday.\n- **Recommendation:** Carry rain gear on Wednesday and Thursday.",
        timestamp: Date.now() - 86390000,
      },
    ],
  },
]

const SUGGESTED_QUERIES = [
  "What's the weather in Tokyo?",
  'Will it rain in London tomorrow?',
  '5-day forecast for New York',
  'Current temperature in Paris',
]

// ---- Markdown Renderer ----
function formatInline(text: string) {
  const parts = text.split(/\*\*(.*?)\*\*/g)
  if (parts.length === 1) return text
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <strong key={i} className="font-semibold">
        {part}
      </strong>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  )
}

function renderMarkdown(text: string) {
  if (!text) return null
  return (
    <div className="space-y-1.5">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('### '))
          return (
            <h4 key={i} className="font-semibold text-sm mt-3 mb-1">
              {formatInline(line.slice(4))}
            </h4>
          )
        if (line.startsWith('## '))
          return (
            <h3 key={i} className="font-semibold text-base mt-3 mb-1">
              {formatInline(line.slice(3))}
            </h3>
          )
        if (line.startsWith('# '))
          return (
            <h2 key={i} className="font-bold text-lg mt-4 mb-2">
              {formatInline(line.slice(2))}
            </h2>
          )
        if (line.startsWith('- ') || line.startsWith('* '))
          return (
            <li key={i} className="ml-4 list-disc text-sm leading-relaxed">
              {formatInline(line.slice(2))}
            </li>
          )
        if (/^\d+\.\s/.test(line))
          return (
            <li key={i} className="ml-4 list-decimal text-sm leading-relaxed">
              {formatInline(line.replace(/^\d+\.\s/, ''))}
            </li>
          )
        if (!line.trim()) return <div key={i} className="h-1" />
        return (
          <p key={i} className="text-sm leading-relaxed">
            {formatInline(line)}
          </p>
        )
      })}
    </div>
  )
}

// ---- Time formatter ----
function formatTime(ts: number): string {
  const d = new Date(ts)
  const hours = d.getHours()
  const minutes = d.getMinutes()
  const ampm = hours >= 12 ? 'PM' : 'AM'
  const h = hours % 12 || 12
  const m = minutes < 10 ? '0' + minutes : minutes
  return `${h}:${m} ${ampm}`
}

function formatDate(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60000) return 'Just now'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// ---- Typing Indicator ----
function TypingIndicator() {
  return (
    <div className="flex items-start gap-3 mb-4">
      <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'linear-gradient(135deg, hsl(217 91% 50%), hsl(172 66% 45%))' }}>
        <BsCloudSunFill className="text-white text-sm" />
      </div>
      <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-white/75 backdrop-blur-md border border-white/30 shadow-sm">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '0ms' }} />
          <span className="w-2 h-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '150ms' }} />
          <span className="w-2 h-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '300ms' }} />
        </div>
      </div>
    </div>
  )
}

// ---- Welcome Screen ----
function WelcomeScreen({ onSendQuery }: { onSendQuery: (q: string) => void }) {
  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="text-center max-w-md">
        <div className="w-20 h-20 rounded-full mx-auto mb-6 flex items-center justify-center shadow-lg shadow-blue-500/20" style={{ background: 'linear-gradient(135deg, hsl(217 91% 50%), hsl(172 66% 45%))' }}>
          <WiDaySunny className="text-white text-4xl" />
        </div>
        <h2 className="text-2xl font-bold text-foreground mb-2">Welcome to WeatherWise</h2>
        <p className="text-muted-foreground mb-8">Your AI-powered weather assistant. Ask about weather conditions, forecasts, and more for any location worldwide.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SUGGESTED_QUERIES.map((query) => (
            <button
              key={query}
              onClick={() => onSendQuery(query)}
              className="text-left px-4 py-3 rounded-xl bg-white/60 backdrop-blur-sm border border-white/30 hover:bg-white/80 hover:shadow-md transition-all duration-200 text-sm text-foreground/80 hover:text-foreground"
            >
              <span className="flex items-center gap-2">
                <FiMapPin className="text-primary flex-shrink-0" />
                {query}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ---- Chat Message Bubble ----
function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end mb-4">
        <div className="max-w-[80%]">
          <div className="px-4 py-3 rounded-2xl rounded-tr-sm bg-primary text-primary-foreground shadow-md shadow-blue-500/15">
            <p className="text-sm leading-relaxed">{message.content}</p>
          </div>
          <p className="text-[10px] text-muted-foreground mt-1 text-right mr-1">{formatTime(message.timestamp)}</p>
        </div>
      </div>
    )
  }

  if (message.role === 'error') {
    return (
      <div className="flex items-start gap-3 mb-4">
        <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 bg-destructive/10">
          <BsExclamationTriangle className="text-destructive text-sm" />
        </div>
        <div className="max-w-[80%]">
          <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-destructive/5 border border-destructive/20 shadow-sm">
            <p className="text-sm text-destructive">{message.content}</p>
          </div>
          <p className="text-[10px] text-muted-foreground mt-1 ml-1">{formatTime(message.timestamp)}</p>
        </div>
      </div>
    )
  }

  // Assistant message
  return (
    <div className="flex items-start gap-3 mb-4">
      <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'linear-gradient(135deg, hsl(217 91% 50%), hsl(172 66% 45%))' }}>
        <BsCloudSunFill className="text-white text-sm" />
      </div>
      <div className="max-w-[80%]">
        <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-white/75 backdrop-blur-md border border-white/30 shadow-sm">
          {renderMarkdown(message.content)}
        </div>
        <p className="text-[10px] text-muted-foreground mt-1 ml-1">{formatTime(message.timestamp)}</p>
      </div>
    </div>
  )
}

// ---- ErrorBoundary ----
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
          <div className="text-center p-8 max-w-md">
            <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
            <p className="text-muted-foreground mb-4 text-sm">{this.state.error}</p>
            <button
              onClick={() => this.setState({ hasError: false, error: '' })}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm"
            >
              Try again
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// ---- Main Page ----
export default function Page() {
  // Stable user ID
  const userIdRef = useRef<string>('')
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    userIdRef.current = crypto.randomUUID()
    setIsReady(true)
  }, [])

  // Conversations state
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sampleData, setSampleData] = useState(false)
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)

  // Refs
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Active conversation
  const displayConversations = sampleData ? SAMPLE_CONVERSATIONS : conversations
  const activeConversation = displayConversations.find((c) => c.id === activeConversationId) ?? null

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeConversation?.messages?.length, isLoading])

  // Create new conversation
  const createNewConversation = useCallback(() => {
    if (sampleData) return
    const newConv: Conversation = {
      id: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      title: 'New Chat',
      messages: [],
      createdAt: Date.now(),
    }
    setConversations((prev) => [newConv, ...prev])
    setActiveConversationId(newConv.id)
    setSidebarOpen(false)
    setInputValue('')
  }, [sampleData])

  // Delete conversation
  const deleteConversation = useCallback(
    (convId: string) => {
      if (sampleData) return
      setConversations((prev) => prev.filter((c) => c.id !== convId))
      if (activeConversationId === convId) {
        setActiveConversationId(null)
      }
    },
    [activeConversationId, sampleData]
  )

  // Send message
  const sendMessage = useCallback(
    async (text: string) => {
      if (!text.trim() || isLoading || sampleData) return

      const message = text.trim()
      setInputValue('')

      let convId = activeConversationId

      // If no active conversation, create one
      if (!convId) {
        const newConv: Conversation = {
          id: crypto.randomUUID(),
          sessionId: crypto.randomUUID(),
          title: message.length > 40 ? message.slice(0, 40) + '...' : message,
          messages: [],
          createdAt: Date.now(),
        }
        setConversations((prev) => [newConv, ...prev])
        setActiveConversationId(newConv.id)
        convId = newConv.id
      }

      // Add user message
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: message,
        timestamp: Date.now(),
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c
          const updated = {
            ...c,
            messages: [...c.messages, userMsg],
          }
          // Update title from first user message
          if (c.messages.length === 0) {
            updated.title = message.length > 40 ? message.slice(0, 40) + '...' : message
          }
          return updated
        })
      )

      setIsLoading(true)
      setActiveAgentId(AGENT_ID)

      try {
        // Get the session_id for this conversation
        const conv = [...conversations].find((c) => c.id === convId)
        const sessionId = conv?.sessionId ?? convId ?? ''

        const result = await callAIAgent(message, AGENT_ID, {
          user_id: userIdRef.current,
          session_id: sessionId,
        })

        if (result.success) {
          const responseText = extractText(result.response)
          const assistantMsg: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: responseText || 'No response received.',
            timestamp: Date.now(),
          }

          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, messages: [...c.messages, assistantMsg] } : c))
          )
        } else {
          const errorMsg: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'error',
            content: result.error || 'Failed to get weather data. Please try again.',
            timestamp: Date.now(),
          }
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, messages: [...c.messages, errorMsg] } : c))
          )
        }
      } catch (err) {
        const errorMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'error',
          content: 'Network error. Please check your connection and try again.',
          timestamp: Date.now(),
        }
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, messages: [...c.messages, errorMsg] } : c))
        )
      } finally {
        setIsLoading(false)
        setActiveAgentId(null)
      }
    },
    [activeConversationId, conversations, isLoading, sampleData]
  )

  // Retry last failed message
  const retryMessage = useCallback(
    (convId: string) => {
      if (sampleData) return
      const conv = conversations.find((c) => c.id === convId)
      if (!conv) return
      // Find last user message
      const msgs = [...conv.messages]
      let lastUserIdx = -1
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'user') {
          lastUserIdx = i
          break
        }
      }
      if (lastUserIdx === -1) return
      const lastUserMsg = msgs[lastUserIdx].content
      // Remove error messages after the user message
      const cleaned = msgs.filter((m, idx) => idx <= lastUserIdx || m.role !== 'error')
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, messages: cleaned } : c))
      )
      // Re-send
      sendMessage(lastUserMsg)
    },
    [conversations, sendMessage, sampleData]
  )

  // Handle enter key
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        sendMessage(inputValue)
      }
    },
    [inputValue, sendMessage]
  )

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'linear-gradient(135deg, hsl(220 60% 95%) 0%, hsl(250 50% 94%) 35%, hsl(200 55% 94%) 70%, hsl(180 45% 93%) 100%)' }}>
        <div className="animate-pulse flex flex-col items-center gap-3">
          <WiDaySunny className="text-5xl text-primary" />
          <p className="text-muted-foreground text-sm">Loading WeatherWise...</p>
        </div>
      </div>
    )
  }

  const messages = activeConversation?.messages ?? []

  return (
    <ErrorBoundary>
      <div className="h-screen flex overflow-hidden" style={{ background: 'linear-gradient(135deg, hsl(220 60% 95%) 0%, hsl(250 50% 94%) 35%, hsl(200 55% 94%) 70%, hsl(180 45% 93%) 100%)' }}>
        {/* Mobile Sidebar Overlay */}
        {sidebarOpen && (
          <div className="fixed inset-0 bg-black/20 backdrop-blur-sm z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        {/* Sidebar */}
        <aside className={`fixed lg:relative z-40 lg:z-auto h-full w-[280px] flex flex-col border-r border-white/20 transition-transform duration-300 lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`} style={{ background: 'rgba(255,255,255,0.75)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}>
          {/* Sidebar Header */}
          <div className="p-5 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl flex items-center justify-center shadow-sm" style={{ background: 'linear-gradient(135deg, hsl(217 91% 50%), hsl(172 66% 45%))' }}>
                <WiDaySunny className="text-white text-xl" />
              </div>
              <div>
                <h1 className="text-base font-bold text-foreground leading-tight">WeatherWise</h1>
                <p className="text-[10px] text-muted-foreground leading-tight">AI Weather Assistant</p>
              </div>
            </div>
            <button className="lg:hidden p-1.5 rounded-lg hover:bg-black/5 transition-colors" onClick={() => setSidebarOpen(false)}>
              <BsX className="text-lg text-foreground" />
            </button>
          </div>

          <div className="px-4 mb-3">
            <Button onClick={createNewConversation} className="w-full gap-2 rounded-xl h-10 shadow-sm" disabled={sampleData}>
              <BsPlus className="text-lg" />
              New Chat
            </Button>
          </div>

          <Separator className="bg-white/30" />

          {/* Conversation List */}
          <ScrollArea className="flex-1 px-3 py-2">
            {displayConversations.length === 0 ? (
              <div className="text-center py-8">
                <BsChatDots className="text-2xl text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground/60">No conversations yet</p>
                <p className="text-[10px] text-muted-foreground/40 mt-1">Start by asking about weather</p>
              </div>
            ) : (
              <div className="space-y-1">
                {displayConversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`group relative flex items-center gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-all duration-200 ${activeConversationId === conv.id ? 'bg-primary/10 border border-primary/20 shadow-sm' : 'hover:bg-white/50 border border-transparent'}`}
                    onClick={() => {
                      setActiveConversationId(conv.id)
                      setSidebarOpen(false)
                    }}
                  >
                    <BsChatDots className={`text-sm flex-shrink-0 ${activeConversationId === conv.id ? 'text-primary' : 'text-muted-foreground/50'}`} />
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm truncate ${activeConversationId === conv.id ? 'font-medium text-foreground' : 'text-foreground/70'}`}>
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-muted-foreground/50">{formatDate(conv.createdAt)}</p>
                    </div>
                    {!sampleData && (
                      <button
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-destructive/10 transition-all"
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteConversation(conv.id)
                        }}
                      >
                        <BsTrash className="text-xs text-muted-foreground hover:text-destructive" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>

          {/* Sidebar Footer - Agent Status */}
          <div className="p-4 border-t border-white/20">
            <div className="flex items-center gap-2 mb-3">
              <Switch checked={sampleData} onCheckedChange={setSampleData} id="sample-toggle" />
              <label htmlFor="sample-toggle" className="text-xs text-muted-foreground cursor-pointer">Sample Data</label>
            </div>
            <div className="px-3 py-2.5 rounded-xl bg-white/40 border border-white/20">
              <div className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full flex-shrink-0 ${activeAgentId ? 'bg-green-500 animate-pulse' : 'bg-muted-foreground/30'}`} />
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-foreground truncate">Weather Agent</p>
                  <p className="text-[10px] text-muted-foreground truncate">Perplexity sonar-pro</p>
                </div>
                {activeAgentId && (
                  <Badge variant="secondary" className="text-[9px] px-1.5 py-0 h-4 ml-auto flex-shrink-0">Active</Badge>
                )}
              </div>
            </div>
          </div>
        </aside>

        {/* Main Chat Panel */}
        <main className="flex-1 flex flex-col min-w-0">
          {/* Header */}
          <header className="flex items-center gap-3 px-4 lg:px-6 py-3 border-b border-white/20" style={{ background: 'rgba(255,255,255,0.5)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}>
            <button className="lg:hidden p-2 rounded-lg hover:bg-black/5 transition-colors" onClick={() => setSidebarOpen(true)}>
              <BsList className="text-lg text-foreground" />
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center shadow-sm" style={{ background: 'linear-gradient(135deg, hsl(217 91% 50%), hsl(172 66% 45%))' }}>
                <WiDaySunny className="text-white text-lg" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">WeatherWise</h2>
                <p className="text-[10px] text-muted-foreground leading-tight">AI Weather Assistant</p>
              </div>
            </div>
            {isLoading && (
              <Badge variant="secondary" className="ml-auto text-[10px] px-2 py-0.5 animate-pulse">
                Thinking...
              </Badge>
            )}
          </header>

          {/* Messages Area */}
          <div className="flex-1 overflow-y-auto">
            {messages.length === 0 ? (
              <WelcomeScreen
                onSendQuery={(query) => {
                  if (sampleData) return
                  sendMessage(query)
                }}
              />
            ) : (
              <div className="max-w-3xl mx-auto px-4 lg:px-6 py-4">
                {messages.map((msg) => (
                  <React.Fragment key={msg.id}>
                    <MessageBubble message={msg} />
                    {msg.role === 'error' && activeConversationId && !sampleData && (
                      <div className="flex items-center gap-2 mb-4 ml-11">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => retryMessage(activeConversationId)}
                          className="gap-1.5 text-xs h-7 rounded-lg"
                        >
                          <BsArrowRepeat className="text-xs" />
                          Retry
                        </Button>
                      </div>
                    )}
                  </React.Fragment>
                ))}
                {isLoading && <TypingIndicator />}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Input Bar */}
          <div className="px-4 lg:px-6 pb-4 pt-2">
            <div className="max-w-3xl mx-auto">
              <div className="flex items-center gap-2 px-4 py-2.5 rounded-2xl border border-white/30 shadow-lg shadow-black/5" style={{ background: 'rgba(255,255,255,0.75)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}>
                <Input
                  ref={inputRef}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask about weather anywhere..."
                  disabled={isLoading || sampleData}
                  className="flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0 text-sm placeholder:text-muted-foreground/50 h-9"
                />
                <Button
                  onClick={() => sendMessage(inputValue)}
                  disabled={!inputValue.trim() || isLoading || sampleData}
                  size="sm"
                  className="rounded-xl h-9 w-9 p-0 flex-shrink-0 shadow-sm"
                >
                  <BsSend className="text-sm" />
                </Button>
              </div>
              <p className="text-center text-[10px] text-muted-foreground/40 mt-2">WeatherWise provides AI-generated weather information. Always verify critical weather alerts from official sources.</p>
            </div>
          </div>
        </main>
      </div>
    </ErrorBoundary>
  )
}
