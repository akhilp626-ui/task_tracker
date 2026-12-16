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

async function decompose({ apiKey, model, task }) {
  if (!apiKey) throw new Error('NO_KEY');
  const client = new Anthropic({ apiKey });
  const details = [
    `Title: ${task.title}`,
    task.notes ? `Notes: ${task.notes}` : '',
    task.ticket && task.ticket.number ? `Ticket: ${task.ticket.number}${task.ticket.description ? ' — ' + task.ticket.description : ''}` : '',
    (task.subtasks || []).length ? `Existing steps: ${task.subtasks.map((s) => s.title).join(', ')}` : '',
  ].filter(Boolean).join('\n');
  const response = await client.beta.messages.create({
    model: model || 'claude-opus-5-5',
    max_tokens: 600,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: 'Break the task into 3 to 6 concise, actionable subtasks (plain text, one step per line, no bullets or numbers). Also estimate total minutes on the last line as ESTIMATE: <number>.',
    messages: [{ role: 'user', content: details }],
  });
  const txt = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  const estMatch = txt.match(/ESTIMATE:\s*(\d+)/i);
  const steps = txt.split('\n').map((l) => l.replace(/^[\s•*\-\d.)]+/, '').trim()).filter((l) => l && !/^ESTIMATE:/i.test(l)).slice(0, 6);
  return { steps, estimateMinutes: estMatch ? Number(estMatch[1]) : null };
}

async function draftUpdate({ apiKey, model, task, minutes, notes }) {
  if (!apiKey) throw new Error('NO_KEY');
  const client = new Anthropic({ apiKey });
  const details = [
    `Task: ${task.title}`,
    `Status: ${task.status}${task.waitingOn ? ' (waiting on: ' + task.waitingOn + ')' : ''}`,
    task.ticket && task.ticket.number ? `Ticket: ${task.ticket.number} (${task.ticket.system || 'Client'}) [${task.ticket.status || ''}]` : '',
    task.ticket && task.ticket.description ? `Description: ${task.ticket.description}` : '',
    (task.subtasks || []).length ? `Subtasks:\n${task.subtasks.map((s) => `- [${s.done ? 'x' : ' '}] ${s.title}`).join('\n')}` : '',
    minutes ? `Time logged: ${minutes} minutes` : '',
    notes ? `Notes: ${notes}` : '',
  ].filter(Boolean).join('\n');
  const response = await client.beta.messages.create({
    model: model || 'claude-opus-5-5',
    max_tokens: 500,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: 'Write a concise, polite, client-ready status update email/message based strictly on the provided task details. Keep it under 120 words, plain text.',
    messages: [{ role: 'user', content: details }],
  });
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

module.exports = { chat, decompose, draftUpdate };
