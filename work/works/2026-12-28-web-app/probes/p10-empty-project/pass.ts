import { Browser } from '/tmp/claude-1000/s/395052697874/scratchpad/f4-docs/browser/browser';

const browser = await Browser.launch();
try {
  const page = await browser.newPage();
  const me = () =>
    page.evaluate<string>(`fetch('/_me').then((r) => r.text())`);
  const body = () =>
    page.evaluate<string>(`document.body.innerText.replace(/\\n+/g, ' | ')`);
  const button = 'form[action="/_enter"] button';
  const state = async (label: string) =>
    console.log(label, await page.url(), await me(), '::', await body());

  await page.goto('http://localhost:3000/loans');
  await page.waitFor('h1');
  await page.waitUntil(`document.body.innerText.includes('Идиот')`);
  await state('гость');
  await page.clickToLoad(button);
  console.log('подставной', await page.url(), '::', await body());
  await page.clickToLoad('#yes');
  await page.waitUntil(`document.body.innerText.includes('Идиот')`);
  await state('после входа');

  // Свежий гость на другом имени петли: cookie у него свои.
  await page.goto('http://127.0.0.1:3000/');
  await page.waitUntil(`document.body.innerText.includes('Мастер')`);
  await state('второй гость');
  await page.clickToLoad(button);
  await page.clickToLoad('#no');
  console.log('отказ', await page.url(), '::', await body());
  await page.untilLoaded(() => page.clickText('Войти ещё раз'));
  console.log('ещё раз', await page.url(), '::', await body());
  if (await page.evaluate<boolean>(`!!document.querySelector('#yes')`)) {
    await page.clickToLoad('#yes');
  }
  await page.waitUntil(`document.body.innerText.includes('Мастер')`);
  await state('после повтора');
  await page.shot('/tmp/claude-1000/s/395052697874/scratchpad/acc/after.png');

  // Действие строки из листа: название открывает карточку.
  await page.clickText('Мастер и Маргарита');
  await page.waitUntil(`location.pathname !== '/' && document.body.innerText.includes('Булгаков')`);
  await state('карточка');
} finally {
  await browser.close();
}
