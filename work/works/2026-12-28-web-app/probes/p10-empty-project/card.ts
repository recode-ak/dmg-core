import { Browser } from '/tmp/claude-1000/s/395052697874/scratchpad/f4-docs/browser/browser';
const browser = await Browser.launch();
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:3000/');
  await page.waitUntil(`document.body.innerText.includes('Мастер')`);
  await page.clickText('Мастер и Маргарита');
  await Bun.sleep(1500);
  console.log(await page.url(), await page.evaluate(`document.body.innerText.replace(/\\n+/g, ' | ')`));
} finally {
  await browser.close();
}
