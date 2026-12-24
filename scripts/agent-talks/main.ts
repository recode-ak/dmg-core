/**
 * Прогон разговоров агента на живой модели — платный, до 1 $:
 * `bun scripts/agent-talks/main.ts haiku|sonnet`. Ключ читает только этот файл.
 */
import { runTalks } from './run';

process.exitCode = await runTalks({
  apiKey: process.env.ANTHROPIC_API_KEY,
  name: process.argv[2],
  print: (line) => console.log(line),
});
