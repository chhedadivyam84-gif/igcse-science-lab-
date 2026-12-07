import {
  AiRequestError,
  type AiProvider,
  type CompletionRequest,
  type ImageRequest,
} from './provider';

/**
 * Claude via Amazon Bedrock, using a Bedrock API key.
 *
 * Bedrock normally wants SigV4 request signing, which needs an AWS SDK. A
 * Bedrock API key is a bearer token instead, so this is a plain fetch and the
 * app keeps its "no vendor SDK above provider.ts" rule.
 *
 * Verified against the AWS reference (Converse / ConverseStream, December 2026):
 *   POST https://bedrock-runtime.<region>.amazonaws.com/model/<modelId>/converse
 *   Authorization: Bearer <AWS_BEARER_TOKEN_BEDROCK>
 *   { system: [{text}], messages: [{role, content:[{text}]}], inferenceConfig: {...} }
 *   -> output.message.content[0].text
 */

type ConverseContent = { text: string } | { image: { format: string; source: { bytes: string } } };

type ConverseBody = {
  system?: { text: string }[];
  messages: { role: 'user' | 'assistant'; content: ConverseContent[] }[];
  inferenceConfig?: { maxTokens?: number; temperature?: number };
};

/** Bedrock wants a short format name, not a MIME type. */
const IMAGE_FORMATS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export class BedrockProvider implements AiProvider {
  readonly id = 'bedrock';

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly region: string,
  ) {}

  private endpoint(operation: 'converse' | 'converse-stream'): string {
    return `https://bedrock-runtime.${this.region}.amazonaws.com/model/${encodeURIComponent(
      this.model,
    )}/${operation}`;
  }

  private async converse(body: ConverseBody): Promise<string> {
    let response: Response;
    try {
      response = await fetch(this.endpoint('converse'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new AiRequestError('Could not reach Amazon Bedrock.', error);
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new AiRequestError(describe(response.status, detail), detail);
    }

    const data = (await response.json()) as {
      output?: { message?: { content?: { text?: string }[] } };
      stopReason?: string;
    };

    const text = (data.output?.message?.content ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!text) {
      // A refusal or a filtered response comes back well-formed but empty, so
      // say which it was rather than returning nothing to the page.
      throw new AiRequestError(
        `Bedrock returned no text (stopReason: ${data.stopReason ?? 'unknown'}).`,
      );
    }
    return text;
  }

  async complete(request: CompletionRequest): Promise<string> {
    return this.converse(toBody(request));
  }

  /**
   * Yields the answer in one piece.
   *
   * ConverseStream replies in the AWS binary event-stream framing, which needs
   * the SDK to decode. Rather than hand-roll that framing — and risk mangling a
   * student's answer — this asks for the whole reply and emits it once. The
   * interface is satisfied and the text is right; only the typing-out effect is
   * missing.
   */
  async *stream(request: CompletionRequest): AsyncGenerator<string, void, unknown> {
    yield await this.converse(toBody(request));
  }

  async describeImage(request: ImageRequest): Promise<string> {
    const format = IMAGE_FORMATS[request.image.mediaType];
    if (!format) throw new AiRequestError(`Bedrock cannot read ${request.image.mediaType}.`);

    return this.converse({
      system: [{ text: request.system }],
      messages: [
        {
          role: 'user',
          content: [
            { image: { format, source: { bytes: request.image.base64 } } },
            { text: request.prompt },
          ],
        },
      ],
      inferenceConfig: { maxTokens: request.maxTokens ?? 1500 },
    });
  }
}

function toBody(request: CompletionRequest): ConverseBody {
  return {
    system: request.system ? [{ text: request.system }] : undefined,
    messages: request.messages.map((message) => ({
      role: message.role,
      content: [{ text: message.content }],
    })),
    inferenceConfig: {
      maxTokens: request.maxTokens ?? 2000,
      temperature: request.temperature,
    },
  };
}

function describe(status: number, detail: string): string {
  if (status === 401 || status === 403) {
    return 'Amazon Bedrock rejected the API key. Check AWS_BEARER_TOKEN_BEDROCK and that the key has Bedrock runtime access.';
  }
  if (status === 404) {
    return `Bedrock has no model by that id in this region. Check AI_MODEL and AWS_REGION.`;
  }
  if (status === 429) return 'Amazon Bedrock is rate limiting this key. Try again shortly.';
  if (status >= 500) return 'Amazon Bedrock is temporarily unavailable.';
  return `Amazon Bedrock returned ${status}. ${detail.slice(0, 200)}`;
}
