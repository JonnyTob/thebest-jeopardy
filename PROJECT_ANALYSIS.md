# Kaboot project analysis

**Reviewed 2026-12-18.** This is a snapshot for future development sessions, not
a live status report. Recheck the working tree, settings and tests before acting
on these findings. See the [README](./README.md) for setup and gameplay rules.

## Architecture and entry points

Kaboot is a sequential multiplayer LAN quiz, not a category-board game. One
Node.js process serves Express and Socket.IO. The server decides who buzzed
first, tracks time and scores, and advances the game. React clients render
role-specific views. TypeScript and Zod define and validate shared contracts.

| Area | Start here | Responsibility |
| --- | --- | --- |
| Startup | [index.ts](./src/server/index.ts), [settings.ts](./src/server/settings.ts) | Load configuration, quiz and server options |
| Transport | [app.ts](./src/server/app.ts) | Handle joins, reconnects, commands, ticks and broadcasts |
| Game state | [engine.ts](./src/server/engine.ts) | Arbitrate buzzes, freeze clocks, judge answers, undo scores and advance rounds |
| Shared rules | [protocol.ts](./src/shared/protocol.ts), [game.ts](./src/shared/game.ts), [playback.ts](./src/shared/playback.ts) | Define messages, scoring and playback calculations |
| Player updates | [playerSnapshot.ts](./src/server/playerSnapshot.ts), [session.tsx](./src/client/session.tsx) | Personalize phone snapshots and manage client sessions |
| Quiz data | [quizArchive.ts](./src/shared/quizArchive.ts), [storage.ts](./src/server/storage.ts), [editor.ts](./src/server/editor.ts) | Validate saved documents, load playable quizzes and manage local media |
| Screens | [React pages](./src/client/pages/) | Home `/`, host `/admin`, TV `/display`, phone `/play` |

Quiz archives, media and settings persist on disk. Players, scores and active
progress live in memory. **Restarting the server loses the live session.** Saving
editor changes does not replace the running quiz; reload it in the lobby.

## Gameplay rules worth preserving

- **Buzzer:** the first eligible buzz freezes the available points. A correct
  answer earns that value; a wrong answer costs half, rounded up, with a lockout.
- **Typed:** one final answer per player. Points are captured at submission.
   The host can judge privately or during TV review. Wrong answers lose half the
   captured points, rounded up. Blank or missing answers cost nothing.
- **Type + buzz:** submitting unlocks early buzzing. The first buzz closes typing.
  A correct buzzer winner is excluded from typed review; other submissions remain
   eligible. The winner cannot earn both awards on the same question. See the
   [scoring tests](./tests/server/typeAndBuzz.test.ts).
- Text, image, audio and video clues support synchronized presentation. The TV
  handles live playback. Question time and media position can differ, especially
  during an audio cue or after a correct buzz.

## Player snapshots and scale

In [app.ts](./src/server/app.ts), `broadcast()` separates host, display and phone
updates. [playerSnapshotFactory()](./src/server/playerSnapshot.ts) builds lookup
tables once per broadcast, then returns each phone its own player record, rank,
submission status and lockout rather than the full roster. It also removes Wi-Fi
details and individual review content. Typed submissions target the submitting
player's phones while hosts and displays still receive updates. Routine clock
ticks need not send new snapshots to every phone.

The [loopback benchmark](./script/benchmarkPlayerSnapshots.ts) supports 50, 100
and 300 simulated phones. It was not run in this review. Measure latency, CPU and
bandwidth on the intended host and Wi-Fi before relying on the configured capacity.

## Configuration observed

[settings.json](./settings.json) selected quiz **100003**, allowed **80 players**
and set `requireAdminPasscode` to `false`. Anyone who can reach that server can
control the quiz. Enable authentication before hosting with untrusted participants.
The app uses plain HTTP and is intended for a trusted private LAN.

| Archive | Total questions | Enabled |
| --- | ---: | ---: |
| [100001](./quizzes/100001/quiz.json) | 11 | 3 |
| [100002](./quizzes/100002/quiz.json) | 2 | 2 |
| [100003](./quizzes/100003/quiz.json) | 6 | 6 |

## Validation baseline

On Node.js 24.22.1 and npm 11.19.1, `npm run typecheck` passed and `npm test`
passed **269 of 271 tests**. Both failures reproduced in isolation:

1. [Audio resume timing](./tests/server/app.test.ts#L113): expected 7,000 ms
   remaining, observed 7,365.71 ms. The measured pre-clue beep lasts 365.71 ms,
   matching the engine's media offset. Disable the cue in this test if it only
   checks resume behavior, and cover cue timing separately.
2. [Sample quiz coverage](./tests/server/sampleQuiz.test.ts#L18): no enabled
   text/buzzer example. The editable archive 100001 no longer matches the README
   catalog. Use a dedicated test fixture rather than overwriting user quiz data.

The production build, browser playback and real-device LAN behavior were not
verified in this review.

## Recommended next steps

1. Resolve the two test failures, rerun the suite and type checks, then verify
   the production build. See [validation instructions](./README.md#validation).
2. Rehearse Type + buzz, reconnects, review, undo and TV audio on the actual
   devices. Check the 80-player target under realistic network load.
3. Reconcile [outstanding tasks](./TO-DO.md) with implemented behavior. Verify
   buzzer sounds and the reported numeric editor issue where clearing leaves zero.
4. Consider active-session recovery if losing scores during a restart is
   unacceptable. Keep any recovery format separate from saved quiz documents.