export const name = 'openmotion-dsh-tool-argument-recovery';

function isMalformedToolArguments(failure) {
  if (failure?.code !== 'MALFORMED_RESPONSE' || typeof failure.message !== 'string') return false;
  return failure.message === 'DeepSeek Messages stream: tool input is invalid JSON'
    || /^Tool call "[^"\r\n]+": [^\r\n]*(?:\bJSON at position\b|\bJSON input\b|\binvalid JSON\b)/i.test(failure.message);
}

export function apply(ctx) {
  const recoveredTurns = new WeakMap();
  ctx.on('agent/request-error', ({ agent, turn, failure, signal }, next) => {
    if (signal.aborted || !isMalformedToolArguments(failure)) return next();
    const session = agent.session;
    if (recoveredTurns.has(session) && recoveredTurns.get(session) === turn) return next();
    // Harness has not committed this assistant response or dispatched its tools.
    recoveredTurns.set(session, turn);
    return { kind: 'retry' };
  });
}
