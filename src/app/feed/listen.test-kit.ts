/**
 * Слушает `port`; 0 — любой свободный. Названный порт, отпущенный только что,
 * мог на миг взять сосед: повторяем вслух, до 3 с.
 */
export async function listen(
  port: number,
  fetch: (request: Request) => Response | Promise<Response>,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return Bun.serve({ hostname: '127.0.0.1', port, fetch });
    } catch (error) {
      if (attempt === 30) throw error;
      console.error(`порт ${port} занят, попытка ${attempt}`);
      await Bun.sleep(100);
    }
  }
}
