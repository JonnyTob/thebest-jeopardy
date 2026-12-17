import type { StartupRules } from './protocol.js';

export const defaultStartupRules: StartupRules = {
  title: 'How this quiz works',
  rules: [
    'Join on your phone. Keep the page open.',
    'Watch the TV for clues. Your phone shows what you can do.',
    'See a BUZZ button? Tap it when you know the answer. First to buzz answers aloud.',
    'A correct buzz earns the shown points. A wrong buzz loses half and locks you out.',
    'See an answer box? Submit one final answer before time runs out.',
    'Some questions let you type and buzz. Submit to buzz early, or wait until buzzing opens.',
    'The first buzz closes typing for everyone. A correct buzz gives buzzer points instead of typed points.',
    'The host judges answers. Watch the TV for results and the next clue.',
  ],
};
