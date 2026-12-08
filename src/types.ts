export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

export interface GeminiContent {
  role?: string;
  parts: GeminiPart[];
}

export interface GeminiGenerationConfig {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
  candidateCount?: number;
}

export interface GeminiRequest {
  contents: GeminiContent[];
  systemInstruction?: GeminiContent;
  tools?: Array<{ functionDeclarations?: Array<Record<string, unknown>> }>;
  toolConfig?: Record<string, unknown>;
  generationConfig?: GeminiGenerationConfig;
  model?: string;
}

export interface GeminiCandidate {
  content: { parts: GeminiPart[]; role?: string };
  finishReason?: string;
  index?: number;
}

export interface GeminiResponse {
  candidates?: GeminiCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
  error?: { code?: number; message?: string; status?: string };
}

export interface OpenAIToolCall {
  id?: string;
  type?: string;
  index?: number;
  function?: { name?: string; arguments?: string };
}

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | Array<Record<string, unknown>> | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

export interface OpenAIRequest {
  model: string;
  messages: OpenAIMessage[];
  tools?: Array<{ type: string; function: Record<string, unknown> }>;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stop?: string[] | string;
  stream?: boolean;
}

export interface OpenAIChunkChoice {
  delta?: { content?: string | null; tool_calls?: OpenAIToolCall[] };
  message?: { content?: string | null; tool_calls?: OpenAIToolCall[] };
  finish_reason?: string | null;
  index?: number;
}

export interface OpenAIChunk {
  choices?: OpenAIChunkChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
  model?: string;
}
