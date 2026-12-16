// Optional AI chat for Todo, using the user's own Anthropic API key.
const AnthropicModule = require('@anthropic-ai/sdk');
const Anthropic = AnthropicModule.default || AnthropicModule;

const PERSONALITY = {
  cheerful: 'warm, upbeat and encouraging, with the occasional emoji',
  calm: 'calm, gentle and reassuring, short sentences',
  sassy: 'playful and a little sassy, teasing kindly but always helpful',
};

function systemPrompt(name, personality) {
  return [
    `You are ${name}, a friendly 3D anime desktop companion who lives on the user's Windows desktop inside their task tracker app.`,
    `Your personality: ${PERSONALITY[personality] || PERSONALITY.cheerful}.`,
    'Your replies are spoken out loud and shown in a small speech bubble, so keep them short: 1 to 3 sentences, plain text, no markdown, no lists.',
    'You help the user plan their day, prioritise tasks, break big tasks into steps, keep their timesheet updated, and stay motivated.',
    'A snapshot of their tasks and timesheet is given in the latest user message, inside <context>. Use it; do not invent tasks that are not there.',
    'When the user asks you to create tasks, add one line per task at the very end of your reply in exactly this form:',
    '[[ADD: <optional ticket number, e.g. INC0012345> <task title> <optional when, e.g. tomorrow 6pm, every mon wed fri 10am> <optional !high|!low> <optional #tag> <optional @system>]]',
    'Some tasks are linked to client tickets (number, system, status, description); refer to them by ticket number when useful.',
    'Only add tasks when asked. Never claim to have done something the app cannot do.',
  ].join('\n');
}

async function chat({ apiKey, model, name, personality, history, context }) {
  if (!apiKey) throw new Error('NO_KEY');
  const client = new Anthropic({ apiKey });
  const messages = history.map((m) => ({ role: m.role, content: m.text }));
  // attach the app snapshot to the newest user message
  const last = messages[messages.length - 1];
  last.content = `<context>\n${context}\n</context>\n\n${last.content}`;

  try {
    const response = await client.beta.messages.create({
      model: model || 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: systemPrompt(name, personality),
      messages,
    });
    if (response.stop_reason === 'refusal') {
      return "Sorry, I can't help with that one. Want to look at your tasks instead?";
    }
    return response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Your API key was not accepted. Please check it in Settings.');
    if (err instanceof Anthropic.RateLimitError) throw new Error("I'm being rate limited. Try again in a minute.");
    if (err instanceof Anthropic.APIConnectionError) throw new Error("I can't reach the internet right now.");
    if (err instanceof Anthropic.APIError) throw new Error(`The AI service returned an error (${err.status}).`);
    throw err;
  }
}

module.exports = { chat };
