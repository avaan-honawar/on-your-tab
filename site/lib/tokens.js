// Counting tokens without the model's own tokenizer.
//
// Two different questions need two different answers:
//   estimateTokens()  about how many tokens is this? Used for prices shown to people.
//   mostTokens()      how many could it possibly be? Used to hold money before a call.
// The provider's own count replaces both as soon as it arrives.

const ENCODER = new TextEncoder();

/** The size of a text in UTF-8 bytes. */
export function byteLength(text) {
  return ENCODER.encode(String(text ?? "")).length;
}

// One pass over the text: words (camelCase counts as two), digits, runs of spaces,
// line breaks, Chinese, Japanese and Korean, other scripts, then punctuation.
const PIECE = /[A-Z]?[a-z]+|[A-Z]+|\d+|[ \t]+|[\r\n]+|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]+|[^\x00-\x7f]+|[^\sA-Za-z\d]+/gu;

function tokensInPiece(piece) {
  const code = piece.charCodeAt(0);
  const length = piece.length;
  if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90)) return length <= 9 ? 1 : Math.ceil(length / 7);
  if (code >= 48 && code <= 57) return Math.ceil(length / 3);
  if (code === 32 || code === 9) return length > 1 ? 1 : 0; // a single space joins the next word
  if (code === 10 || code === 13) return 1;
  if (code > 127) {
    const asian = (code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff)
      || (code >= 0xac00 && code <= 0xd7af) || code >= 0xff00;
    return Math.ceil(length * (asian ? 1 : 0.6));
  }
  return Math.ceil(length / 2); // punctuation, often two marks to a token in JSON
}

// How far real tokenizers sit from the middle figure. Checked in tests/tokens.test.mjs
// against counts from a real tokenizer, saved in tests/fixtures/token-counts.json.
export const LOW = 0.8;
export const HIGH = 1.4;

/** About how many tokens a text is: a middle figure and a range. */
export function estimateTokens(text) {
  let middle = 0;
  for (const [piece] of String(text ?? "").matchAll(PIECE)) middle += tokensInPiece(piece);
  return { low: Math.floor(middle * LOW), middle, high: Math.ceil(middle * HIGH) };
}

// Providers wrap each message in a few marks of their own, and add a short instruction
// when tools are sent. These allowances sit on top of the text itself.
export const PER_MESSAGE = 16;
export const TOOLS_ALLOWANCE = 1000;
const PER_IMAGE = 6000;

/** Every piece of text the model will read in one message, joined for counting. */
export function messageText(message) {
  const parts = [];
  const content = message?.content;
  if (typeof content === "string") parts.push(content);
  else if (Array.isArray(content)) {
    for (const part of content) parts.push(typeof part?.text === "string" ? part.text : JSON.stringify(part ?? ""));
  }
  if (message?.name) parts.push(String(message.name));
  if (message?.tool_call_id) parts.push(String(message.tool_call_id));
  if (message?.tool_calls) parts.push(JSON.stringify(message.tool_calls));
  return parts.join("\n");
}

function linkedImages(message) {
  if (!Array.isArray(message?.content)) return 0;
  return message.content.filter((part) => part?.type === "image_url" && !/^data:/.test(part.image_url?.url || "")).length;
}

/**
 * The most tokens a message can be. Current tokenizers work on bytes, or fall back to
 * them, so a text never has more tokens than bytes. That is a true ceiling, not a guess,
 * and it is about four times the usual count for English.
 */
export function mostTokensInMessage(message) {
  return byteLength(messageText(message)) + PER_MESSAGE + linkedImages(message) * PER_IMAGE;
}

export function mostTokensInTools(tools) {
  return tools?.length ? byteLength(JSON.stringify(tools)) + TOOLS_ALLOWANCE : 0;
}

/** About how many tokens a whole chat request is. */
export function estimateRequest(body) {
  let middle = 0;
  for (const message of body?.messages || []) middle += estimateTokens(messageText(message)).middle + 4;
  if (body?.tools?.length) middle += estimateTokens(JSON.stringify(body.tools)).middle;
  return { low: Math.floor(middle * LOW), middle, high: Math.ceil(middle * HIGH) };
}
